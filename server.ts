import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  hashPassword,
  hashVisitorIdentifier,
  sanitizeSafeUrl,
  signToken,
  verifyPassword,
  verifyToken,
} from './server/auth.ts';
import { getStore } from './server/store.ts';
import type { AuthUserRecord } from './server/store-types.ts';
import { isSupabaseConfigured } from './server/supabase.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const store = getStore();

interface AuthedRequest extends Request {
  user?: AuthUserRecord;
}

type AsyncRouteHandler = (
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) => Promise<void> | void;

function asyncHandler(fn: AsyncRouteHandler) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next();
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    next();
    return;
  }
  store
    .findUserById(payload.uid)
    .then((userRow) => {
      if (userRow && userRow.status === 'active') {
        req.user = userRow;
      }
      next();
    })
    .catch((err) => {
      console.error('Oturum kullanıcısı doğrulanamadı:', err);
      next();
    });
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekmektedir.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Yönetici oturumu bulunamadı.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Bu alana yalnızca yöneticiler erişebilir.' });
    return;
  }
  next();
}

// Track vote cooldowns in memory per visitor hash + server id
const voteCooldowns = new Map<string, number>();

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));
  app.use(attachUser);

  // -------------------- AUTH ROUTES --------------------

  app.get(
    '/api/auth/bootstrap-status',
    asyncHandler(async (_req, res) => {
      const adminCount = await store.getAdminCount();
      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      res.json({
        needsAdminSetup: adminCount === 0 && !envPasscodeSet,
        hasAdmin: adminCount > 0 || envPasscodeSet,
        supabaseConfigured: isSupabaseConfigured(),
        backendMode: store.mode,
      });
    })
  );

  app.post(
    '/api/auth/bootstrap-admin',
    asyncHandler(async (req, res) => {
      const adminCount = await store.getAdminCount();
      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      if (adminCount > 0 || envPasscodeSet) {
        res.status(403).json({ error: 'Yönetici kurulumu zaten tamamlanmış.' });
        return;
      }

      const { email, username, full_name, password } = req.body ?? {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanUsername = String(username || '').trim();
      const cleanFullName = String(full_name || '').trim();
      const cleanPass = String(password || '');

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Geçerli bir e-posta adresi giriniz.' });
        return;
      }
      if (cleanUsername.length < 3 || cleanFullName.length < 2) {
        res.status(400).json({ error: 'Kullanıcı adı ve ad soyad alanlarını eksiksiz doldurunuz.' });
        return;
      }
      if (cleanPass.length < 8) {
        res.status(400).json({ error: 'Yönetici şifresi en az 8 karakter olmalıdır.' });
        return;
      }

      const conflict = await store.findUserConflict(cleanEmail, cleanUsername);
      if (conflict) {
        res.status(409).json({ error: 'Bu e-posta veya kullanıcı adı zaten kayıtlı.' });
        return;
      }

      const user = await store.createUser({
        email: cleanEmail,
        username: cleanUsername,
        full_name: cleanFullName,
        password_hash: hashPassword(cleanPass),
        role: 'admin',
      });

      const token = signToken(user.id, user.role);
      res.status(201).json({ token, user });
    })
  );

  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const { email, username, full_name, password, discord_tag } = req.body ?? {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanUsername = String(username || '').trim();
      const cleanFullName = String(full_name || '').trim();
      const cleanPass = String(password || '');
      const cleanDiscord = discord_tag ? String(discord_tag).trim().slice(0, 48) : null;

      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Geçerli bir e-posta adresi giriniz.' });
        return;
      }
      if (
        cleanUsername.length < 3 ||
        cleanUsername.length > 24 ||
        !/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)
      ) {
        res.status(400).json({ error: 'Kullanıcı adı 3-24 karakter arasında ve alfanümerik olmalıdır.' });
        return;
      }
      if (cleanFullName.length < 2) {
        res.status(400).json({ error: 'Ad Soyad alanı en az 2 karakter olmalıdır.' });
        return;
      }
      if (cleanPass.length < 8) {
        res.status(400).json({ error: 'Şifre en az 8 karakter olmalıdır.' });
        return;
      }

      const conflict = await store.findUserConflict(cleanEmail, cleanUsername);
      if (conflict) {
        res.status(409).json({ error: 'Bu e-posta adresi veya kullanıcı adı zaten kullanılıyor.' });
        return;
      }

      const user = await store.createUser({
        email: cleanEmail,
        username: cleanUsername,
        full_name: cleanFullName,
        password_hash: hashPassword(cleanPass),
        role: 'user',
        discord_tag: cleanDiscord,
      });

      const token = signToken(user.id, user.role);
      res.status(201).json({ token, user });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const { email, password } = req.body ?? {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPass = String(password || '');

      if (!cleanEmail || !cleanPass) {
        res.status(400).json({ error: 'E-posta ve şifre gereklidir.' });
        return;
      }

      const row = await store.findUserByEmailWithHash(cleanEmail);

      // If ADMIN_PASSCODE env var is configured and matches for an admin account (or creates initial env-backed admin)
      const envAdminPass = process.env.ADMIN_PASSCODE?.trim();
      if (envAdminPass && cleanPass === envAdminPass) {
        if (row && row.role === 'admin') {
          if (row.status !== 'active') {
            res.status(403).json({ error: 'Hesabınız askıya alınmıştır.' });
            return;
          }
          const { password_hash: _ph, ...safeUser } = row;
          res.json({ token: signToken(safeUser.id, safeUser.role), user: safeUser });
          return;
        }
        if (!row) {
          const adminCount = await store.getAdminCount();
          if (adminCount === 0) {
            const username = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || 'yonetici';
            const created = await store.createUser({
              email: cleanEmail,
              username,
              full_name: 'Platform Yöneticisi',
              password_hash: hashPassword(envAdminPass),
              role: 'admin',
            });
            res.json({ token: signToken(created.id, created.role), user: created });
            return;
          }
        }
      }

      if (!row || !row.password_hash || !verifyPassword(cleanPass, row.password_hash)) {
        res.status(401).json({ error: 'E-posta adresi veya şifre hatalı.' });
        return;
      }

      if (row.status !== 'active') {
        res.status(403).json({ error: 'Hesabınız askıya alınmıştır. Destek ile iletişime geçiniz.' });
        return;
      }

      const { password_hash: _ph, ...safeUser } = row;
      const token = signToken(safeUser.id, safeUser.role);
      res.json({ token, user: safeUser });
    })
  );

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch(
    '/api/auth/profile',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const userId = req.user!.id;
      const { full_name, discord_tag, current_password, new_password } = req.body ?? {};
      const cleanFullName = String(full_name || '').trim();
      const cleanDiscord = discord_tag ? String(discord_tag).trim().slice(0, 48) : null;

      if (cleanFullName.length < 2) {
        res.status(400).json({ error: 'Ad Soyad en az 2 karakter olmalıdır.' });
        return;
      }

      let nextPasswordHash: string | undefined;
      if (new_password) {
        const passStr = String(new_password);
        if (passStr.length < 8) {
          res.status(400).json({ error: 'Yeni şifre en az 8 karakter olmalıdır.' });
          return;
        }
        const storedHash = await store.getUserPasswordHash(userId);
        if (!current_password || !storedHash || !verifyPassword(String(current_password), storedHash)) {
          res.status(400).json({ error: 'Mevcut şifreniz doğrulanamadı.' });
          return;
        }
        nextPasswordHash = hashPassword(passStr);
      }

      const updated = await store.updateUserProfile(userId, {
        full_name: cleanFullName,
        discord_tag: cleanDiscord,
        password_hash: nextPasswordHash,
      });
      res.json({ user: updated });
    })
  );

  app.post(
    '/api/auth/password-reset-request',
    asyncHandler(async (req, res) => {
      const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
      if (!cleanEmail) {
        res.status(400).json({ error: 'E-posta adresi gereklidir.' });
        return;
      }

      const user = await store.findUserByEmailWithHash(cleanEmail);
      if (!user) {
        res.json({
          message: 'Eğer bu e-posta adresine kayıtlı bir hesap varsa sıfırlama kodu oluşturuldu.',
        });
        return;
      }

      const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
      const tokenHash = crypto.createHash('sha256').update(resetCode).digest('hex');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      await store.createPasswordReset(user.id, tokenHash, expiresAt);

      res.json({
        message: 'Şifre sıfırlama kodu oluşturuldu (15 dakika geçerli).',
        localPreviewCode: !isProduction ? resetCode : undefined,
      });
    })
  );

  app.post(
    '/api/auth/password-reset-confirm',
    asyncHandler(async (req, res) => {
      const { email, code, new_password } = req.body ?? {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanCode = String(code || '').trim().toUpperCase();
      const cleanPass = String(new_password || '');

      if (!cleanEmail || !cleanCode || cleanPass.length < 8) {
        res
          .status(400)
          .json({ error: 'E-posta, doğrulama kodu ve en az 8 karakterli yeni şifre gereklidir.' });
        return;
      }

      const user = await store.findUserByEmailWithHash(cleanEmail);
      if (!user) {
        res.status(400).json({ error: 'Geçersiz sıfırlama bilgisi.' });
        return;
      }

      const tokenHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
      const resetRow = await store.findLatestPasswordReset(user.id, tokenHash);

      if (!resetRow || resetRow.used || new Date(resetRow.expires_at).getTime() < Date.now()) {
        res.status(400).json({ error: 'Sıfırlama kodu geçersiz veya süresi dolmuş.' });
        return;
      }

      await store.completePasswordReset(resetRow.id, user.id, hashPassword(cleanPass));
      res.json({ message: 'Şifreniz başarıyla güncellendi. Yeni şifrenizle giriş yapabilirsiniz.' });
    })
  );

  // -------------------- PUBLIC CONTENT & DIRECTORY --------------------

  app.get(
    '/api/home',
    asyncHandler(async (_req, res) => {
      const data = await store.getHomeData();
      res.json(data);
    })
  );

  app.get(
    '/api/categories',
    asyncHandler(async (_req, res) => {
      const categories = await store.listCategories();
      res.json({ categories });
    })
  );

  app.get(
    '/api/servers',
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || '').trim();
      const type = String(req.query.type || '').trim();
      const status = String(req.query.status || '').trim();
      const dateFilter = String(req.query.dateFilter || 'all').trim();
      const sort = String(req.query.sort || 'featured').trim();
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = Math.min(24, Math.max(1, Number(req.query.limit || 9)));

      const result = await store.listServers({ q, type, status, dateFilter, sort, page, limit });
      res.json(result);
    })
  );

  app.get(
    '/api/servers/:slug',
    asyncHandler(async (req, res) => {
      const slug = String(req.params.slug || '').trim();
      const result = await store.getServerBySlug(slug);
      if (!result) {
        res.status(404).json({ error: 'Sunucu bulunamadı.' });
        return;
      }
      res.json(result);
    })
  );

  app.post(
    '/api/servers/:id/vote',
    asyncHandler(async (req, res) => {
      const serverId = Number(req.params.id);
      if (!Number.isInteger(serverId) || serverId <= 0) {
        res.status(400).json({ error: 'Geçersiz sunucu kimliği.' });
        return;
      }

      const visitorHash = hashVisitorIdentifier(
        req.ip || 'unknown',
        String(req.headers['user-agent'] || 'browser')
      );
      const key = `${visitorHash}:${String(serverId)}`;
      const lastVoted = voteCooldowns.get(key) || 0;
      const cooldownMs = 12 * 60 * 60 * 1000;
      if (Date.now() - lastVoted < cooldownMs) {
        res.status(429).json({
          error: 'Bu sunucuya son 12 saat içinde zaten oy verdiniz.',
        });
        return;
      }

      const result = await store.voteServer(serverId);
      if (!result) {
        res.status(404).json({ error: 'Sunucu bulunamadı.' });
        return;
      }

      voteCooldowns.set(key, Date.now());
      res.json({ votes: result.votes, message: 'Oyunuz kaydedildi.' });
    })
  );

  app.get(
    '/api/packages',
    asyncHandler(async (_req, res) => {
      const packages = await store.listActivePackages();
      res.json({ packages });
    })
  );

  app.post(
    '/api/contact',
    asyncHandler(async (req, res) => {
      const { name, email, subject, message } = req.body ?? {};
      const cleanName = String(name || '').trim();
      const cleanEmail = String(email || '').trim();
      const cleanSubject = String(subject || '').trim();
      const cleanMessage = String(message || '').trim();

      if (
        cleanName.length < 2 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
        cleanMessage.length < 10
      ) {
        res
          .status(400)
          .json({ error: 'Lütfen adınız, geçerli e-posta adresiniz ve mesajınızı eksiksiz doldurun.' });
        return;
      }

      await store.createContactMessage({
        name: cleanName,
        email: cleanEmail,
        subject: cleanSubject || 'Genel İletişim',
        message: cleanMessage,
      });

      res.status(201).json({
        message: 'Mesajınız başarıyla iletildi. En kısa sürede dönüş yapılacaktır.',
      });
    })
  );

  // -------------------- ANALYTICS TRACKING (REAL EVENTS ONLY) --------------------

  app.post(
    '/api/analytics/pageview',
    asyncHandler(async (req, res) => {
      const { path: viewPath, page_type, server_id } = req.body ?? {};
      const cleanPath = String(viewPath || '/').slice(0, 200);
      const cleanType = String(page_type || 'static').slice(0, 40);
      const srvId =
        server_id != null && Number.isInteger(Number(server_id)) && Number(server_id) > 0
          ? Number(server_id)
          : null;
      const visitorHash = hashVisitorIdentifier(
        req.ip || 'unknown',
        String(req.headers['user-agent'] || 'browser')
      );

      const ok = await store.recordPageView({
        path: cleanPath,
        page_type: cleanType,
        server_id: srvId,
        visitor_hash: visitorHash,
      });

      if (!ok) {
        res.status(404).json({ error: 'Sunucu bulunamadı.' });
        return;
      }

      res.json({ recorded: true });
    })
  );

  app.post(
    '/api/analytics/ad-event',
    asyncHandler(async (req, res) => {
      const { campaign_id, event_type } = req.body ?? {};
      const campId = Number(campaign_id);
      if (
        !Number.isInteger(campId) ||
        campId <= 0 ||
        (event_type !== 'impression' && event_type !== 'click')
      ) {
        res.status(400).json({ error: 'Geçersiz reklam etkinliği.' });
        return;
      }

      const visitorHash = hashVisitorIdentifier(
        req.ip || 'unknown',
        String(req.headers['user-agent'] || 'browser')
      );

      const ok = await store.recordAdEvent({
        campaign_id: campId,
        event_type,
        visitor_hash: visitorHash,
      });
      if (!ok) {
        res.status(404).json({ error: 'Kampanya bulunamadı.' });
        return;
      }

      res.json({ recorded: true });
    })
  );

  // -------------------- USER DASHBOARD ROUTES --------------------

  app.get(
    '/api/user/submissions',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const submissions = await store.listUserSubmissions(req.user!.id);
      res.json({ submissions });
    })
  );

  app.post(
    '/api/user/submissions',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const body = req.body ?? {};
      const name = String(body.name || '').trim();
      const serverType = String(body.server_type || '').trim();
      const levelRange = String(body.level_range || '1-105').trim();
      const openingDate = String(body.opening_date || '').trim();
      const status = (['online', 'upcoming', 'closed'].includes(String(body.status))
        ? String(body.status)
        : 'upcoming') as 'online' | 'upcoming' | 'closed';
      const shortDesc = String(body.short_description || '').trim();
      const desc = String(body.description || '').trim();
      const coverImage =
        sanitizeSafeUrl(String(body.cover_image || ''), true) ||
        '/src/assets/images/server_cover_dragon_1796015545008.jpg';
      const logoVariant = String(body.logo_variant || 'dragon').trim();
      const websiteUrl = sanitizeSafeUrl(String(body.website_url || ''));
      const discordUrl = sanitizeSafeUrl(String(body.discord_url || ''));

      if (name.length < 3 || !serverType || shortDesc.length < 15 || desc.length < 30 || !openingDate) {
        res.status(400).json({
          error:
            'Sunucu adı, türü, açılış tarihi, kısa açıklama (min 15) ve detaylı tanıtım (min 30) zorunludur.',
        });
        return;
      }
      if (!websiteUrl || !discordUrl) {
        res.status(400).json({
          error: 'Web sitesi ve Discord davet bağlantıları geçerli https:// veya http:// adresleri olmalıdır.',
        });
        return;
      }

      const rates = {
        exp: String(body.rates?.exp || '%100').slice(0, 20),
        drop: String(body.rates?.drop || '%100').slice(0, 20),
        yang: String(body.rates?.yang || '%100').slice(0, 20),
      };

      const screenshotsInput = Array.isArray(body.screenshots) ? body.screenshots : [];
      const safeScreenshots = screenshotsInput
        .map((u: unknown) => sanitizeSafeUrl(String(u || ''), true))
        .filter((u: string | null): u is string => Boolean(u))
        .slice(0, 6);

      const socialLinks: Record<string, string> = {};
      if (body.social_links?.youtube) {
        const yt = sanitizeSafeUrl(String(body.social_links.youtube));
        if (yt) socialLinks.youtube = yt;
      }
      if (body.social_links?.instagram) {
        const ig = sanitizeSafeUrl(String(body.social_links.instagram));
        if (ig) socialLinks.instagram = ig;
      }

      const submission = await store.createUserSubmission(req.user!.id, {
        name,
        server_type: serverType,
        level_range: levelRange,
        opening_date: openingDate,
        status,
        rates,
        short_description: shortDesc,
        description: desc,
        cover_image: coverImage,
        logo_variant: logoVariant,
        screenshots: safeScreenshots.length ? safeScreenshots : [coverImage],
        website_url: websiteUrl,
        discord_url: discordUrl,
        social_links: socialLinks,
      });

      res.status(201).json({ submission });
    })
  );

  app.put(
    '/api/user/submissions/:id',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const subId = Number(req.params.id);
      if (!Number.isInteger(subId) || subId <= 0) {
        res.status(400).json({ error: 'Geçersiz başvuru kimliği.' });
        return;
      }

      const body = req.body ?? {};
      const name = body.name !== undefined ? String(body.name).trim() : undefined;
      const serverType = body.server_type !== undefined ? String(body.server_type).trim() : undefined;
      const levelRange = body.level_range !== undefined ? String(body.level_range).trim() : undefined;
      const openingDate = body.opening_date !== undefined ? String(body.opening_date).trim() : undefined;
      const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
        ? (String(body.status) as 'online' | 'upcoming' | 'closed')
        : undefined;
      const shortDesc =
        body.short_description !== undefined ? String(body.short_description).trim() : undefined;
      const desc = body.description !== undefined ? String(body.description).trim() : undefined;
      const coverImage =
        body.cover_image !== undefined
          ? sanitizeSafeUrl(String(body.cover_image), true) || undefined
          : undefined;
      const websiteUrl =
        body.website_url !== undefined ? sanitizeSafeUrl(String(body.website_url)) : undefined;
      const discordUrl =
        body.discord_url !== undefined ? sanitizeSafeUrl(String(body.discord_url)) : undefined;

      if (
        (websiteUrl !== undefined && !websiteUrl) ||
        (discordUrl !== undefined && !discordUrl) ||
        (name !== undefined && name.length < 3) ||
        (shortDesc !== undefined && shortDesc.length < 15) ||
        (desc !== undefined && desc.length < 30)
      ) {
        res.status(400).json({ error: 'Lütfen tüm zorunlu sunucu alanlarını geçerli biçimde doldurun.' });
        return;
      }

      const rates = body.rates
        ? {
            exp: String(body.rates.exp || '%100').slice(0, 20),
            drop: String(body.rates.drop || '%100').slice(0, 20),
            yang: String(body.rates.yang || '%100').slice(0, 20),
          }
        : undefined;

      const updated = await store.updateUserSubmission(subId, req.user!.id, {
        name,
        server_type: serverType,
        level_range: levelRange,
        opening_date: openingDate,
        status,
        short_description: shortDesc,
        description: desc,
        cover_image: coverImage,
        website_url: websiteUrl ?? undefined,
        discord_url: discordUrl ?? undefined,
        rates,
      });

      if (!updated) {
        res.status(404).json({ error: 'Başvuru bulunamadı.' });
        return;
      }

      res.json({ submission: updated });
    })
  );

  app.get(
    '/api/user/campaigns',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const result = await store.listUserCampaignsAndPayments(req.user!.id);
      res.json(result);
    })
  );

  app.post(
    '/api/user/campaigns',
    requireAuth,
    asyncHandler(async (req: AuthedRequest, res) => {
      const body = req.body ?? {};
      const packageId = Number(body.package_id);
      const serverName = String(body.server_name || '').trim();
      const bannerTitle = String(body.banner_title || '').trim();
      const bannerSubtitle = String(body.banner_subtitle || '').trim();
      const bannerImage =
        sanitizeSafeUrl(String(body.banner_image || ''), true) ||
        '/src/assets/images/ad_banner_chronicle_1796015546126.jpg';
      const targetUrl = sanitizeSafeUrl(String(body.target_url || ''));
      const senderName = String(body.sender_name || req.user!.full_name).trim();
      const referenceCode = String(body.reference_code || '').trim();
      const paymentMethod = ['bank_transfer', 'eft'].includes(String(body.payment_method))
        ? String(body.payment_method)
        : 'bank_transfer';

      if (!Number.isInteger(packageId) || packageId <= 0) {
        res.status(400).json({ error: 'Seçilen reklam paketi bulunamadı.' });
        return;
      }

      if (serverName.length < 2 || bannerTitle.length < 4 || !targetUrl || referenceCode.length < 4) {
        res.status(400).json({
          error:
            'Sunucu adı, afiş başlığı, geçerli hedef bağlantı (https://) ve ödeme dekont/referans kodu zorunludur.',
        });
        return;
      }

      const serverId =
        body.server_id != null && Number.isInteger(Number(body.server_id)) && Number(body.server_id) > 0
          ? Number(body.server_id)
          : null;

      const created = await store.createUserCampaignAndPayment(req.user!.id, {
        package_id: packageId,
        server_id: serverId,
        server_name: serverName,
        banner_title: bannerTitle,
        banner_subtitle: bannerSubtitle,
        banner_image: bannerImage,
        target_url: targetUrl,
        sender_name: senderName,
        reference_code: referenceCode,
        payment_method: paymentMethod,
      });

      if (!created) {
        res.status(400).json({ error: 'Seçilen reklam paketi bulunamadı.' });
        return;
      }

      res.status(201).json({
        message:
          'Reklam talebiniz ve ödeme bildiriminiz kaydedildi. Yönetici onayının ardından kampanyanız yayına alınacaktır.',
        campaignId: created.campaignId,
      });
    })
  );

  // -------------------- ADMIN PANEL ROUTES --------------------

  app.get(
    '/api/admin/analytics',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const analytics = await store.getAdminAnalytics();
      res.json(analytics);
    })
  );

  app.get(
    '/api/admin/submissions',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const submissions = await store.listAdminSubmissions();
      res.json({ submissions });
    })
  );

  app.post(
    '/api/admin/submissions/:id/review',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const subId = Number(req.params.id);
      const { action, admin_note } = req.body ?? {};
      if (!Number.isInteger(subId) || subId <= 0 || (action !== 'approve' && action !== 'reject')) {
        res.status(400).json({ error: 'Geçersiz inceleme işlemi.' });
        return;
      }

      const cleanNote = admin_note ? String(admin_note).trim() : null;
      const result = await store.reviewSubmission(subId, req.user!.id, action, cleanNote);
      if (result.notFound) {
        res.status(404).json({ error: 'Başvuru bulunamadı.' });
        return;
      }

      if (action === 'approve') {
        res.json({
          message: 'Sunucu başvurusu onaylandı ve yayına alındı.',
          approvedServerId: result.approvedServerId,
        });
        return;
      }

      res.json({ message: 'Başvuru reddedildi.' });
    })
  );

  app.get(
    '/api/admin/servers',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const servers = await store.listAdminServers();
      res.json({ servers });
    })
  );

  app.post(
    '/api/admin/servers',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const body = req.body ?? {};
      const name = String(body.name || '').trim();
      const serverType = String(body.server_type || '').trim();
      const levelRange = String(body.level_range || '1-105').trim();
      const openingDate = String(body.opening_date || new Date().toISOString()).trim();
      const status = (['online', 'upcoming', 'closed'].includes(String(body.status))
        ? String(body.status)
        : 'online') as 'online' | 'upcoming' | 'closed';
      const shortDesc = String(body.short_description || '').trim();
      const desc = String(body.description || '').trim();
      const coverImage =
        sanitizeSafeUrl(String(body.cover_image || ''), true) ||
        '/src/assets/images/server_cover_dragon_1796015545008.jpg';
      const websiteUrl = sanitizeSafeUrl(String(body.website_url || ''));
      const discordUrl = sanitizeSafeUrl(String(body.discord_url || ''));

      if (name.length < 2 || !serverType || !websiteUrl || !discordUrl) {
        res.status(400).json({ error: 'Sunucu adı, türü ve geçerli website/Discord adresleri zorunludur.' });
        return;
      }

      const rates = {
        exp: String(body.rates?.exp || '%100'),
        drop: String(body.rates?.drop || '%100'),
        yang: String(body.rates?.yang || '%100'),
      };

      const server = await store.createAdminServer(req.user!.id, {
        name,
        server_type: serverType,
        level_range: levelRange,
        opening_date: openingDate,
        status,
        rates,
        short_description: shortDesc || `${name} Metin2 Private Server`,
        description: desc || shortDesc || `${name} resmi tanıtım sayfası.`,
        cover_image: coverImage,
        logo_variant: String(body.logo_variant || 'dragon'),
        screenshots: [coverImage],
        website_url: websiteUrl,
        discord_url: discordUrl,
        social_links: {},
        is_featured: Boolean(body.is_featured),
        is_sponsored: Boolean(body.is_sponsored),
      });

      res.status(201).json({ server });
    })
  );

  app.put(
    '/api/admin/servers/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz sunucu kimliği.' });
        return;
      }

      const body = req.body ?? {};
      const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
        ? (String(body.status) as 'online' | 'upcoming' | 'closed')
        : undefined;
      const coverImage =
        body.cover_image !== undefined
          ? sanitizeSafeUrl(String(body.cover_image), true) || undefined
          : undefined;
      const websiteUrl =
        body.website_url !== undefined
          ? sanitizeSafeUrl(String(body.website_url)) || undefined
          : undefined;
      const discordUrl =
        body.discord_url !== undefined
          ? sanitizeSafeUrl(String(body.discord_url)) || undefined
          : undefined;

      const rates = body.rates
        ? {
            exp: String(body.rates.exp || '%100'),
            drop: String(body.rates.drop || '%100'),
            yang: String(body.rates.yang || '%100'),
          }
        : undefined;

      const updated = await store.updateAdminServer(id, {
        name: body.name !== undefined ? String(body.name).trim() : undefined,
        server_type: body.server_type !== undefined ? String(body.server_type).trim() : undefined,
        level_range: body.level_range !== undefined ? String(body.level_range).trim() : undefined,
        opening_date: body.opening_date !== undefined ? String(body.opening_date).trim() : undefined,
        status,
        short_description:
          body.short_description !== undefined ? String(body.short_description).trim() : undefined,
        description: body.description !== undefined ? String(body.description).trim() : undefined,
        is_featured: body.is_featured !== undefined ? Boolean(body.is_featured) : undefined,
        is_sponsored: body.is_sponsored !== undefined ? Boolean(body.is_sponsored) : undefined,
        cover_image: coverImage,
        website_url: websiteUrl,
        discord_url: discordUrl,
        rates,
      });

      if (!updated) {
        res.status(404).json({ error: 'Sunucu bulunamadı.' });
        return;
      }

      res.json({ server: updated });
    })
  );

  app.delete(
    '/api/admin/servers/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz sunucu kimliği.' });
        return;
      }
      await store.deleteServer(id);
      res.json({ deleted: true });
    })
  );

  app.delete(
    '/api/admin/demo-servers',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      await store.clearDemoData();
      res.json({ message: 'Örnek vitrin verileri temizlendi.' });
    })
  );

  // Categories CRUD
  app.post(
    '/api/admin/categories',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const sortOrder = Number(req.body?.sort_order || 10);
      if (name.length < 2) {
        res.status(400).json({ error: 'Kategori adı en az 2 karakter olmalıdır.' });
        return;
      }
      const category = await store.createCategory({ name, description, sort_order: sortOrder });
      res.status(201).json({ category });
    })
  );

  app.put(
    '/api/admin/categories/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const sortOrder = Number(req.body?.sort_order || 0);
      if (!Number.isInteger(id) || id <= 0 || name.length < 2) {
        res.status(400).json({ error: 'Kategori adı geçersiz.' });
        return;
      }
      const category = await store.updateCategory(id, { name, description, sort_order: sortOrder });
      if (!category) {
        res.status(404).json({ error: 'Kategori bulunamadı.' });
        return;
      }
      res.json({ category });
    })
  );

  app.delete(
    '/api/admin/categories/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz kategori kimliği.' });
        return;
      }
      await store.deleteCategory(id);
      res.json({ deleted: true });
    })
  );

  // Packages CRUD (Admin editable pricing!)
  app.get(
    '/api/admin/packages',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const packages = await store.listAdminPackages();
      res.json({ packages });
    })
  );

  app.put(
    '/api/admin/packages/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz paket kimliği.' });
        return;
      }

      const body = req.body ?? {};
      const priceTl = body.price_tl !== undefined ? Number(body.price_tl) : undefined;
      if (priceTl !== undefined && (!Number.isFinite(priceTl) || priceTl < 0)) {
        res.status(400).json({ error: 'Geçerli bir TL fiyatı giriniz.' });
        return;
      }

      const features = Array.isArray(body.features)
        ? body.features.map((f: unknown) => String(f).trim()).filter(Boolean)
        : undefined;

      const updated = await store.updatePackage(id, {
        name: body.name !== undefined ? String(body.name).trim() : undefined,
        price_tl: priceTl,
        duration_days:
          body.duration_days !== undefined ? Math.max(1, Number(body.duration_days)) : undefined,
        description: body.description !== undefined ? String(body.description).trim() : undefined,
        features,
        is_active: body.is_active !== undefined ? Boolean(body.is_active) : undefined,
      });

      if (!updated) {
        res.status(404).json({ error: 'Paket bulunamadı.' });
        return;
      }

      res.json({ package: updated });
    })
  );

  // Campaigns & Banners Management
  app.get(
    '/api/admin/campaigns',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const campaigns = await store.listAdminCampaigns();
      res.json({ campaigns });
    })
  );

  app.post(
    '/api/admin/campaigns',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const body = req.body ?? {};
      const packageId = Number(body.package_id);
      const serverName = String(body.server_name || '').trim();
      const bannerTitle = String(body.banner_title || '').trim();
      const bannerSubtitle = String(body.banner_subtitle || '').trim();
      const bannerImage =
        sanitizeSafeUrl(String(body.banner_image || ''), true) ||
        '/src/assets/images/ad_banner_chronicle_1796015546126.jpg';
      const targetUrl = sanitizeSafeUrl(String(body.target_url || ''), true) || '/sunucular';
      const status = ['active', 'paused', 'pending_payment'].includes(String(body.status))
        ? String(body.status)
        : 'active';

      if (!Number.isInteger(packageId) || packageId <= 0 || !serverName || !bannerTitle) {
        res.status(400).json({ error: 'Paket, sunucu adı ve afiş başlığı zorunludur.' });
        return;
      }

      const created = await store.createAdminCampaign(req.user!.id, {
        package_id: packageId,
        server_name: serverName,
        banner_title: bannerTitle,
        banner_subtitle: bannerSubtitle,
        banner_image: bannerImage,
        target_url: targetUrl,
        status,
      });

      if (!created) {
        res.status(400).json({ error: 'Paket, sunucu adı ve afiş başlığı zorunludur.' });
        return;
      }

      res.status(201).json({ id: created.id });
    })
  );

  app.patch(
    '/api/admin/campaigns/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz kampanya kimliği.' });
        return;
      }

      const body = req.body ?? {};
      const status = ['pending_payment', 'active', 'paused', 'rejected', 'expired'].includes(
        String(body.status)
      )
        ? String(body.status)
        : undefined;
      const bannerTitle = body.banner_title !== undefined ? String(body.banner_title).trim() : undefined;
      const bannerSubtitle =
        body.banner_subtitle !== undefined ? String(body.banner_subtitle).trim() : undefined;
      const bannerImage =
        body.banner_image !== undefined
          ? sanitizeSafeUrl(String(body.banner_image), true) || undefined
          : undefined;
      const targetUrl =
        body.target_url !== undefined
          ? sanitizeSafeUrl(String(body.target_url), true) || undefined
          : undefined;

      const updated = await store.updateAdminCampaign(id, {
        status,
        banner_title: bannerTitle,
        banner_subtitle: bannerSubtitle,
        banner_image: bannerImage,
        target_url: targetUrl,
      });

      if (!updated) {
        res.status(404).json({ error: 'Kampanya bulunamadı.' });
        return;
      }

      res.json({ updated: true });
    })
  );

  // Manual Payments Management
  app.get(
    '/api/admin/payments',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const payments = await store.listAdminPayments();
      res.json({ payments });
    })
  );

  app.post(
    '/api/admin/payments/:id/verify',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const paymentId = Number(req.params.id);
      const { action, admin_note } = req.body ?? {};
      if (
        !Number.isInteger(paymentId) ||
        paymentId <= 0 ||
        (action !== 'approve' && action !== 'reject')
      ) {
        res.status(400).json({ error: 'Geçersiz ödeme doğrulama işlemi.' });
        return;
      }

      const cleanNote = admin_note ? String(admin_note).trim() : null;
      const result = await store.verifyPayment(paymentId, req.user!.id, action, cleanNote);
      if (!result.ok) {
        res.status(404).json({ error: 'Ödeme kaydı bulunamadı.' });
        return;
      }

      res.json({
        message:
          action === 'approve'
            ? 'Ödeme onaylandı ve reklam kampanyası aktifleştirildi.'
            : 'Ödeme kaydı reddedildi.',
      });
    })
  );

  // Users Management
  app.get(
    '/api/admin/users',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const users = await store.listUsers();
      res.json({ users });
    })
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req: AuthedRequest, res) => {
      const targetId = String(req.params.id || '').trim();
      if (!targetId) {
        res.status(400).json({ error: 'Geçersiz kullanıcı kimliği.' });
        return;
      }
      if (targetId === String(req.user!.id)) {
        res.status(400).json({ error: 'Kendi yönetici rolünüzü veya durumunuzu değiştiremezsiniz.' });
        return;
      }

      const role =
        req.body?.role === 'admin' ? 'admin' : req.body?.role === 'user' ? 'user' : undefined;
      const status =
        req.body?.status === 'suspended'
          ? 'suspended'
          : req.body?.status === 'active'
            ? 'active'
            : undefined;

      const updated = await store.updateAdminUser(targetId, { role, status });
      if (!updated) {
        res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
        return;
      }

      res.json({ user: updated });
    })
  );

  // Announcements & Contact Messages
  app.get(
    '/api/admin/announcements',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const announcements = await store.listAnnouncements();
      res.json({ announcements });
    })
  );

  app.post(
    '/api/admin/announcements',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const title = String(req.body?.title || '').trim();
      const summary = String(req.body?.summary || '').trim();
      const category = String(req.body?.category || 'Duyuru').trim();
      if (title.length < 3 || summary.length < 10) {
        res.status(400).json({ error: 'Duyuru başlığı ve özeti gereklidir.' });
        return;
      }
      const announcement = await store.createAnnouncement({ title, summary, category });
      res.status(201).json({ announcement });
    })
  );

  app.delete(
    '/api/admin/announcements/:id',
    requireAuth,
    requireAdmin,
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Geçersiz duyuru kimliği.' });
        return;
      }
      await store.deleteAnnouncement(id);
      res.json({ deleted: true });
    })
  );

  app.get(
    '/api/admin/contact-messages',
    requireAuth,
    requireAdmin,
    asyncHandler(async (_req, res) => {
      const messages = await store.listContactMessages();
      res.json({ messages });
    })
  );

  app.get('/api/health', async (_req, res) => {
    const sanitize = (err: unknown) => {
      const rawMsg = err instanceof Error ? err.message : String(err);
      return rawMsg
        .replace(/https?:\/\/[^\s'"]+/gi, '[URL]')
        .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[KEY]');
    };

    try {
      const [adminCount] = await Promise.all([
        store.getAdminCount(),
        store.listCategories(),
        store.listActivePackages(),
      ]);
      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      res.json({
        ok: true,
        backendMode: store.mode,
        supabaseConfigured: isSupabaseConfigured(),
        needsAdminSetup: adminCount === 0 && !envPasscodeSet,
      });
    } catch (err) {
      const safeMsg = sanitize(err);
      console.error('Sağlık kontrolü veritabanı hatası:', safeMsg);
      res.status(503).json({
        ok: false,
        backendMode: store.mode,
        supabaseConfigured: isSupabaseConfigured(),
        diagnostic: safeMsg,
      });
    }
  });

  // API error handler so failed DB/Supabase queries never crash the server
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Hatası:', err);
    if (res.headersSent) return;
    res.status(500).json({
      error: 'Sunucu işlemi sırasında bir veritabanı hatası oluştu.',
    });
  });

  // -------------------- VITE / STATIC SERVING --------------------

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const modeLabel =
      store.mode === 'supabase' ? 'Supabase (PostgreSQL) Modu' : 'Yerel SQLite Geliştirme Modu';
    console.log(`ServerRadar sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor (${modeLabel}).`);
  });
}

startServer().catch((err) => {
  console.error('Sunucu başlatma hatası:', err);
  process.exit(1);
});
