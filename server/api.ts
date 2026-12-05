import crypto from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  hashPassword,
  hashVisitorIdentifier,
  sanitizeSafeTargetUrl,
  sanitizeSafeUrl,
  signToken,
  verifyPassword,
  verifyToken,
} from './auth.ts';
import { registerDiscoveryRoutes } from './discovery/routes.ts';
import type { DiscoveryStore } from './discovery/types.ts';
import {
  isGifAllowedForAreaKey,
  isGifAllowedForProductKey,
  isGifAllowedForSlotKey,
  isGifImageReference,
  isSafeStorageKey,
  validateAdImageFile,
  type AdMediaStorageAdapter,
} from './storage-shared.ts';
import { buildSitemapXml, ROBOTS_TXT_CONTENT } from './seo-sitemap.ts';
import type {
  AdAreaKey,
  AdminAdOrderReviewAction,
  AdminAdProductBannerCreativeInput,
  AdProductKey,
  AuthUserRecord,
  CreateAdOrderCreativeInput,
  CreateAdOrderItemInput,
  CreateAdOrderProductInput,
  DataStore,
  ExpiredServerSort,
  SellableAdProductKey,
  ServerPackageTier,
  SitemapServerEntry,
} from './store-types.ts';
import { registerSupportRoutes } from './support-routes.ts';
import { parseIstanbulInputToUtcIso } from '../shared/timezone.ts';

export interface ApiRuntimeContext {
  store: DataStore | null;
  discoveryStore?: DiscoveryStore | null;
  mediaStorage?: AdMediaStorageAdapter | null;
  supabaseConfigured: boolean;
  autoMetricsEnabled?: boolean;
  sessionSecret?: string;
  adminPasscode?: string;
  groqApiKey?: string;
  isProduction: boolean;
  clientIp: string;
}

const BOT_USER_AGENT_RE =
  /(bot|crawler|spider|slurp|bingpreview|facebookexternalhit|headless|lighthouse|wget|curl|python-requests|axios|node-fetch|postmanruntime|insomnia)/i;

type HonoVariables = {
  runtime: ApiRuntimeContext;
  user?: AuthUserRecord;
};

export type ApiAppEnv = {
  Variables: HonoVariables;
};

function sanitizeErrorMessage(err: unknown): string {
  const rawMsg = err instanceof Error ? err.message : String(err);
  return rawMsg
    .replace(/https?:\/\/[^\s'"]+/gi, '[URL]')
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[KEY]')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[KEY]');
}

async function readBody(c: Context<ApiAppEnv>): Promise<Record<string, unknown>> {
  try {
    const text = await c.req.text();
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createApiApp(
  resolveContext: (c: Context) => ApiRuntimeContext
): Hono<ApiAppEnv> {
  const app = new Hono<ApiAppEnv>({ strict: false });

  // Track vote cooldowns in memory per visitor hash + server id
  const voteCooldowns = new Map<string, number>();
  // Track server detail view dedupe windows per visitor hash + server id
  const serverDetailViewCooldowns = new Map<string, number>();
  const SERVER_DETAIL_VIEW_COOLDOWN_MS = 60 * 60 * 1000;
  // Track ad event dedupe windows per visitor + campaign + event + device + slot
  const adEventCooldowns = new Map<string, number>();

  app.use('*', async (c, next) => {
    const runtime = resolveContext(c);
    c.set('runtime', runtime);

    const header = c.req.header('authorization');
    const bearerMatch = header?.match(/^Bearer\s+(.+)$/i);
    if (runtime.store && bearerMatch?.[1]) {
      const token = bearerMatch[1].trim();
      const payload = verifyToken(token, runtime.sessionSecret);
      if (payload) {
        try {
          const userRow = await runtime.store.findUserById(payload.uid);
          if (userRow && userRow.status === 'active') {
            c.set('user', userRow);
          }
        } catch (err) {
          console.error('Oturum kullanıcısı doğrulanamadı:', sanitizeErrorMessage(err));
        }
      }
    }

    await next();
  });

  const requireStore: MiddlewareHandler<ApiAppEnv> = async (c, next) => {
    const runtime = c.get('runtime');
    if (!runtime.store) {
      return c.json(
        {
          error:
            'Supabase ortam değişkenleri (SUPABASE_URL, SUPABASE_SECRET_KEY) henüz yapılandırılmadı.',
        },
        503
      );
    }
    await next();
  };

  const requireAuth: MiddlewareHandler<ApiAppEnv> = async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Bu işlem için giriş yapmanız gerekmektedir.' }, 401);
    }
    await next();
  };

  const requireAdmin: MiddlewareHandler<ApiAppEnv> = async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Yönetici oturumu bulunamadı.' }, 401);
    }
    if (user.role !== 'admin') {
      return c.json({ error: 'Bu alana yalnızca yöneticiler erişebilir.' }, 403);
    }
    await next();
  };

  const getStoreOrThrow = (c: Context<ApiAppEnv>): DataStore => {
    const store = c.get('runtime').store;
    if (!store) {
      throw new Error('Veritabanı bağlantısı yapılandırılmadı.');
    }
    return store;
  };

  // -------------------- SEO: ROBOTS & SITEMAP --------------------

  app.get('/robots.txt', (c) => {
    return c.body(ROBOTS_TXT_CONTENT, 200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    });
  });

  app.get('/sitemap.xml', async (c) => {
    const store = c.get('runtime').store;
    let servers: SitemapServerEntry[] = [];
    if (store) {
      try {
        servers = await store.listPublicSitemapServers();
      } catch (err) {
        console.error('Sitemap sunucu listesi alınamadı:', sanitizeErrorMessage(err));
      }
    }

    const xml = buildSitemapXml(servers);
    return c.body(xml, 200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    });
  });

  // -------------------- HEALTH CHECK --------------------

  app.get('/api/health', async (c) => {
    const runtime = c.get('runtime');
    if (!runtime.store) {
      return c.json(
        {
          ok: false,
          backendMode: 'unconfigured',
          supabaseConfigured: false,
          diagnostic: 'SUPABASE_URL ve SUPABASE_SECRET_KEY Worker secrets tanımlı değil.',
        },
        503
      );
    }

    try {
      const [adminCount] = await Promise.all([
        runtime.store.getAdminCount(),
        runtime.store.listCategories(),
        runtime.store.listActivePackages(),
      ]);
      const envPasscodeSet = Boolean(runtime.adminPasscode?.trim());
      return c.json({
        ok: true,
        backendMode: runtime.store.mode === 'supabase' ? 'supabase' : 'sqlite',
        supabaseConfigured: runtime.supabaseConfigured,
        needsAdminSetup: adminCount === 0 && !envPasscodeSet,
      });
    } catch (err) {
      const safeMsg = sanitizeErrorMessage(err);
      console.error('Sağlık kontrolü veritabanı hatası:', safeMsg);
      return c.json(
        {
          ok: false,
          backendMode: runtime.store.mode,
          supabaseConfigured: runtime.supabaseConfigured,
          diagnostic: safeMsg,
        },
        503
      );
    }
  });

  // -------------------- AUTH ROUTES --------------------

  app.get('/api/auth/bootstrap-status', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const store = getStoreOrThrow(c);
    const adminCount = await store.getAdminCount();
    const envPasscodeSet = Boolean(runtime.adminPasscode?.trim());
    return c.json({
      needsAdminSetup: adminCount === 0 && !envPasscodeSet,
      hasAdmin: adminCount > 0 || envPasscodeSet,
      supabaseConfigured: runtime.supabaseConfigured,
      backendMode: store.mode,
    });
  });

  app.post('/api/auth/bootstrap-admin', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const store = getStoreOrThrow(c);
    const adminCount = await store.getAdminCount();
    const envPasscodeSet = Boolean(runtime.adminPasscode?.trim());
    if (adminCount > 0 || envPasscodeSet) {
      return c.json({ error: 'Yönetici kurulumu zaten tamamlanmış.' }, 403);
    }

    const body = await readBody(c);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanUsername = String(body.username || '').trim();
    const cleanFullName = String(body.full_name || '').trim();
    const cleanPass = String(body.password || '');

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return c.json({ error: 'Geçerli bir e-posta adresi giriniz.' }, 400);
    }
    if (cleanUsername.length < 3 || cleanFullName.length < 2) {
      return c.json({ error: 'Kullanıcı adı ve ad soyad alanlarını eksiksiz doldurunuz.' }, 400);
    }
    if (cleanPass.length < 8) {
      return c.json({ error: 'Yönetici şifresi en az 8 karakter olmalıdır.' }, 400);
    }

    const conflict = await store.findUserConflict(cleanEmail, cleanUsername);
    if (conflict) {
      return c.json({ error: 'Bu e-posta veya kullanıcı adı zaten kayıtlı.' }, 409);
    }

    const user = await store.createUser({
      email: cleanEmail,
      username: cleanUsername,
      full_name: cleanFullName,
      password_hash: hashPassword(cleanPass),
      role: 'admin',
    });

    const token = signToken(user.id, user.role, 60 * 60 * 24, runtime.sessionSecret);
    return c.json({ token, user }, 201);
  });

  app.post('/api/auth/register', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const store = getStoreOrThrow(c);
    const body = await readBody(c);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanUsername = String(body.username || '').trim();
    const cleanFullName = String(body.full_name || '').trim();
    const cleanPass = String(body.password || '');
    const cleanDiscord = body.discord_tag ? String(body.discord_tag).trim().slice(0, 48) : null;

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return c.json({ error: 'Geçerli bir e-posta adresi giriniz.' }, 400);
    }
    if (
      cleanUsername.length < 3 ||
      cleanUsername.length > 24 ||
      !/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)
    ) {
      return c.json(
        { error: 'Kullanıcı adı 3-24 karakter arasında ve alfanümerik olmalıdır.' },
        400
      );
    }
    if (cleanFullName.length < 2) {
      return c.json({ error: 'Ad Soyad alanı en az 2 karakter olmalıdır.' }, 400);
    }
    if (cleanPass.length < 8) {
      return c.json({ error: 'Şifre en az 8 karakter olmalıdır.' }, 400);
    }

    const conflict = await store.findUserConflict(cleanEmail, cleanUsername);
    if (conflict) {
      return c.json({ error: 'Bu e-posta adresi veya kullanıcı adı zaten kullanılıyor.' }, 409);
    }

    const user = await store.createUser({
      email: cleanEmail,
      username: cleanUsername,
      full_name: cleanFullName,
      password_hash: hashPassword(cleanPass),
      role: 'user',
      discord_tag: cleanDiscord,
    });

    const token = signToken(user.id, user.role, 60 * 60 * 24, runtime.sessionSecret);
    return c.json({ token, user }, 201);
  });

  app.post('/api/auth/login', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const store = getStoreOrThrow(c);
    const body = await readBody(c);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanPass = String(body.password || '');

    if (!cleanEmail || !cleanPass) {
      return c.json({ error: 'E-posta ve şifre gereklidir.' }, 400);
    }

    const row = await store.findUserByEmailWithHash(cleanEmail);

    const envAdminPass = runtime.adminPasscode?.trim();
    if (envAdminPass && cleanPass === envAdminPass) {
      if (row && row.role === 'admin') {
        if (row.status !== 'active') {
          return c.json({ error: 'Hesabınız askıya alınmıştır.' }, 403);
        }
        const { password_hash: _ph, ...safeUser } = row;
        return c.json({
          token: signToken(safeUser.id, safeUser.role, 60 * 60 * 24, runtime.sessionSecret),
          user: safeUser,
        });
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
          return c.json({
            token: signToken(created.id, created.role, 60 * 60 * 24, runtime.sessionSecret),
            user: created,
          });
        }
      }
    }

    if (!row || !row.password_hash || !verifyPassword(cleanPass, row.password_hash)) {
      return c.json({ error: 'E-posta adresi veya şifre hatalı.' }, 401);
    }

    if (row.status !== 'active') {
      return c.json(
        { error: 'Hesabınız askıya alınmıştır. Destek ile iletişime geçiniz.' },
        403
      );
    }

    const { password_hash: _ph, ...safeUser } = row;
    const token = signToken(safeUser.id, safeUser.role, 60 * 60 * 24, runtime.sessionSecret);
    return c.json({ token, user: safeUser });
  });

  app.get('/api/auth/me', requireStore, requireAuth, (c) => {
    return c.json({ user: c.get('user') });
  });

  app.patch('/api/auth/profile', requireStore, requireAuth, async (c) => {
    const store = getStoreOrThrow(c);
    const userId = c.get('user')!.id;
    const body = await readBody(c);
    const cleanFullName = String(body.full_name || '').trim();
    const cleanDiscord = body.discord_tag ? String(body.discord_tag).trim().slice(0, 48) : null;

    if (cleanFullName.length < 2) {
      return c.json({ error: 'Ad Soyad en az 2 karakter olmalıdır.' }, 400);
    }

    let nextPasswordHash: string | undefined;
    if (body.new_password) {
      const passStr = String(body.new_password);
      if (passStr.length < 8) {
        return c.json({ error: 'Yeni şifre en az 8 karakter olmalıdır.' }, 400);
      }
      const storedHash = await store.getUserPasswordHash(userId);
      if (
        !body.current_password ||
        !storedHash ||
        !verifyPassword(String(body.current_password), storedHash)
      ) {
        return c.json({ error: 'Mevcut şifreniz doğrulanamadı.' }, 400);
      }
      nextPasswordHash = hashPassword(passStr);
    }

    const updated = await store.updateUserProfile(userId, {
      full_name: cleanFullName,
      discord_tag: cleanDiscord,
      password_hash: nextPasswordHash,
    });
    return c.json({ user: updated });
  });

  app.post('/api/auth/password-reset-request', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const store = getStoreOrThrow(c);
    const body = await readBody(c);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return c.json({ error: 'E-posta adresi gereklidir.' }, 400);
    }

    const user = await store.findUserByEmailWithHash(cleanEmail);
    if (!user) {
      return c.json({
        message: 'Eğer bu e-posta adresine kayıtlı bir hesap varsa sıfırlama kodu oluşturuldu.',
      });
    }

    const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const tokenHash = crypto.createHash('sha256').update(resetCode).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await store.createPasswordReset(user.id, tokenHash, expiresAt);

    return c.json({
      message: 'Şifre sıfırlama kodu oluşturuldu (15 dakika geçerli).',
      localPreviewCode: !runtime.isProduction ? resetCode : undefined,
    });
  });

  app.post('/api/auth/password-reset-confirm', requireStore, async (c) => {
    const store = getStoreOrThrow(c);
    const body = await readBody(c);
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanCode = String(body.code || '').trim().toUpperCase();
    const cleanPass = String(body.new_password || '');

    if (!cleanEmail || !cleanCode || cleanPass.length < 8) {
      return c.json(
        { error: 'E-posta, doğrulama kodu ve en az 8 karakterli yeni şifre gereklidir.' },
        400
      );
    }

    const user = await store.findUserByEmailWithHash(cleanEmail);
    if (!user) {
      return c.json({ error: 'Geçersiz sıfırlama bilgisi.' }, 400);
    }

    const tokenHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
    const resetRow = await store.findLatestPasswordReset(user.id, tokenHash);

    if (!resetRow || resetRow.used || new Date(resetRow.expires_at).getTime() < Date.now()) {
      return c.json({ error: 'Sıfırlama kodu geçersiz veya süresi dolmuş.' }, 400);
    }

    await store.completePasswordReset(resetRow.id, user.id, hashPassword(cleanPass));
    return c.json({
      message: 'Şifreniz başarıyla güncellendi. Yeni şifrenizle giriş yapabilirsiniz.',
    });
  });

  // -------------------- PUBLIC CONTENT & DIRECTORY --------------------

  app.get('/api/home', requireStore, async (c) => {
    const data = await getStoreOrThrow(c).getHomeData();
    c.header('Cache-Control', 'no-store');
    return c.json(data);
  });

  app.get('/api/categories', requireStore, async (c) => {
    const categories = await getStoreOrThrow(c).listCategories();
    return c.json({ categories });
  });

  app.get('/api/servers', requireStore, async (c) => {
    const q = String(c.req.query('q') || '').trim();
    const type = String(c.req.query('type') || '').trim();
    const status = String(c.req.query('status') || '').trim();
    const dateFilter = String(c.req.query('dateFilter') || 'all').trim();
    const sort = String(c.req.query('sort') || 'featured').trim();
    const page = Math.max(1, Number(c.req.query('page') || 1));
    const limit = Math.min(24, Math.max(1, Number(c.req.query('limit') || 9)));

    const result = await getStoreOrThrow(c).listServers({
      q,
      type,
      status,
      dateFilter,
      sort,
      page,
      limit,
    });
    return c.json(result);
  });

  app.get('/api/servers/wheel', requireStore, async (c) => {
    const servers = await getStoreOrThrow(c).listWheelServers();
    c.header('Cache-Control', 'no-store');
    return c.json({ servers, total: servers.length });
  });

  app.get('/api/servers/:slug', requireStore, async (c) => {
    const slug = String(c.req.param('slug') || '').trim();
    const result = await getStoreOrThrow(c).getServerBySlug(slug);
    if (!result) {
      return c.json({ error: 'Sunucu bulunamadı.' }, 404);
    }
    return c.json(result);
  });

  app.post('/api/servers/:id/vote', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const serverId = Number(c.req.param('id'));
    if (!Number.isInteger(serverId) || serverId <= 0) {
      return c.json({ error: 'Geçersiz sunucu kimliği.' }, 400);
    }

    const visitorHash = hashVisitorIdentifier(
      runtime.clientIp,
      String(c.req.header('user-agent') || 'browser')
    );
    const key = `${visitorHash}:${String(serverId)}`;
    const lastVoted = voteCooldowns.get(key) || 0;
    const cooldownMs = 12 * 60 * 60 * 1000;
    if (Date.now() - lastVoted < cooldownMs) {
      return c.json({ error: 'Bu sunucuya son 12 saat içinde zaten oy verdiniz.' }, 429);
    }

    const result = await getStoreOrThrow(c).voteServer(serverId);
    if (!result) {
      return c.json({ error: 'Sunucu bulunamadı.' }, 404);
    }

    if (voteCooldowns.size > 5000) {
      voteCooldowns.clear();
    }
    voteCooldowns.set(key, Date.now());
    return c.json({ votes: result.votes, message: 'Oyunuz kaydedildi.' });
  });

  app.get('/api/packages', requireStore, async (c) => {
    const packages = await getStoreOrThrow(c).listActivePackages();
    return c.json({ packages });
  });

  app.get('/api/bank-settings', requireStore, async (c) => {
    const settings = await getStoreOrThrow(c).getBankSettings();
    return c.json({ settings });
  });

  app.get('/api/ads/spaces', requireStore, async (c) => {
    const spaces = await getStoreOrThrow(c).listPublicAdSpaces();
    c.header('Cache-Control', 'no-store');
    return c.json({ spaces });
  });

  app.get('/api/ads/placements', requireStore, async (c) => {
    const rawDev = String(c.req.query('device') || 'all');
    const device = rawDev === 'desktop' || rawDev === 'mobile' ? rawDev : 'all';
    const placements = await getStoreOrThrow(c).listPublicPlacements(device);
    c.header('Cache-Control', 'no-store');
    return c.json({ placements });
  });

  app.get('/api/ads/products', requireStore, async (c) => {
    const products = await getStoreOrThrow(c).listPublicAdProducts();
    c.header('Cache-Control', 'no-store');
    return c.json({ products });
  });

  app.get('/api/ads/media/:key', requireStore, async (c) => {
    const storageKey = String(c.req.param('key') || '').trim();
    if (!isSafeStorageKey(storageKey)) {
      return c.json({ error: 'Geçersiz görsel anahtarı.' }, 400);
    }

    const store = getStoreOrThrow(c);
    const asset = await store.getAdMediaAssetByKey(storageKey);
    if (!asset) {
      return c.json({ error: 'Görsel bulunamadı.' }, 404);
    }

    if (asset.approval_status !== 'approved') {
      const user = c.get('user');
      const isOwner = user && asset.user_id != null && String(user.id) === String(asset.user_id);
      const isAdmin = user?.role === 'admin';
      if (!isOwner && !isAdmin) {
        return c.json({ error: 'Bu görsele erişim yetkiniz bulunmamaktadır.' }, 403);
      }
    }

    const mediaStorage = c.get('runtime').mediaStorage;
    if (!mediaStorage) {
      return c.json({ error: 'Görsel depolama bağdaştırıcısı yapılandırılmadı.' }, 503);
    }

    const obj = await mediaStorage.getObject(storageKey);
    if (!obj) {
      return c.json({ error: 'Görsel dosyası depolama alanında bulunamadı.' }, 404);
    }

    const isGifBytes =
      obj.data.length >= 6 &&
      obj.data[0] === 0x47 &&
      obj.data[1] === 0x49 &&
      obj.data[2] === 0x46 &&
      obj.data[3] === 0x38 &&
      (obj.data[4] === 0x37 || obj.data[4] === 0x39) &&
      obj.data[5] === 0x61;
    const resolvedMime =
      isGifBytes || isGifImageReference(storageKey)
        ? 'image/gif'
        : asset.mime_type || obj.mimeType || 'application/octet-stream';

    return new Response(new Uint8Array(obj.data), {
      status: 200,
      headers: {
        'Content-Type': resolvedMime,
        'Content-Disposition': 'inline',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control':
          asset.approval_status === 'approved'
            ? 'public, max-age=86400, no-transform'
            : 'private, no-store, no-transform',
      },
    });
  });

  app.post('/api/contact', requireStore, async (c) => {
    const body = await readBody(c);
    const cleanName = String(body.name || '').trim();
    const cleanEmail = String(body.email || '').trim();
    const cleanSubject = String(body.subject || '').trim();
    const cleanMessage = String(body.message || '').trim();

    if (
      cleanName.length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
      cleanMessage.length < 10
    ) {
      return c.json(
        { error: 'Lütfen adınız, geçerli e-posta adresiniz ve mesajınızı eksiksiz doldurun.' },
        400
      );
    }

    await getStoreOrThrow(c).createContactMessage({
      name: cleanName,
      email: cleanEmail,
      subject: cleanSubject || 'Genel İletişim',
      message: cleanMessage,
    });

    return c.json(
      { message: 'Mesajınız başarıyla iletildi. En kısa sürede dönüş yapılacaktır.' },
      201
    );
  });

  // -------------------- ANALYTICS TRACKING --------------------

  app.post('/api/analytics/pageview', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const ua = String(c.req.header('user-agent') || '');
    if (!ua || BOT_USER_AGENT_RE.test(ua)) {
      return c.json({ recorded: false, ignored: 'bot' });
    }

    const body = await readBody(c);
    const cleanPath = String(body.path || '/').slice(0, 200);
    const cleanType = String(body.page_type || 'static').slice(0, 40);
    const srvId =
      body.server_id != null &&
      Number.isInteger(Number(body.server_id)) &&
      Number(body.server_id) > 0
        ? Number(body.server_id)
        : null;
    const visitorHash = hashVisitorIdentifier(runtime.clientIp, ua || 'browser');

    if (srvId !== null) {
      const dedupeKey = `${visitorHash}:${srvId}`;
      const lastViewed = serverDetailViewCooldowns.get(dedupeKey) || 0;
      if (Date.now() - lastViewed < SERVER_DETAIL_VIEW_COOLDOWN_MS) {
        return c.json({ recorded: false, deduped: true });
      }
    }

    const result = await getStoreOrThrow(c).recordPageView({
      path: cleanPath,
      page_type: cleanType,
      server_id: srvId,
      visitor_hash: visitorHash,
    });

    if (!result.found) {
      return c.json({ error: 'Sunucu bulunamadı.' }, 404);
    }

    if (srvId !== null) {
      if (serverDetailViewCooldowns.size > 10000) {
        serverDetailViewCooldowns.clear();
      }
      serverDetailViewCooldowns.set(`${visitorHash}:${srvId}`, Date.now());
    }

    return c.json({
      recorded: result.recorded,
      ...(result.deduped ? { deduped: true } : {}),
      ...(typeof result.detail_views === 'number' ? { detail_views: result.detail_views } : {}),
    });
  });

  app.post('/api/analytics/ad-event', requireStore, async (c) => {
    const runtime = c.get('runtime');
    const ua = String(c.req.header('user-agent') || '');
    if (!ua || BOT_USER_AGENT_RE.test(ua)) {
      return c.json({ recorded: false, ignored: 'bot' });
    }

    const body = await readBody(c);
    const eventType = body.event_type;
    if (eventType !== 'impression' && eventType !== 'click') {
      return c.json({ error: 'Geçersiz reklam etkinliği.' }, 400);
    }

    const campId =
      body.campaign_id != null && Number.isInteger(Number(body.campaign_id)) && Number(body.campaign_id) > 0
        ? Number(body.campaign_id)
        : null;
    const orderId =
      body.order_id != null && Number.isInteger(Number(body.order_id)) && Number(body.order_id) > 0
        ? Number(body.order_id)
        : null;
    const orderItemId =
      body.order_item_id != null &&
      Number.isInteger(Number(body.order_item_id)) &&
      Number(body.order_item_id) > 0
        ? Number(body.order_item_id)
        : null;
    const areaKey =
      typeof body.area_key === 'string' && body.area_key.trim()
        ? body.area_key.trim().slice(0, 48)
        : null;
    const placementSlot =
      typeof body.placement_slot === 'string' && body.placement_slot.trim()
        ? body.placement_slot.trim().slice(0, 48)
        : null;
    const deviceType = body.device_type === 'mobile' ? 'mobile' : 'desktop';

    if (!campId && !orderItemId && !orderId && !areaKey && !placementSlot) {
      return c.json({ error: 'Geçersiz reklam etkinliği.' }, 400);
    }

    const visitorHash = hashVisitorIdentifier(runtime.clientIp, ua || 'browser');
    const entityKey = `camp=${campId || 0}:item=${orderItemId || 0}:order=${orderId || 0}:area=${areaKey || ''}:slot=${placementSlot || ''}`;
    const dedupeKey = `${visitorHash}:${entityKey}:${eventType}:${deviceType}`;
    const windowMs = eventType === 'impression' ? 30 * 60 * 1000 : 10 * 1000;
    const lastSeen = adEventCooldowns.get(dedupeKey) || 0;
    if (Date.now() - lastSeen < windowMs) {
      return c.json({ recorded: false, deduped: true });
    }

    const ok = await getStoreOrThrow(c).recordAdEvent({
      campaign_id: campId,
      order_id: orderId,
      order_item_id: orderItemId,
      area_key: areaKey,
      event_type: eventType,
      visitor_hash: visitorHash,
      device_type: deviceType,
      placement_slot: placementSlot,
    });
    if (!ok) {
      return c.json({ recorded: false, ignored: 'not_found' });
    }

    if (adEventCooldowns.size > 10000) {
      adEventCooldowns.clear();
    }
    adEventCooldowns.set(dedupeKey, Date.now());

    return c.json({ recorded: true });
  });

  // -------------------- USER DASHBOARD ROUTES --------------------

  app.get('/api/user/submissions', requireStore, requireAuth, async (c) => {
    const submissions = await getStoreOrThrow(c).listUserSubmissions(c.get('user')!.id);
    return c.json({ submissions });
  });

  app.post('/api/user/submissions', requireStore, requireAuth, async (c) => {
    const body = await readBody(c);
    const name = String(body.name || '').trim();
    const serverType = String(body.server_type || '').trim();
    const levelRange = String(body.level_range || '1-105').trim();
    const rawOpeningDate = String(body.opening_date || '').trim();
    const openingDate = parseIstanbulInputToUtcIso(rawOpeningDate) || '';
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
      return c.json(
        {
          error:
            'Sunucu adı, türü, açılış tarihi, kısa açıklama (min 15) ve detaylı tanıtım (min 30) zorunludur.',
        },
        400
      );
    }
    if (!websiteUrl || !discordUrl) {
      return c.json(
        {
          error:
            'Web sitesi ve Discord davet bağlantıları geçerli https:// veya http:// adresleri olmalıdır.',
        },
        400
      );
    }

    const rawRates =
      body.rates && typeof body.rates === 'object' ? (body.rates as Record<string, unknown>) : {};
    const rates = {
      exp: String(rawRates.exp || '%100').slice(0, 20),
      drop: String(rawRates.drop || '%100').slice(0, 20),
      yang: String(rawRates.yang || '%100').slice(0, 20),
    };

    const screenshotsInput = Array.isArray(body.screenshots) ? body.screenshots : [];
    const safeScreenshots = screenshotsInput
      .map((u: unknown) => sanitizeSafeUrl(String(u || ''), true))
      .filter((u: string | null): u is string => Boolean(u))
      .slice(0, 6);

    const rawSocial =
      body.social_links && typeof body.social_links === 'object'
        ? (body.social_links as Record<string, unknown>)
        : {};
    const socialLinks: Record<string, string> = {};
    if (rawSocial.youtube) {
      const yt = sanitizeSafeUrl(String(rawSocial.youtube));
      if (yt) socialLinks.youtube = yt;
    }
    if (rawSocial.instagram) {
      const ig = sanitizeSafeUrl(String(rawSocial.instagram));
      if (ig) socialLinks.instagram = ig;
    }

    const submission = await getStoreOrThrow(c).createUserSubmission(c.get('user')!.id, {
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

    return c.json({ submission }, 201);
  });

  app.put('/api/user/submissions/:id', requireStore, requireAuth, async (c) => {
    const subId = Number(c.req.param('id'));
    if (!Number.isInteger(subId) || subId <= 0) {
      return c.json({ error: 'Geçersiz başvuru kimliği.' }, 400);
    }

    const body = await readBody(c);
    const name = body.name !== undefined ? String(body.name).trim() : undefined;
    const serverType = body.server_type !== undefined ? String(body.server_type).trim() : undefined;
    const levelRange = body.level_range !== undefined ? String(body.level_range).trim() : undefined;
    const openingDate =
      body.opening_date !== undefined
        ? parseIstanbulInputToUtcIso(String(body.opening_date).trim()) || undefined
        : undefined;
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
      return c.json(
        { error: 'Lütfen tüm zorunlu sunucu alanlarını geçerli biçimde doldurun.' },
        400
      );
    }

    const rawRates =
      body.rates && typeof body.rates === 'object'
        ? (body.rates as Record<string, unknown>)
        : undefined;
    const rates = rawRates
      ? {
          exp: String(rawRates.exp || '%100').slice(0, 20),
          drop: String(rawRates.drop || '%100').slice(0, 20),
          yang: String(rawRates.yang || '%100').slice(0, 20),
        }
      : undefined;

    const updated = await getStoreOrThrow(c).updateUserSubmission(subId, c.get('user')!.id, {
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
      return c.json({ error: 'Başvuru bulunamadı.' }, 404);
    }

    return c.json({ submission: updated });
  });

  const PRODUCT_AREA_MAP: Record<string, AdAreaKey[]> = {
    wide_package: ['top_banner', 'left_sidebar', 'right_sidebar'],
    popup_ad: ['entry_popup'],
    slider_ad: ['center_area'],
    in_list: ['in_list'],
    above_footer: ['above_footer'],
    entry_popup: ['entry_popup'],
    center_area: ['center_area'],
  };

  async function isCreativeGif(
    store: DataStore,
    assetId?: number | null,
    imageUrl?: string | null
  ): Promise<boolean> {
    if (isGifImageReference(imageUrl)) return true;
    if (assetId != null && Number.isInteger(assetId) && assetId > 0) {
      const asset = await store.getAdMediaAssetById(assetId);
      if (asset?.mime_type === 'image/gif') return true;
    }
    const trimmedUrl = String(imageUrl || '').trim();
    if (trimmedUrl.startsWith('/api/ads/media/')) {
      const key = trimmedUrl.slice('/api/ads/media/'.length).split('?')[0];
      if (isSafeStorageKey(key)) {
        const asset = await store.getAdMediaAssetByKey(key);
        if (asset?.mime_type === 'image/gif') return true;
      }
    }
    return false;
  }

  async function handleAdImageUpload(c: Context<ApiAppEnv>, isAdminUpload: boolean) {
    const mediaStorage = c.get('runtime').mediaStorage;
    if (!mediaStorage) {
      return c.json({ error: 'Görsel depolama alanı yapılandırılmadı.' }, 503);
    }
    let formData: FormData;
    try {
      formData = await c.req.formData();
    } catch {
      return c.json({ error: 'Geçersiz dosya yükleme isteği (multipart/form-data bekleniyor).' }, 400);
    }

    const rawFile = formData.get('file');
    if (
      !rawFile ||
      typeof rawFile !== 'object' ||
      typeof (rawFile as Blob).arrayBuffer !== 'function'
    ) {
      return c.json({ error: 'Lütfen yüklenecek bir afiş görseli seçin.' }, 400);
    }

    const rawAreaKey =
      typeof formData.get('area_key') === 'string' ? String(formData.get('area_key')).trim() : '';
    const rawSlotKey =
      typeof formData.get('slot_key') === 'string' ? String(formData.get('slot_key')).trim() : '';
    const rawProductKey =
      typeof formData.get('product_key') === 'string'
        ? String(formData.get('product_key')).trim()
        : '';

    let allowGif = true;
    if (rawAreaKey && !isGifAllowedForAreaKey(rawAreaKey)) allowGif = false;
    if (rawSlotKey && !isGifAllowedForSlotKey(rawSlotKey)) allowGif = false;
    if (rawProductKey) {
      const keys = rawProductKey
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      if (keys.length > 0 && keys.some((k) => !isGifAllowedForProductKey(k))) {
        allowGif = false;
      }
    }

    const fileLike = rawFile as Blob & { name?: string };
    const buffer = new Uint8Array(await fileLike.arrayBuffer());
    const originalFilename = (fileLike.name || 'banner.png')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120);
    const validation = validateAdImageFile(buffer, fileLike.type || '', originalFilename, {
      allowGif,
    });

    if (!validation.ok) {
      return c.json({ error: validation.error }, 400);
    }

    const { file: validatedFile } = validation;
    await mediaStorage.putObject(validatedFile.storageKey, buffer, validatedFile.mimeType);
    const asset = await getStoreOrThrow(c).createAdMediaAsset({
      user_id: c.get('user')!.id,
      storage_key: validatedFile.storageKey,
      storage_provider: mediaStorage.provider,
      mime_type: validatedFile.mimeType,
      byte_size: buffer.byteLength,
      original_filename: originalFilename,
      approval_status: isAdminUpload ? 'approved' : 'pending',
    });

    return c.json(
      {
        asset: {
          ...asset,
          url: `/api/ads/media/${asset.storage_key}`,
          is_animated: validatedFile.isAnimated,
          frame_count: validatedFile.frameCount,
          width: validatedFile.width,
          height: validatedFile.height,
        },
      },
      201
    );
  }

  app.post('/api/user/ad-uploads', requireStore, requireAuth, async (c) => {
    return handleAdImageUpload(c, false);
  });

  app.get('/api/user/campaigns', requireStore, requireAuth, async (c) => {
    const result = await getStoreOrThrow(c).listUserCampaignsAndPayments(c.get('user')!.id);
    return c.json(result);
  });

  app.post('/api/user/campaigns', requireStore, requireAuth, async (c) => {
    const user = c.get('user')!;
    const store = getStoreOrThrow(c);
    const body = await readBody(c);
    const packageId = Number(body.package_id);

    if (!Number.isInteger(packageId) || packageId <= 0) {
      return c.json({ error: 'Seçilen sunucu paketi bulunamadı.' }, 400);
    }

    const serverId =
      body.server_id != null &&
      Number.isInteger(Number(body.server_id)) &&
      Number(body.server_id) > 0
        ? Number(body.server_id)
        : null;

    let linkedServer: Record<string, unknown> | null = null;
    if (serverId !== null) {
      linkedServer = await store.getServerById(serverId);
      if (!linkedServer) {
        return c.json({ error: 'Seçilen sunucu bulunamadı.' }, 404);
      }
      if (user.role !== 'admin') {
        const ownsDirectly =
          linkedServer.owner_id != null && String(linkedServer.owner_id) === String(user.id);
        let ownsViaSubmission = false;
        if (!ownsDirectly) {
          const subs = await store.listUserSubmissions(user.id);
          ownsViaSubmission = subs.some(
            (s) =>
              s.approval_status === 'approved' &&
              s.approved_server_id != null &&
              Number(s.approved_server_id) === serverId
          );
        }
        if (!ownsDirectly && !ownsViaSubmission) {
          return c.json({ error: 'Yalnızca kendi sunucunuz için paket satın alabilirsiniz.' }, 403);
        }
      }
    }

    const serverName = String(body.server_name || linkedServer?.name || '').trim();
    const bannerTitle = String(
      body.banner_title || (linkedServer ? `${String(linkedServer.name)} Vitrin Paketi` : '')
    ).trim();
    const bannerSubtitle = String(
      body.banner_subtitle || linkedServer?.short_description || ''
    ).trim();
    const rawTarget = String(
      body.target_url || (linkedServer?.slug ? `/sunucular/${String(linkedServer.slug)}` : '')
    );
    const targetUrl = sanitizeSafeTargetUrl(rawTarget);
    const senderName = String(body.sender_name || user.full_name).trim();
    const referenceCode = String(body.reference_code || '').trim();
    const paymentMethod = ['bank_transfer', 'eft'].includes(String(body.payment_method))
      ? String(body.payment_method)
      : 'bank_transfer';
    const deviceTarget = ['desktop', 'mobile', 'all'].includes(String(body.device_target))
      ? (String(body.device_target) as 'desktop' | 'mobile' | 'all')
      : 'all';
    const placementSlot =
      typeof body.placement_slot === 'string' && body.placement_slot.trim()
        ? body.placement_slot.trim().slice(0, 48)
        : null;

    let imageAssetId: number | null = null;
    let bannerImage = sanitizeSafeUrl(
      String(body.banner_image || linkedServer?.cover_image || ''),
      true
    );

    if (
      body.image_asset_id != null &&
      Number.isInteger(Number(body.image_asset_id)) &&
      Number(body.image_asset_id) > 0
    ) {
      imageAssetId = Number(body.image_asset_id);
      const asset = await store.getAdMediaAssetById(imageAssetId);
      if (!asset) {
        return c.json({ error: 'Yüklenen afiş görseli bulunamadı.' }, 400);
      }
      if (asset.user_id != null && String(asset.user_id) !== String(user.id) && user.role !== 'admin') {
        return c.json({ error: 'Bu afiş görselini kullanma yetkiniz yok.' }, 403);
      }
      bannerImage = `/api/ads/media/${asset.storage_key}`;
    }

    if (await isCreativeGif(store, imageAssetId, bannerImage)) {
      if (!placementSlot || !isGifAllowedForSlotKey(placementSlot)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
          },
          400
        );
      }
    }

    if (serverName.length < 2 || bannerTitle.length < 4 || !targetUrl || !bannerImage || senderName.length < 2) {
      return c.json(
        {
          error:
            'Sunucu seçimi/adı, başlık, görsel, geçerli hedef bağlantı ve gönderen adı zorunludur.',
        },
        400
      );
    }

    const created = await store.createUserCampaignAndPayment(user.id, {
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
      image_asset_id: imageAssetId,
      device_target: deviceTarget,
      placement_slot: placementSlot,
    });

    if (!created) {
      return c.json({ error: 'Seçilen sunucu paketi aktif değil veya bulunamadı.' }, 400);
    }

    return c.json(
      {
        message:
          'Paket talebiniz ve ödeme bildiriminiz kaydedildi. Yönetici onayının ardından seçilen paket süresi boyunca yayına alınacaktır.',
        campaignId: created.campaignId,
      },
      201
    );
  });

  app.patch('/api/user/campaigns/:id/cancel', requireStore, requireAuth, async (c) => {
    const campaignId = Number(c.req.param('id'));
    if (!Number.isInteger(campaignId) || campaignId <= 0) {
      return c.json({ error: 'Geçersiz kampanya kimliği.' }, 400);
    }
    const ok = await getStoreOrThrow(c).cancelUserCampaign(c.get('user')!.id, campaignId);
    if (!ok) {
      return c.json({ error: 'Yalnızca beklemedeki kampanyalar iptal edilebilir.' }, 400);
    }
    return c.json({ cancelled: true, message: 'Reklam talebi ve ödeme bildirimi iptal edildi.' });
  });

  app.get('/api/user/ad-orders', requireStore, requireAuth, async (c) => {
    const orders = await getStoreOrThrow(c).listUserAdOrders(c.get('user')!.id);
    c.header('Cache-Control', 'no-store');
    return c.json({ orders });
  });

  const VALID_AD_AREAS = new Set<AdAreaKey>([
    'top_banner',
    'right_sidebar',
    'left_sidebar',
    'entry_popup',
    'center_area',
    'in_list',
    'above_footer',
  ]);
  const WIDE_BUNDLE_AREAS = new Set<AdAreaKey>(['top_banner', 'right_sidebar', 'left_sidebar']);
  const VALID_SELLABLE_PRODUCTS = new Set<SellableAdProductKey>([
    'wide_package',
    'popup_ad',
    'slider_ad',
    'in_list',
    'above_footer',
  ]);

  app.post('/api/user/ad-orders', requireStore, requireAuth, async (c) => {
    const user = c.get('user')!;
    const store = getStoreOrThrow(c);
    const body = await readBody(c);

    // Enforce fixed 7-day broadcast duration
    if (body.duration_type !== undefined && String(body.duration_type).trim() !== 'weekly') {
      return c.json({ error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.' }, 400);
    }
    if (body.duration_days !== undefined && Number(body.duration_days) !== 7) {
      return c.json({ error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.' }, 400);
    }

    const cleanText = (val: unknown) =>
      String(val ?? '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .trim();

    const serverName = cleanText(body.server_name);
    const contactName = cleanText(body.contact_name);
    const contactInfo = cleanText(body.contact_info);
    const adTitle = cleanText(body.ad_title);
    const adDescription = cleanText(body.ad_description);
    const targetUrl = sanitizeSafeTargetUrl(cleanText(body.target_url));
    const senderName = cleanText(body.sender_name) || cleanText(user.full_name);
    const paymentMethod = body.payment_method === 'eft' ? 'eft' : 'bank_transfer';

    const resolveCreativeAsset = async (
      rawAssetId: unknown,
      rawImageUrl: unknown
    ): Promise<{ ok: true; assetId: number | null; imageUrl: string } | { ok: false; status: 400 | 403; error: string }> => {
      let resolvedId: number | null = null;
      let resolvedUrl =
        rawImageUrl !== undefined ? sanitizeSafeUrl(String(rawImageUrl || ''), true) || '' : '';
      if (
        rawAssetId != null &&
        Number.isInteger(Number(rawAssetId)) &&
        Number(rawAssetId) > 0
      ) {
        resolvedId = Number(rawAssetId);
        const asset = await store.getAdMediaAssetById(resolvedId);
        if (!asset) {
          return { ok: false, status: 400, error: 'Yüklenen reklam görseli bulunamadı.' };
        }
        if (asset.user_id != null && String(asset.user_id) !== String(user.id) && user.role !== 'admin') {
          return { ok: false, status: 403, error: 'Bu reklam görselini kullanma yetkiniz yok.' };
        }
        resolvedUrl = `/api/ads/media/${asset.storage_key}`;
      }
      return { ok: true, assetId: resolvedId, imageUrl: resolvedUrl };
    };

    const parseAreaCreatives = async (
      rawMap: unknown
    ): Promise<
      | { ok: true; value: Partial<Record<AdAreaKey, CreateAdOrderCreativeInput>> | undefined }
      | { ok: false; status: 400 | 403; error: string }
    > => {
      if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
        return { ok: true, value: undefined };
      }
      const out: Partial<Record<AdAreaKey, CreateAdOrderCreativeInput>> = {};
      for (const [k, rawVal] of Object.entries(rawMap as Record<string, unknown>)) {
        const ak = k.trim() as AdAreaKey;
        if (!VALID_AD_AREAS.has(ak) || !rawVal || typeof rawVal !== 'object') continue;
        const rec = rawVal as Record<string, unknown>;
        const media = await resolveCreativeAsset(rec.image_asset_id, rec.image_url);
        if (!media.ok) return media;
        out[ak] = {
          ad_title: rec.ad_title != null ? String(rec.ad_title).trim().slice(0, 140) : undefined,
          ad_description:
            rec.ad_description != null ? String(rec.ad_description).trim().slice(0, 260) : undefined,
          image_url: media.imageUrl || undefined,
          image_asset_id: media.assetId ?? undefined,
          target_url:
            rec.target_url !== undefined
              ? sanitizeSafeTargetUrl(String(rec.target_url || '')) || undefined
              : undefined,
        };
      }
      return { ok: true, value: Object.keys(out).length > 0 ? out : undefined };
    };

    const topMedia = await resolveCreativeAsset(body.image_asset_id, body.image_url);
    if (!topMedia.ok) {
      return c.json({ error: topMedia.error }, topMedia.status);
    }
    const imageAssetId = topMedia.assetId;
    const imageUrl = topMedia.imageUrl;

    const topAreaCreativesRes = await parseAreaCreatives(body.area_creatives);
    if (!topAreaCreativesRes.ok) {
      return c.json({ error: topAreaCreativesRes.error }, topAreaCreativesRes.status);
    }

    let products: CreateAdOrderProductInput[] | undefined;
    if (Array.isArray(body.products) && body.products.length > 0) {
      products = [];
      for (const rawProd of body.products) {
        if (!rawProd || typeof rawProd !== 'object') {
          return c.json({ error: 'Geçersiz reklam ürünü kalemi.' }, 400);
        }
        const rec = rawProd as Record<string, unknown>;
        const pk = String(rec.product_key || '').trim() as SellableAdProductKey;
        if (!VALID_SELLABLE_PRODUCTS.has(pk)) {
          return c.json(
            {
              error:
                'Geçersiz reklam ürünü seçimi. Üst Banner, Sol Sidebar ve Sağ Sidebar yalnızca Yan + Üst Reklam Paketi olarak satın alınabilir.',
            },
            400
          );
        }
        if (rec.duration_type !== undefined && String(rec.duration_type).trim() !== 'weekly') {
          return c.json({ error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.' }, 400);
        }
        if (rec.duration_days !== undefined && Number(rec.duration_days) !== 7) {
          return c.json({ error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.' }, 400);
        }
        const media = await resolveCreativeAsset(rec.image_asset_id, rec.image_url);
        if (!media.ok) {
          return c.json({ error: media.error }, media.status);
        }
        const acRes = await parseAreaCreatives(rec.area_creatives);
        if (!acRes.ok) {
          return c.json({ error: acRes.error }, acRes.status);
        }
        products.push({
          product_key: pk,
          ad_title: rec.ad_title != null ? String(rec.ad_title).trim().slice(0, 140) : undefined,
          ad_description:
            rec.ad_description != null ? String(rec.ad_description).trim().slice(0, 260) : undefined,
          image_url: media.imageUrl || undefined,
          image_asset_id: media.assetId ?? undefined,
          target_url:
            rec.target_url !== undefined
              ? sanitizeSafeTargetUrl(String(rec.target_url || '')) || undefined
              : undefined,
          area_creatives: acRes.value,
        });
      }
    }

    let productKeys: SellableAdProductKey[] | undefined;
    if (!products && Array.isArray(body.product_keys) && body.product_keys.length > 0) {
      productKeys = [];
      for (const rawKey of body.product_keys) {
        const pk = String(rawKey || '').trim() as SellableAdProductKey;
        if (!VALID_SELLABLE_PRODUCTS.has(pk)) {
          return c.json(
            {
              error:
                'Geçersiz reklam ürünü seçimi. Üst Banner, Sol Sidebar ve Sağ Sidebar yalnızca Yan + Üst Reklam Paketi olarak satın alınabilir.',
            },
            400
          );
        }
        productKeys.push(pk);
      }
    }

    let items: CreateAdOrderItemInput[] | undefined;
    if (!products && !productKeys && Array.isArray(body.items) && body.items.length > 0) {
      items = [];
      for (const rawItem of body.items) {
        if (!rawItem || typeof rawItem !== 'object') {
          return c.json({ error: 'Geçersiz reklam alanı kalemi.' }, 400);
        }
        const rec = rawItem as Record<string, unknown>;
        const areaKey = String(rec.area_key || '').trim() as AdAreaKey;
        if (!VALID_AD_AREAS.has(areaKey)) {
          return c.json({ error: `Geçersiz reklam alanı: ${areaKey}` }, 400);
        }
        if (WIDE_BUNDLE_AREAS.has(areaKey)) {
          return c.json(
            {
              error:
                'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
            },
            400
          );
        }
        const rawDur = String(rec.duration_type || 'weekly').trim();
        if (rawDur !== 'weekly') {
          return c.json({ error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.' }, 400);
        }

        const media = await resolveCreativeAsset(rec.image_asset_id, rec.image_url);
        if (!media.ok) {
          return c.json({ error: media.error }, media.status);
        }
        const itemTargetUrl =
          rec.target_url !== undefined
            ? sanitizeSafeTargetUrl(String(rec.target_url || '')) || undefined
            : undefined;

        items.push({
          area_key: areaKey,
          duration_type: 'weekly',
          ad_title: rec.ad_title != null ? String(rec.ad_title).trim().slice(0, 140) : undefined,
          ad_description: rec.ad_description != null ? String(rec.ad_description).trim().slice(0, 260) : undefined,
          image_url: media.imageUrl || undefined,
          image_asset_id: media.assetId ?? undefined,
          target_url: itemTargetUrl,
        });
      }
    }

    const rawProductKey = String(body.product_key || '').trim();
    if (!products && !productKeys && !items && WIDE_BUNDLE_AREAS.has(rawProductKey as AdAreaKey)) {
      return c.json(
        {
          error:
            'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
        },
        400
      );
    }

    const productKey =
      !products &&
      !productKeys &&
      !items &&
      (VALID_SELLABLE_PRODUCTS.has(rawProductKey as SellableAdProductKey) ||
        rawProductKey === 'entry_popup' ||
        rawProductKey === 'center_area')
        ? (rawProductKey as AdProductKey)
        : undefined;

    if (!products && !productKeys && !items && !productKey) {
      return c.json({ error: 'En az bir reklam ürünü seçmelisiniz.' }, 400);
    }

    const firstProdCreativeImg =
      products
        ?.map(
          (p) =>
            p.image_url ||
            (p.area_creatives
              ? Object.values(p.area_creatives).find((v) => v?.image_url)?.image_url
              : undefined)
        )
        .find(Boolean) ||
      (topAreaCreativesRes.value
        ? Object.values(topAreaCreativesRes.value).find((v) => v?.image_url)?.image_url
        : undefined);

    const firstProdAssetId =
      products
        ?.map(
          (p) =>
            p.image_asset_id ??
            (p.area_creatives
              ? Object.values(p.area_creatives).find((v) => v?.image_asset_id != null)
                  ?.image_asset_id
              : undefined)
        )
        .find((id): id is number => typeof id === 'number' && id > 0) ??
      (topAreaCreativesRes.value
        ? Object.values(topAreaCreativesRes.value).find((v) => v?.image_asset_id != null)
            ?.image_asset_id
        : undefined) ??
      items?.map((i) => i.image_asset_id).find((id): id is number => typeof id === 'number' && id > 0) ??
      null;

    const effectiveFallbackImg =
      imageUrl ||
      firstProdCreativeImg ||
      items?.map((i) => i.image_url).find(Boolean) ||
      '';
    const effectiveFallbackAssetId = imageAssetId ?? firstProdAssetId;
    const effectiveFallbackTarget =
      targetUrl ||
      products
        ?.map(
          (p) =>
            p.target_url ||
            (p.area_creatives
              ? Object.values(p.area_creatives).find((v) => v?.target_url)?.target_url
              : undefined)
        )
        .find(Boolean) ||
      items?.map((i) => i.target_url).find(Boolean) ||
      '';

    const missingOrInvalidFields: string[] = [];
    if (serverName.length < 2) missingOrInvalidFields.push('Sunucu adı');
    if (contactInfo.length < 3) missingOrInvalidFields.push('İletişim bilgisi');
    if (adTitle.length < 3) missingOrInvalidFields.push('Reklam başlığı');
    if (!effectiveFallbackImg) missingOrInvalidFields.push('Reklam görseli');
    if (!effectiveFallbackTarget) missingOrInvalidFields.push('Geçerli hedef bağlantı (https://)');
    if (senderName.length < 2) missingOrInvalidFields.push('Ödemeyi yapan ad soyad');

    if (missingOrInvalidFields.length > 0) {
      return c.json(
        {
          error: `Sunucu adı, iletişim bilgisi, reklam başlığı, reklam görseli, geçerli hedef bağlantı (https://) ve ödemeyi yapan ad soyad zorunludur. (Eksik/geçersiz: ${missingOrInvalidFields.join(', ')})`,
        },
        400
      );
    }

    const GIF_AREA_ERROR =
      'GIF / animasyonlu reklamlar yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarında kullanılabilir. Diğer alanlar için JPG, PNG veya WebP yükleyin.';

    if (topAreaCreativesRes.value) {
      for (const [ak, creative] of Object.entries(topAreaCreativesRes.value)) {
        if (
          !isGifAllowedForAreaKey(ak) &&
          creative &&
          (await isCreativeGif(store, creative.image_asset_id, creative.image_url))
        ) {
          return c.json({ error: GIF_AREA_ERROR }, 400);
        }
      }
    }

    if (products && products.length > 0) {
      for (const prod of products) {
        if (prod.area_creatives) {
          for (const [ak, creative] of Object.entries(prod.area_creatives)) {
            if (
              !isGifAllowedForAreaKey(ak) &&
              creative &&
              (await isCreativeGif(store, creative.image_asset_id, creative.image_url))
            ) {
              return c.json({ error: GIF_AREA_ERROR }, 400);
            }
          }
        }
        const areas = PRODUCT_AREA_MAP[prod.product_key] || [];
        for (const ak of areas) {
          if (isGifAllowedForAreaKey(ak)) continue;
          const areaOverride =
            prod.area_creatives?.[ak] ?? topAreaCreativesRes.value?.[ak];
          const resolvedAssetId =
            areaOverride?.image_asset_id !== undefined
              ? areaOverride.image_asset_id
              : prod.image_asset_id !== undefined
                ? prod.image_asset_id
                : imageAssetId;
          const resolvedImageUrl =
            areaOverride?.image_url || prod.image_url || imageUrl;
          if (await isCreativeGif(store, resolvedAssetId, resolvedImageUrl)) {
            return c.json({ error: GIF_AREA_ERROR }, 400);
          }
        }
      }
    } else if (productKeys && productKeys.length > 0) {
      for (const pk of productKeys) {
        const areas = PRODUCT_AREA_MAP[pk] || [];
        for (const ak of areas) {
          if (isGifAllowedForAreaKey(ak)) continue;
          const areaOverride = topAreaCreativesRes.value?.[ak];
          const resolvedAssetId =
            areaOverride?.image_asset_id !== undefined
              ? areaOverride.image_asset_id
              : imageAssetId;
          const resolvedImageUrl = areaOverride?.image_url || imageUrl;
          if (await isCreativeGif(store, resolvedAssetId, resolvedImageUrl)) {
            return c.json({ error: GIF_AREA_ERROR }, 400);
          }
        }
      }
    } else if (items && items.length > 0) {
      for (const item of items) {
        if (
          !isGifAllowedForAreaKey(item.area_key) &&
          (await isCreativeGif(
            store,
            item.image_asset_id ?? imageAssetId,
            item.image_url || imageUrl
          ))
        ) {
          return c.json({ error: GIF_AREA_ERROR }, 400);
        }
      }
    } else if (productKey) {
      const areas = PRODUCT_AREA_MAP[productKey] || [];
      for (const ak of areas) {
        if (isGifAllowedForAreaKey(ak)) continue;
        const areaOverride = topAreaCreativesRes.value?.[ak];
        const resolvedAssetId =
          areaOverride?.image_asset_id !== undefined
            ? areaOverride.image_asset_id
            : imageAssetId;
        const resolvedImageUrl = areaOverride?.image_url || imageUrl;
        if (await isCreativeGif(store, resolvedAssetId, resolvedImageUrl)) {
          return c.json({ error: GIF_AREA_ERROR }, 400);
        }
      }
    }

    const result = await store.createUserAdOrder(user.id, {
      product_key: productKey,
      product_keys: productKeys,
      products,
      items,
      area_creatives: topAreaCreativesRes.value,
      server_name: serverName.slice(0, 120),
      contact_name: contactName.slice(0, 120),
      contact_info: contactInfo.slice(0, 160),
      ad_title: adTitle.slice(0, 140),
      ad_description: adDescription.slice(0, 260),
      image_url: effectiveFallbackImg,
      image_asset_id: effectiveFallbackAssetId,
      target_url: effectiveFallbackTarget,
      payment_method: paymentMethod,
      sender_name: senderName.slice(0, 120),
    });

    if (!result.ok) {
      const status =
        result.code === 'CONFLICT' ? 409 : result.code === 'NOT_FOUND' ? 404 : 400;
      return c.json({ error: result.error }, status);
    }

    return c.json(
      {
        order: result.order,
        message:
          'Reklam siparişiniz oluşturuldu ve seçilen alanlar 7 günlük yayın paketi olarak rezerve edildi. Ödemeniz yönetici tarafından doğrulandığında reklamınız yayına alınacaktır.',
      },
      201
    );
  });

  app.patch('/api/user/ad-orders/:id/cancel', requireStore, requireAuth, async (c) => {
    const orderId = Number(c.req.param('id'));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return c.json({ error: 'Geçersiz sipariş kimliği.' }, 400);
    }
    const ok = await getStoreOrThrow(c).cancelUserAdOrder(c.get('user')!.id, orderId);
    if (!ok) {
      return c.json(
        { error: 'Yalnızca ödeme/onay bekleyen siparişler iptal edilebilir.' },
        400
      );
    }
    return c.json({
      cancelled: true,
      message: 'Reklam siparişiniz iptal edildi ve rezervasyon serbest bırakıldı.',
    });
  });

  // -------------------- ADMIN PANEL ROUTES --------------------

  app.get('/api/admin/analytics', requireStore, requireAuth, requireAdmin, async (c) => {
    const analytics = await getStoreOrThrow(c).getAdminAnalytics();
    return c.json(analytics);
  });

  app.get('/api/admin/submissions', requireStore, requireAuth, requireAdmin, async (c) => {
    const submissions = await getStoreOrThrow(c).listAdminSubmissions();
    return c.json({ submissions });
  });

  app.post('/api/admin/submissions/:id/review', requireStore, requireAuth, requireAdmin, async (c) => {
    const subId = Number(c.req.param('id'));
    const body = await readBody(c);
    const action = body.action;
    if (!Number.isInteger(subId) || subId <= 0 || (action !== 'approve' && action !== 'reject')) {
      return c.json({ error: 'Geçersiz inceleme işlemi.' }, 400);
    }

    const cleanNote = body.admin_note ? String(body.admin_note).trim() : null;
    const result = await getStoreOrThrow(c).reviewSubmission(
      subId,
      c.get('user')!.id,
      action,
      cleanNote
    );
    if (result.notFound) {
      return c.json({ error: 'Başvuru bulunamadı.' }, 404);
    }

    if (action === 'approve') {
      return c.json({
        message: 'Sunucu başvurusu onaylandı ve yayına alındı.',
        approvedServerId: result.approvedServerId,
      });
    }

    return c.json({ message: 'Başvuru reddedildi.' });
  });

  app.get('/api/admin/servers', requireStore, requireAuth, requireAdmin, async (c) => {
    const servers = await getStoreOrThrow(c).listAdminServers();
    return c.json({ servers });
  });

  app.get('/api/admin/servers/expired', requireStore, requireAuth, requireAdmin, async (c) => {
    const q = String(c.req.query('q') || '').trim().slice(0, 120);
    const rawSort = String(c.req.query('sort') || 'expired_desc').trim();
    const validSorts: ExpiredServerSort[] = [
      'expired_desc',
      'expired_asc',
      'published_desc',
      'votes_desc',
      'views_desc',
      'name_asc',
    ];
    const sort: ExpiredServerSort = validSorts.includes(rawSort as ExpiredServerSort)
      ? (rawSort as ExpiredServerSort)
      : 'expired_desc';
    const rawPage = Number(c.req.query('page') || 1);
    const rawLimit = Number(c.req.query('limit') || 12);
    const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
    const limit = Number.isFinite(rawLimit) ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 12;

    const result = await getStoreOrThrow(c).listAdminExpiredServers({
      q,
      sort,
      page,
      limit,
    });
    return c.json(result);
  });

  app.post('/api/admin/servers/:id/republish', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz sunucu kimliği.' }, 400);
    }

    const server = await getStoreOrThrow(c).republishExpiredServer(id);
    if (!server) {
      return c.json({ error: 'Sunucu bulunamadı.' }, 404);
    }

    return c.json({
      server,
      message: 'Sunucu yeniden yayına alındı ve 14 günlük yeni yayın süresi başlatıldı.',
    });
  });

  app.post('/api/admin/servers', requireStore, requireAuth, requireAdmin, async (c) => {
    const body = await readBody(c);
    const name = String(body.name || '').trim();
    const serverType = String(body.server_type || '').trim();
    const levelRange = String(body.level_range || '1-105').trim();
    const openingDate =
      parseIstanbulInputToUtcIso(String(body.opening_date || '').trim()) ||
      new Date().toISOString();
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
      return c.json(
        { error: 'Sunucu adı, türü ve geçerli website/Discord adresleri zorunludur.' },
        400
      );
    }

    const rawRates =
      body.rates && typeof body.rates === 'object' ? (body.rates as Record<string, unknown>) : {};
    const rates = {
      exp: String(rawRates.exp || '%100'),
      drop: String(rawRates.drop || '%100'),
      yang: String(rawRates.yang || '%100'),
    };

    const packageTier =
      body.package_tier === 'premium' || body.package_tier === 'featured' || body.package_tier === 'none'
        ? (body.package_tier as ServerPackageTier)
        : undefined;
    const rawPkgDuration =
      body.package_duration_days !== undefined && body.package_duration_days !== null && body.package_duration_days !== ''
        ? Number(body.package_duration_days)
        : null;
    if (rawPkgDuration !== null && (!Number.isFinite(rawPkgDuration) || rawPkgDuration < 1 || rawPkgDuration > 3650)) {
      return c.json({ error: 'Paket yayın süresi 1 ile 3650 gün arasında olmalıdır.' }, 400);
    }

    const server = await getStoreOrThrow(c).createAdminServer(c.get('user')!.id, {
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
      package_tier: packageTier,
      package_duration_days: rawPkgDuration !== null ? Math.round(rawPkgDuration) : undefined,
      package_ends_at:
        typeof body.package_ends_at === 'string' && body.package_ends_at.trim()
          ? body.package_ends_at.trim()
          : body.package_ends_at === null
            ? null
            : undefined,
    });

    return c.json({ server }, 201);
  });

  app.put('/api/admin/servers/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz sunucu kimliği.' }, 400);
    }

    const body = await readBody(c);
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

    const rawRates =
      body.rates && typeof body.rates === 'object'
        ? (body.rates as Record<string, unknown>)
        : undefined;
    const rates = rawRates
      ? {
          exp: String(rawRates.exp || '%100'),
          drop: String(rawRates.drop || '%100'),
          yang: String(rawRates.yang || '%100'),
        }
      : undefined;

    const packageTier =
      body.package_tier === 'premium' || body.package_tier === 'featured' || body.package_tier === 'none'
        ? (body.package_tier as ServerPackageTier)
        : undefined;
    const rawPkgDuration =
      body.package_duration_days !== undefined
        ? body.package_duration_days === null || body.package_duration_days === ''
          ? null
          : Number(body.package_duration_days)
        : undefined;
    if (
      rawPkgDuration !== undefined &&
      rawPkgDuration !== null &&
      (!Number.isFinite(rawPkgDuration) || rawPkgDuration < 1 || rawPkgDuration > 3650)
    ) {
      return c.json({ error: 'Paket yayın süresi 1 ile 3650 gün arasında olmalıdır.' }, 400);
    }

    const updated = await getStoreOrThrow(c).updateAdminServer(id, {
      name: body.name !== undefined ? String(body.name).trim() : undefined,
      server_type: body.server_type !== undefined ? String(body.server_type).trim() : undefined,
      level_range: body.level_range !== undefined ? String(body.level_range).trim() : undefined,
      opening_date:
        body.opening_date !== undefined
          ? parseIstanbulInputToUtcIso(String(body.opening_date).trim()) || undefined
          : undefined,
      status,
      short_description:
        body.short_description !== undefined ? String(body.short_description).trim() : undefined,
      description: body.description !== undefined ? String(body.description).trim() : undefined,
      is_featured: body.is_featured !== undefined ? Boolean(body.is_featured) : undefined,
      is_sponsored: body.is_sponsored !== undefined ? Boolean(body.is_sponsored) : undefined,
      package_tier: packageTier,
      package_duration_days:
        rawPkgDuration === undefined
          ? undefined
          : rawPkgDuration === null
            ? null
            : Math.round(rawPkgDuration),
      package_ends_at:
        body.package_ends_at !== undefined
          ? body.package_ends_at === null || body.package_ends_at === ''
            ? null
            : String(body.package_ends_at).trim()
          : undefined,
      cover_image: coverImage,
      website_url: websiteUrl,
      discord_url: discordUrl,
      rates,
    });

    if (!updated) {
      return c.json({ error: 'Sunucu bulunamadı.' }, 404);
    }

    return c.json({ server: updated });
  });

  app.delete('/api/admin/servers/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz sunucu kimliği.' }, 400);
    }
    await getStoreOrThrow(c).deleteServer(id);
    return c.json({ deleted: true });
  });

  app.delete('/api/admin/demo-servers', requireStore, requireAuth, requireAdmin, async (c) => {
    await getStoreOrThrow(c).clearDemoData();
    return c.json({ message: 'Örnek vitrin verileri temizlendi.' });
  });

  // Categories CRUD
  app.post('/api/admin/categories', requireStore, requireAuth, requireAdmin, async (c) => {
    const body = await readBody(c);
    const name = String(body.name || '').trim();
    const description = String(body.description || '').trim();
    const sortOrder = Number(body.sort_order || 10);
    if (name.length < 2) {
      return c.json({ error: 'Kategori adı en az 2 karakter olmalıdır.' }, 400);
    }
    const category = await getStoreOrThrow(c).createCategory({
      name,
      description,
      sort_order: sortOrder,
    });
    return c.json({ category }, 201);
  });

  app.put('/api/admin/categories/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    const body = await readBody(c);
    const name = String(body.name || '').trim();
    const description = String(body.description || '').trim();
    const sortOrder = Number(body.sort_order || 0);
    if (!Number.isInteger(id) || id <= 0 || name.length < 2) {
      return c.json({ error: 'Kategori adı geçersiz.' }, 400);
    }
    const category = await getStoreOrThrow(c).updateCategory(id, {
      name,
      description,
      sort_order: sortOrder,
    });
    if (!category) {
      return c.json({ error: 'Kategori bulunamadı.' }, 404);
    }
    return c.json({ category });
  });

  app.delete('/api/admin/categories/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz kategori kimliği.' }, 400);
    }
    await getStoreOrThrow(c).deleteCategory(id);
    return c.json({ deleted: true });
  });

  // Packages CRUD
  app.get('/api/admin/packages', requireStore, requireAuth, requireAdmin, async (c) => {
    const packages = await getStoreOrThrow(c).listAdminPackages();
    return c.json({ packages });
  });

  app.put('/api/admin/packages/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz paket kimliği.' }, 400);
    }

    const body = await readBody(c);
    const priceTl = body.price_tl !== undefined ? Number(body.price_tl) : undefined;
    if (priceTl !== undefined && (!Number.isFinite(priceTl) || priceTl < 0)) {
      return c.json({ error: 'Geçerli bir TL fiyatı giriniz.' }, 400);
    }

    const durationDays = body.duration_days !== undefined ? Number(body.duration_days) : undefined;
    if (
      durationDays !== undefined &&
      (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650)
    ) {
      return c.json({ error: 'Geçerli bir yayın süresi (1-3650 gün arası tam sayı) giriniz.' }, 400);
    }

    const features = Array.isArray(body.features)
      ? body.features.map((f: unknown) => String(f).trim()).filter(Boolean)
      : undefined;

    const updated = await getStoreOrThrow(c).updatePackage(id, {
      name: body.name !== undefined ? String(body.name).trim() : undefined,
      price_tl: priceTl,
      duration_days: durationDays,
      description: body.description !== undefined ? String(body.description).trim() : undefined,
      features,
      is_active: body.is_active !== undefined ? Boolean(body.is_active) : undefined,
    });

    if (!updated) {
      return c.json({ error: 'Paket bulunamadı.' }, 404);
    }

    return c.json({ package: updated });
  });

  // Admin 5-Product Advertising Management, Spaces & Orders
  app.get('/api/admin/ad-products', requireStore, requireAuth, requireAdmin, async (c) => {
    const products = await getStoreOrThrow(c).listAdminAdProducts();
    c.header('Cache-Control', 'no-store');
    return c.json({ products });
  });

  const handleUpdateAdminAdProduct = async (c: Context<ApiAppEnv>) => {
    const keyOrId = String(c.req.param('keyOrId') || '').trim();
    if (!keyOrId) {
      return c.json({ error: 'Geçersiz reklam ürünü kimliği.' }, 400);
    }
    const body = await readBody(c);
    const priceTl =
      body.price_tl !== undefined
        ? (() => {
            if (
              body.price_tl === null ||
              body.price_tl === '' ||
              typeof body.price_tl === 'boolean' ||
              (typeof body.price_tl === 'string' && body.price_tl.trim() === '')
            ) {
              return NaN;
            }
            const n = Number(body.price_tl);
            return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
          })()
        : undefined;
    if (priceTl !== undefined && Number.isNaN(priceTl)) {
      return c.json({ error: '7 günlük fiyat 0 veya daha büyük geçerli bir sayı olmalıdır.' }, 400);
    }

    const maxConcurrent =
      body.max_concurrent_ads !== undefined ? Number(body.max_concurrent_ads) : undefined;
    if (
      maxConcurrent !== undefined &&
      (!Number.isFinite(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 20)
    ) {
      return c.json({ error: 'Maksimum eşzamanlı reklam kapasitesi 1 ile 20 arasında olmalıdır.' }, 400);
    }

    const imageUrl =
      body.image_url !== undefined
        ? body.image_url === ''
          ? ''
          : sanitizeSafeUrl(String(body.image_url), true) ?? ''
        : undefined;
    const targetUrl =
      body.target_url !== undefined
        ? body.target_url === ''
          ? ''
          : sanitizeSafeTargetUrl(String(body.target_url)) ?? ''
        : undefined;

    const parseDateOpt = (val: unknown): string | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return parseIstanbulInputToUtcIso(String(val).trim()) || String(val).trim();
    };

    const rawStatus = ['active', 'inactive', 'expired'].includes(String(body.status))
      ? (String(body.status) as 'active' | 'inactive' | 'expired')
      : undefined;

    let areaCreatives: Partial<Record<AdAreaKey, AdminAdProductBannerCreativeInput>> | undefined;
    if (body.area_creatives && typeof body.area_creatives === 'object' && !Array.isArray(body.area_creatives)) {
      areaCreatives = {};
      for (const [k, rawVal] of Object.entries(body.area_creatives as Record<string, unknown>)) {
        const ak = k.trim() as AdAreaKey;
        if (!VALID_AD_AREAS.has(ak) || !rawVal || typeof rawVal !== 'object') continue;
        const rec = rawVal as Record<string, unknown>;
        areaCreatives[ak] = {
          title: rec.title !== undefined ? String(rec.title).trim() : undefined,
          subtitle: rec.subtitle !== undefined ? String(rec.subtitle).trim() : undefined,
          image_url:
            rec.image_url !== undefined
              ? rec.image_url === ''
                ? ''
                : sanitizeSafeUrl(String(rec.image_url), true) ?? ''
              : undefined,
          target_url:
            rec.target_url !== undefined
              ? rec.target_url === ''
                ? ''
                : sanitizeSafeTargetUrl(String(rec.target_url)) ?? ''
              : undefined,
        };
      }
    }

    const store = getStoreOrThrow(c);
    if (areaCreatives) {
      for (const [ak, creative] of Object.entries(areaCreatives)) {
        if (
          !isGifAllowedForAreaKey(ak) &&
          creative?.image_url &&
          (await isCreativeGif(store, null, creative.image_url))
        ) {
          return c.json(
            {
              error:
                'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
            },
            400
          );
        }
      }
    }
    if (imageUrl && (await isCreativeGif(store, null, imageUrl))) {
      let resolvedProductKey = keyOrId;
      if (!isGifAllowedForProductKey(resolvedProductKey)) {
        const allProds = await store.listAdminAdProducts();
        const foundProd = allProds.find(
          (p) => p.product_key === keyOrId || String(p.id) === keyOrId
        );
        if (foundProd) {
          resolvedProductKey = foundProd.product_key;
        }
      }
      if (!isGifAllowedForProductKey(resolvedProductKey)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını kapsayan Yan + Üst Reklam Paketi için kullanılabilir.',
          },
          400
        );
      }
    }

    const updated = await store.updateAdminAdProduct(keyOrId, {
      name: body.name !== undefined ? String(body.name).trim() : undefined,
      description: body.description !== undefined ? String(body.description).trim() : undefined,
      price_tl: priceTl,
      is_active: body.is_active !== undefined ? Boolean(body.is_active) : undefined,
      is_for_sale: body.is_for_sale !== undefined ? Boolean(body.is_for_sale) : undefined,
      max_concurrent_ads: maxConcurrent !== undefined ? Math.round(maxConcurrent) : undefined,
      banner_is_active:
        body.banner_is_active !== undefined ? Boolean(body.banner_is_active) : undefined,
      status: rawStatus,
      title: body.title !== undefined ? String(body.title).trim() : undefined,
      subtitle: body.subtitle !== undefined ? String(body.subtitle).trim() : undefined,
      image_url: imageUrl,
      target_url: targetUrl,
      starts_at: parseDateOpt(body.starts_at),
      ends_at: parseDateOpt(body.ends_at),
      popup_cooldown_hours:
        body.popup_cooldown_hours !== undefined ? Number(body.popup_cooldown_hours) : undefined,
      area_creatives: areaCreatives,
    });

    if (!updated) {
      return c.json({ error: 'Reklam ürünü bulunamadı.' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ product: updated, message: 'Reklam ürünü ayarları güncellendi.' });
  };

  app.put('/api/admin/ad-products/:keyOrId', requireStore, requireAuth, requireAdmin, handleUpdateAdminAdProduct);
  app.patch('/api/admin/ad-products/:keyOrId', requireStore, requireAuth, requireAdmin, handleUpdateAdminAdProduct);

  app.get('/api/admin/ad-spaces', requireStore, requireAuth, requireAdmin, async (c) => {
    const spaces = await getStoreOrThrow(c).listAdminAdSpaces();
    c.header('Cache-Control', 'no-store');
    return c.json({ spaces });
  });

  const handleUpdateAdminAdSpace = async (c: Context<ApiAppEnv>) => {
    const areaOrSlot = String(c.req.param('areaOrSlot') || '').trim();
    if (!areaOrSlot) {
      return c.json({ error: 'Geçersiz reklam alanı kimliği.' }, 400);
    }
    const body = await readBody(c);
    const parsePrice = (v: unknown): number | undefined => {
      if (v === undefined) return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    };
    const dailyPrice = parsePrice(body.daily_price_tl);
    const weeklyPrice = parsePrice(body.weekly_price_tl);
    const monthlyPrice = parsePrice(body.monthly_price_tl);
    if (
      (dailyPrice !== undefined && Number.isNaN(dailyPrice)) ||
      (weeklyPrice !== undefined && Number.isNaN(weeklyPrice)) ||
      (monthlyPrice !== undefined && Number.isNaN(monthlyPrice))
    ) {
      return c.json({ error: 'Fiyatlar 0 veya daha büyük geçerli sayılar olmalıdır.' }, 400);
    }

    const maxConcurrent =
      body.max_concurrent_ads !== undefined ? Number(body.max_concurrent_ads) : undefined;
    if (
      maxConcurrent !== undefined &&
      (!Number.isFinite(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 20)
    ) {
      return c.json({ error: 'Maksimum eşzamanlı reklam kapasitesi 1 ile 20 arasında olmalıdır.' }, 400);
    }

    const imageUrl =
      body.image_url !== undefined
        ? body.image_url === ''
          ? ''
          : sanitizeSafeUrl(String(body.image_url), true) ?? ''
        : undefined;
    const targetUrl =
      body.target_url !== undefined
        ? body.target_url === ''
          ? ''
          : sanitizeSafeTargetUrl(String(body.target_url)) ?? ''
        : undefined;

    const parseDateOpt = (val: unknown): string | null | undefined => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return parseIstanbulInputToUtcIso(String(val).trim()) || String(val).trim();
    };

    const rawStatus = ['active', 'inactive', 'expired'].includes(String(body.status))
      ? (String(body.status) as 'active' | 'inactive' | 'expired')
      : undefined;

    const store = getStoreOrThrow(c);
    if (imageUrl && (await isCreativeGif(store, null, imageUrl))) {
      if (!isGifAllowedForSlotKey(areaOrSlot)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
          },
          400
        );
      }
    }

    const updated = await store.updateAdminAdSpace(areaOrSlot, {
      name: body.name !== undefined ? String(body.name).trim() : undefined,
      description: body.description !== undefined ? String(body.description).trim() : undefined,
      dimensions_text:
        body.dimensions_text !== undefined ? String(body.dimensions_text).trim() : undefined,
      supported_ratios:
        body.supported_ratios !== undefined ? String(body.supported_ratios).trim() : undefined,
      daily_price_tl: dailyPrice,
      weekly_price_tl: weeklyPrice,
      monthly_price_tl: monthlyPrice,
      area_is_active: body.area_is_active !== undefined ? Boolean(body.area_is_active) : undefined,
      is_for_sale: body.is_for_sale !== undefined ? Boolean(body.is_for_sale) : undefined,
      max_concurrent_ads: maxConcurrent !== undefined ? Math.round(maxConcurrent) : undefined,
      is_active: body.is_active !== undefined ? Boolean(body.is_active) : undefined,
      status: rawStatus,
      title: body.title !== undefined ? String(body.title).trim() : undefined,
      subtitle: body.subtitle !== undefined ? String(body.subtitle).trim() : undefined,
      image_url: imageUrl,
      target_url: targetUrl,
      starts_at: parseDateOpt(body.starts_at),
      ends_at: parseDateOpt(body.ends_at),
      popup_cooldown_hours:
        body.popup_cooldown_hours !== undefined ? Number(body.popup_cooldown_hours) : undefined,
    });

    if (!updated) {
      return c.json({ error: 'Reklam alanı bulunamadı.' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ space: updated, message: 'Reklam alanı ayarları güncellendi.' });
  };

  app.put('/api/admin/ad-spaces/:areaOrSlot', requireStore, requireAuth, requireAdmin, handleUpdateAdminAdSpace);
  app.patch('/api/admin/ad-spaces/:areaOrSlot', requireStore, requireAuth, requireAdmin, handleUpdateAdminAdSpace);

  app.get('/api/admin/ad-orders', requireStore, requireAuth, requireAdmin, async (c) => {
    const orders = await getStoreOrThrow(c).listAdminAdOrders();
    c.header('Cache-Control', 'no-store');
    return c.json({ orders });
  });

  app.post('/api/admin/ad-orders/:id/review', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    const body = await readBody(c);
    const rawAction = String(body.action || '').trim();
    const validActions = new Set<AdminAdOrderReviewAction>([
      'confirm_payment',
      'approve_and_activate',
      'pause',
      'reject',
      'cancel',
      'fail_payment',
    ]);
    if (!Number.isInteger(id) || id <= 0 || !validActions.has(rawAction as AdminAdOrderReviewAction)) {
      return c.json({ error: 'Geçersiz sipariş inceleme işlemi.' }, 400);
    }

    const action = rawAction as AdminAdOrderReviewAction;
    const reason = body.reason != null ? String(body.reason).trim() : null;
    const adminNote = body.admin_note != null ? String(body.admin_note).trim() : null;
    const confirmPayment = body.confirm_payment === true;
    const startsAt =
      typeof body.starts_at === 'string' && body.starts_at.trim()
        ? parseIstanbulInputToUtcIso(body.starts_at.trim()) || body.starts_at.trim()
        : null;

    const result = await getStoreOrThrow(c).reviewAdminAdOrder(id, c.get('user')!.id, action, {
      reason,
      admin_note: adminNote,
      confirm_payment: confirmPayment,
      starts_at: startsAt,
      ends_at: null,
    });

    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'CONFLICT'
            ? 409
            : 400;
      return c.json({ error: result.error }, status);
    }

    const messages: Record<AdminAdOrderReviewAction, string> = {
      confirm_payment: 'Ödeme onaylandı. Sipariş 7 günlük yayın onayı için hazır.',
      approve_and_activate: 'Sipariş onaylandı ve seçilen reklam alanları 7 gün süreyle yayına alındı.',
      pause: 'Reklam siparişi manuel olarak yayından kaldırıldı.',
      reject: 'Reklam siparişi reddedildi ve ayrılan alanlar serbest bırakıldı.',
      cancel: 'Reklam siparişi iptal edildi ve ayrılan alanlar serbest bırakıldı.',
      fail_payment: 'Ödeme başarısız olarak işaretlendi ve ayrılan alanlar serbest bırakıldı.',
    };

    return c.json({ ok: true, order: result.order, message: messages[action] });
  });

  app.post('/api/admin/ad-orders/:id/items/:itemId/review', requireStore, requireAuth, requireAdmin, async (c) => {
    const orderId = Number(c.req.param('id'));
    const itemId = Number(c.req.param('itemId'));
    const body = await readBody(c);
    const rawAction = String(body.action || '').trim();
    if (
      !Number.isInteger(orderId) ||
      orderId <= 0 ||
      !Number.isInteger(itemId) ||
      itemId <= 0 ||
      (rawAction !== 'approve_and_activate' &&
        rawAction !== 'pause' &&
        rawAction !== 'unpublish' &&
        rawAction !== 'reject')
    ) {
      return c.json({ error: 'Geçersiz alan inceleme işlemi.' }, 400);
    }

    const startsAt =
      typeof body.starts_at === 'string' && body.starts_at.trim()
        ? parseIstanbulInputToUtcIso(body.starts_at.trim()) || body.starts_at.trim()
        : null;
    const reason = body.reason != null ? String(body.reason).trim() : null;

    const result = await getStoreOrThrow(c).reviewAdminAdOrderItem(
      orderId,
      itemId,
      c.get('user')!.id,
      rawAction,
      { reason, starts_at: startsAt, ends_at: null }
    );

    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'CONFLICT'
            ? 409
            : 400;
      return c.json({ error: result.error }, status);
    }

    const msg =
      rawAction === 'approve_and_activate'
        ? 'Reklam kalemi (paket alanlarıyla birlikte) 7 gün süreyle yayına alındı.'
        : rawAction === 'reject'
          ? 'Reklam kalemi reddedildi.'
          : 'Reklam kalemi manuel olarak yayından kaldırıldı.';
    return c.json({ ok: true, order: result.order, message: msg });
  });

  app.patch('/api/admin/ad-orders/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz sipariş kimliği.' }, 400);
    }

    const body = await readBody(c);
    const adTitle = String(body.ad_title || '').trim();
    if (adTitle.length < 2 || adTitle.length > 160) {
      return c.json({ error: 'Reklam başlığı 2 ile 160 karakter arasında olmalıdır.' }, 400);
    }

    let itemTitles: Record<number, string> | undefined;
    if (body.item_titles && typeof body.item_titles === 'object' && !Array.isArray(body.item_titles)) {
      itemTitles = {};
      for (const [k, v] of Object.entries(body.item_titles as Record<string, unknown>)) {
        const iid = Number(k);
        const val = String(v || '').trim();
        if (Number.isInteger(iid) && iid > 0 && val.length >= 2) {
          itemTitles[iid] = val.slice(0, 160);
        }
      }
    }

    const result = await getStoreOrThrow(c).updateAdminAdOrderTitle(id, {
      ad_title: adTitle,
      item_titles: itemTitles,
    });
    if (!result.ok) {
      const status = result.code === 'NOT_FOUND' ? 404 : 400;
      return c.json({ error: result.error }, status);
    }

    c.header('Cache-Control', 'no-store');
    return c.json({
      ok: true,
      order: result.order,
      message: 'Reklam başlığı güncellendi.',
    });
  });

  app.delete('/api/admin/ad-orders/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz sipariş kimliği.' }, 400);
    }

    const result = await getStoreOrThrow(c).deleteAdminRejectedAdOrder(id);
    if (!result.ok) {
      const status =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'CONFLICT'
            ? 409
            : 400;
      return c.json({ error: result.error }, status);
    }

    c.header('Cache-Control', 'no-store');
    return c.json({
      ok: true,
      deletedId: result.deletedId,
      message: 'Reddedilmiş reklam siparişi kalıcı olarak silindi.',
    });
  });

  // Admin Image Upload for Banners & Placements
  app.post('/api/admin/ad-uploads', requireStore, requireAuth, requireAdmin, async (c) => {
    return handleAdImageUpload(c, true);
  });

  // Campaigns & Banners Management
  app.get('/api/admin/campaigns', requireStore, requireAuth, requireAdmin, async (c) => {
    const campaigns = await getStoreOrThrow(c).listAdminCampaigns();
    return c.json({ campaigns });
  });

  app.post('/api/admin/campaigns', requireStore, requireAuth, requireAdmin, async (c) => {
    const body = await readBody(c);
    const packageId = Number(body.package_id);
    const serverName = String(body.server_name || '').trim();
    const bannerTitle = String(body.banner_title || '').trim();
    const bannerSubtitle = String(body.banner_subtitle || '').trim();
    const bannerImage =
      sanitizeSafeUrl(String(body.banner_image || ''), true) ||
      '/src/assets/images/ad_banner_chronicle_1796015546126.jpg';
    const targetUrl = sanitizeSafeTargetUrl(String(body.target_url || '')) || '/sunucular';
    const status = ['active', 'paused', 'pending_payment'].includes(String(body.status))
      ? String(body.status)
      : 'active';
    const imageAssetId =
      body.image_asset_id != null && Number.isInteger(Number(body.image_asset_id))
        ? Number(body.image_asset_id)
        : null;
    const deviceTarget = ['desktop', 'mobile', 'all'].includes(String(body.device_target))
      ? (String(body.device_target) as 'desktop' | 'mobile' | 'all')
      : 'all';
    const placementSlot =
      typeof body.placement_slot === 'string' && body.placement_slot.trim()
        ? body.placement_slot.trim().slice(0, 48)
        : null;

    if (!Number.isInteger(packageId) || packageId <= 0 || !serverName || !bannerTitle) {
      return c.json({ error: 'Paket, sunucu adı ve afiş başlığı zorunludur.' }, 400);
    }

    const store = getStoreOrThrow(c);
    if (await isCreativeGif(store, imageAssetId, bannerImage)) {
      if (!placementSlot || !isGifAllowedForSlotKey(placementSlot)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
          },
          400
        );
      }
    }

    const created = await store.createAdminCampaign(c.get('user')!.id, {
      package_id: packageId,
      server_name: serverName,
      banner_title: bannerTitle,
      banner_subtitle: bannerSubtitle,
      banner_image: bannerImage,
      target_url: targetUrl,
      status,
      image_asset_id: imageAssetId,
      device_target: deviceTarget,
      placement_slot: placementSlot,
    });

    if (!created) {
      return c.json({ error: 'Paket, sunucu adı ve afiş başlığı zorunludur.' }, 400);
    }

    return c.json({ id: created.id }, 201);
  });

  app.patch('/api/admin/campaigns/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz kampanya kimliği.' }, 400);
    }

    const body = await readBody(c);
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
        ? sanitizeSafeTargetUrl(String(body.target_url)) || undefined
        : undefined;
    const imageApprovalStatus = ['pending', 'approved', 'rejected'].includes(
      String(body.image_approval_status)
    )
      ? (String(body.image_approval_status) as 'pending' | 'approved' | 'rejected')
      : undefined;

    const store = getStoreOrThrow(c);
    if (bannerImage && (await isCreativeGif(store, null, bannerImage))) {
      const targetSlot =
        body.placement_slot !== undefined ? String(body.placement_slot || '').trim() : null;
      if (!targetSlot || !isGifAllowedForSlotKey(targetSlot)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
          },
          400
        );
      }
    }

    const updated = await store.updateAdminCampaign(id, {
      status,
      banner_title: bannerTitle,
      banner_subtitle: bannerSubtitle,
      banner_image: bannerImage,
      target_url: targetUrl,
      image_approval_status: imageApprovalStatus,
      image_rejection_reason:
        body.image_rejection_reason !== undefined
          ? String(body.image_rejection_reason || '')
          : undefined,
      rejection_reason:
        body.rejection_reason !== undefined ? String(body.rejection_reason || '') : undefined,
      device_target: ['desktop', 'mobile', 'all'].includes(String(body.device_target))
        ? (String(body.device_target) as 'desktop' | 'mobile' | 'all')
        : undefined,
      placement_slot:
        body.placement_slot !== undefined
          ? (body.placement_slot ? String(body.placement_slot).trim() : null)
          : undefined,
    });

    if (!updated) {
      return c.json({ error: 'Kampanya bulunamadı.' }, 404);
    }

    return c.json({ updated: true });
  });

  app.post('/api/admin/campaigns/:id/review', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    const body = await readBody(c);
    const action = body.action;
    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      (action !== 'approve' && action !== 'reject' && action !== 'pause' && action !== 'activate')
    ) {
      return c.json({ error: 'Geçersiz kampanya inceleme işlemi.' }, 400);
    }

    const reason = body.reason ? String(body.reason).trim() : null;
    const result = await getStoreOrThrow(c).reviewAdminCampaign(id, c.get('user')!.id, action, reason);
    if (!result.ok) {
      return c.json({ error: result.error || 'İşlem başarısız oldu.' }, 400);
    }

    const messages: Record<string, string> = {
      approve: 'Kampanya ve afiş görseli onaylandı.',
      activate: 'Kampanya tekrar aktifleştirildi.',
      pause: 'Kampanya duraklatıldı.',
      reject: 'Kampanya reddedildi.',
    };
    return c.json({ ok: true, message: messages[action] });
  });

  // Manual Payments Management
  app.get('/api/admin/payments', requireStore, requireAuth, requireAdmin, async (c) => {
    const payments = await getStoreOrThrow(c).listAdminPayments();
    return c.json({ payments });
  });

  app.post('/api/admin/payments/:id/verify', requireStore, requireAuth, requireAdmin, async (c) => {
    const paymentId = Number(c.req.param('id'));
    const body = await readBody(c);
    const action = body.action;
    if (
      !Number.isInteger(paymentId) ||
      paymentId <= 0 ||
      (action !== 'approve' && action !== 'reject' && action !== 'cancel')
    ) {
      return c.json({ error: 'Geçersiz ödeme doğrulama işlemi.' }, 400);
    }

    const rawReason = body.rejection_reason ?? body.admin_note;
    const cleanNote = rawReason ? String(rawReason).trim() : null;
    const result = await getStoreOrThrow(c).verifyPayment(
      paymentId,
      c.get('user')!.id,
      action,
      cleanNote
    );
    if (!result.ok) {
      return c.json({ error: 'Ödeme kaydı bulunamadı.' }, 404);
    }

    return c.json({
      message:
        action === 'approve'
          ? 'Ödeme onaylandı ve paket/kampanya yayına alındı.'
          : action === 'cancel'
            ? 'Ödeme kaydı iptal edildi.'
            : 'Ödeme kaydı reddedildi.',
    });
  });

  // Bank & IBAN Settings
  app.get('/api/admin/bank-settings', requireStore, requireAuth, requireAdmin, async (c) => {
    const settings = await getStoreOrThrow(c).getBankSettings();
    return c.json({ settings });
  });

  app.put('/api/admin/bank-settings', requireStore, requireAuth, requireAdmin, async (c) => {
    const body = await readBody(c);
    const bankName = String(body.bank_name || '').trim();
    const accountHolder = String(body.account_holder || '').trim();
    const iban = String(body.iban || '').replace(/\s+/g, ' ').trim().toUpperCase();
    const paymentDescription = String(body.payment_description || '').trim();
    const instructions = String(body.instructions || '').trim();

    if (!bankName || !accountHolder || !iban) {
      return c.json({ error: 'Banka adı, hesap sahibi ve IBAN alanları zorunludur.' }, 400);
    }

    const settings = await getStoreOrThrow(c).updateBankSettings(c.get('user')!.id, {
      bank_name: bankName,
      account_holder: accountHolder,
      iban,
      payment_description: paymentDescription,
      instructions,
    });
    return c.json({ settings, message: 'Banka ve IBAN ayarları güncellendi.' });
  });

  // Ad Placements Management
  app.get('/api/admin/placements', requireStore, requireAuth, requireAdmin, async (c) => {
    const placements = await getStoreOrThrow(c).listAdminPlacements();
    c.header('Cache-Control', 'no-store');
    return c.json({ placements });
  });

  const parsePlacementBoolean = (val: unknown): boolean | undefined => {
    if (val === undefined) return undefined;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    if (typeof val === 'string') {
      const clean = val.trim().toLowerCase();
      if (clean === 'true' || clean === '1' || clean === 'active') return true;
      if (clean === 'false' || clean === '0' || clean === 'inactive' || clean === '') return false;
    }
    return Boolean(val);
  };

  const handleUpdatePlacement = async (c: Context<ApiAppEnv>) => {
    const slotOrId = String(c.req.param('slotOrId') || '').trim();
    if (!slotOrId) {
      return c.json({ error: 'Geçersiz yerleşim alanı kimliği.' }, 400);
    }
    const body = await readBody(c);
    const imageUrl =
      body.image_url !== undefined
        ? body.image_url === ''
          ? ''
          : sanitizeSafeUrl(String(body.image_url), true) ?? ''
        : undefined;
    const targetUrl =
      body.target_url !== undefined
        ? body.target_url === ''
          ? ''
          : sanitizeSafeTargetUrl(String(body.target_url)) ?? ''
        : undefined;

    const rawStatus = ['active', 'inactive', 'expired'].includes(String(body.status))
      ? (String(body.status) as 'active' | 'inactive' | 'expired')
      : undefined;
    const parsedIsActive = parsePlacementBoolean(body.is_active);
    const resolvedIsActive =
      parsedIsActive !== undefined
        ? parsedIsActive
        : rawStatus === 'active'
          ? true
          : rawStatus === 'inactive' || rawStatus === 'expired'
            ? false
            : undefined;
    const resolvedStatus: 'active' | 'inactive' | 'expired' | undefined =
      resolvedIsActive === true
        ? 'active'
        : resolvedIsActive === false
          ? rawStatus === 'expired'
            ? 'expired'
            : 'inactive'
          : rawStatus;

    const store = getStoreOrThrow(c);
    if (imageUrl && (await isCreativeGif(store, null, imageUrl))) {
      let resolvedSlot = slotOrId;
      if (!isGifAllowedForSlotKey(resolvedSlot) && /^\d+$/.test(slotOrId)) {
        const allPlacements = await store.listAdminPlacements();
        const found = allPlacements.find((p) => String(p.id) === slotOrId);
        if (found) resolvedSlot = found.slot_key;
      }
      if (!isGifAllowedForSlotKey(resolvedSlot)) {
        return c.json(
          {
            error:
              'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
          },
          400
        );
      }
    }

    const updated = await store.updateAdPlacement(slotOrId, {
      is_active: resolvedIsActive,
      area_is_active: parsePlacementBoolean(body.area_is_active),
      is_for_sale: parsePlacementBoolean(body.is_for_sale),
      campaign_id:
        body.campaign_id !== undefined
          ? body.campaign_id === null || body.campaign_id === ''
            ? null
            : Number(body.campaign_id)
          : undefined,
      title: body.title !== undefined ? String(body.title).trim() : undefined,
      subtitle: body.subtitle !== undefined ? String(body.subtitle).trim() : undefined,
      image_url: imageUrl,
      target_url: targetUrl,
      popup_cooldown_hours:
        body.popup_cooldown_hours !== undefined ? Number(body.popup_cooldown_hours) : undefined,
      status: resolvedStatus,
    });
    if (!updated) {
      return c.json({ error: 'Reklam yerleşim alanı bulunamadı.' }, 404);
    }
    c.header('Cache-Control', 'no-store');
    return c.json({ placement: updated, message: 'Reklam yerleşim alanı güncellendi.' });
  };

  app.put('/api/admin/placements/:slotOrId', requireStore, requireAuth, requireAdmin, handleUpdatePlacement);
  app.patch('/api/admin/placements/:slotOrId', requireStore, requireAuth, requireAdmin, handleUpdatePlacement);

  // Users Management
  app.get('/api/admin/users', requireStore, requireAuth, requireAdmin, async (c) => {
    const users = await getStoreOrThrow(c).listUsers();
    return c.json({ users });
  });

  app.patch('/api/admin/users/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const targetId = String(c.req.param('id') || '').trim();
    if (!targetId) {
      return c.json({ error: 'Geçersiz kullanıcı kimliği.' }, 400);
    }
    if (targetId === String(c.get('user')!.id)) {
      return c.json(
        { error: 'Kendi yönetici rolünüzü veya durumunuzu değiştiremezsiniz.' },
        400
      );
    }

    const body = await readBody(c);
    const role = body.role === 'admin' ? 'admin' : body.role === 'user' ? 'user' : undefined;
    const status =
      body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : undefined;

    const updated = await getStoreOrThrow(c).updateAdminUser(targetId, { role, status });
    if (!updated) {
      return c.json({ error: 'Kullanıcı bulunamadı.' }, 404);
    }

    return c.json({ user: updated });
  });

  // Announcements & Contact Messages
  app.get('/api/admin/announcements', requireStore, requireAuth, requireAdmin, async (c) => {
    const announcements = await getStoreOrThrow(c).listAnnouncements();
    return c.json({ announcements });
  });

  app.post('/api/admin/announcements', requireStore, requireAuth, requireAdmin, async (c) => {
    const body = await readBody(c);
    const title = String(body.title || '').trim();
    const summary = String(body.summary || '').trim();
    const category = String(body.category || 'Duyuru').trim();
    if (title.length < 3 || summary.length < 10) {
      return c.json({ error: 'Duyuru başlığı ve özeti gereklidir.' }, 400);
    }
    const announcement = await getStoreOrThrow(c).createAnnouncement({
      title,
      summary,
      category,
    });
    return c.json({ announcement }, 201);
  });

  app.delete('/api/admin/announcements/:id', requireStore, requireAuth, requireAdmin, async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Geçersiz duyuru kimliği.' }, 400);
    }
    await getStoreOrThrow(c).deleteAnnouncement(id);
    return c.json({ deleted: true });
  });

  app.get('/api/admin/contact-messages', requireStore, requireAuth, requireAdmin, async (c) => {
    const messages = await getStoreOrThrow(c).listContactMessages();
    return c.json({ messages });
  });

  // -------------------- LIVE SUPPORT ROUTES --------------------
  registerSupportRoutes(app, {
    requireStore,
    requireAuth,
    requireAdmin,
    getStore: getStoreOrThrow,
    readBody,
  });

  // -------------------- AUTONOMOUS DISCOVERY ROUTES --------------------
  registerDiscoveryRoutes(app, {
    requireStore,
    requireAuth,
    requireAdmin,
    getDiscoveryStore: (c) => c.get('runtime').discoveryStore ?? null,
    readBody,
  });

  // Return JSON 404 for unmatched /api/* routes so they never fall back to SPA HTML
  app.notFound((c) => {
    return c.json({ error: 'API uç noktası bulunamadı.' }, 404);
  });

  app.onError((err, c) => {
    console.error('API Hatası:', sanitizeErrorMessage(err));
    return c.json({ error: 'Sunucu işlemi sırasında bir veritabanı hatası oluştu.' }, 500);
  });

  return app;
}
