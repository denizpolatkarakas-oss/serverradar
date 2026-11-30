import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  hashPassword,
  hashVisitorIdentifier,
  sanitizeSafeUrl,
  signToken,
  slugifyTr,
  verifyPassword,
  verifyToken,
} from './server/auth.ts';
import { db, initializeDatabase } from './server/db.ts';

initializeDatabase();

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface AuthUser {
  id: number;
  email: string;
  username: string;
  full_name: string;
  role: 'user' | 'admin';
  discord_tag: string | null;
  status: 'active' | 'suspended';
  created_at: string;
}

interface AuthedRequest extends Request {
  user?: AuthUser;
}

function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_ANON_KEY?.trim());
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function formatServerRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    owner_id: row.owner_id != null ? Number(row.owner_id) : null,
    category_id: row.category_id != null ? Number(row.category_id) : null,
    name: String(row.name),
    slug: String(row.slug),
    short_description: String(row.short_description),
    description: String(row.description),
    server_type: String(row.server_type),
    level_range: String(row.level_range),
    rates: parseJsonSafe(row.rates, { exp: '%100', drop: '%100', yang: '%100' }),
    opening_date: String(row.opening_date),
    status: String(row.status),
    is_featured: Boolean(row.is_featured),
    is_sponsored: Boolean(row.is_sponsored),
    cover_image: String(row.cover_image),
    logo_variant: String(row.logo_variant || 'dragon'),
    screenshots: parseJsonSafe<string[]>(row.screenshots, []),
    website_url: String(row.website_url),
    discord_url: String(row.discord_url),
    social_links: parseJsonSafe(row.social_links, {}),
    votes: Number(row.votes || 0),
    detail_views: Number(row.detail_views || 0),
    is_demo: Boolean(row.is_demo),
    created_at: String(row.created_at),
  };
}

function formatSubmissionRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    username: row.username ? String(row.username) : undefined,
    user_email: row.user_email ? String(row.user_email) : undefined,
    approved_server_id: row.approved_server_id != null ? Number(row.approved_server_id) : null,
    name: String(row.name),
    slug: String(row.slug),
    category_id: row.category_id != null ? Number(row.category_id) : null,
    server_type: String(row.server_type),
    level_range: String(row.level_range),
    rates: parseJsonSafe(row.rates, { exp: '%100', drop: '%100', yang: '%100' }),
    opening_date: String(row.opening_date),
    status: String(row.status),
    short_description: String(row.short_description),
    description: String(row.description),
    cover_image: String(row.cover_image),
    logo_variant: String(row.logo_variant || 'dragon'),
    screenshots: parseJsonSafe<string[]>(row.screenshots, []),
    website_url: String(row.website_url),
    discord_url: String(row.discord_url),
    social_links: parseJsonSafe(row.social_links, {}),
    approval_status: String(row.approval_status),
    admin_note: row.admin_note ? String(row.admin_note) : null,
    reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function getUniqueSlug(baseName: string, table: 'servers' | 'categories'): string {
  const base = slugifyTr(baseName);
  let candidate = base;
  let counter = 2;
  while (true) {
    const existing = db
      .prepare(`SELECT id FROM ${table} WHERE slug = ?`)
      .get(candidate) as { id: number } | undefined;
    if (!existing) return candidate;
    candidate = `${base}-${counter}`;
    counter += 1;
  }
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
  const userRow = db
    .prepare(
      'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
    )
    .get(payload.uid) as AuthUser | undefined;
  if (userRow && userRow.status === 'active') {
    req.user = userRow;
  }
  next();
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

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    const adminCount = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
    res.json({
      needsAdminSetup: adminCount === 0 && !envPasscodeSet,
      hasAdmin: adminCount > 0 || envPasscodeSet,
      supabaseConfigured: isSupabaseConfigured(),
      backendMode: isSupabaseConfigured() ? 'supabase_ready' : 'local_sqlite',
    });
  });

  app.post('/api/auth/bootstrap-admin', (req, res) => {
    const adminCount = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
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

    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername);
    if (existing) {
      res.status(409).json({ error: 'Bu e-posta veya kullanıcı adı zaten kayıtlı.' });
      return;
    }

    const passHash = hashPassword(cleanPass);
    const info = db
      .prepare(
        "INSERT INTO users (email, username, full_name, password_hash, role, status) VALUES (?, ?, ?, ?, 'admin', 'active')"
      )
      .run(cleanEmail, cleanUsername, cleanFullName, passHash);

    const userId = Number(info.lastInsertRowid);
    const user = db
      .prepare(
        'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
      )
      .get(userId) as unknown as AuthUser;

    const token = signToken(user.id, user.role);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/register', (req, res) => {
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
    if (cleanUsername.length < 3 || cleanUsername.length > 24 || !/^[a-zA-Z0-9_.-]+$/.test(cleanUsername)) {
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

    const existing = db
      .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
      .get(cleanEmail, cleanUsername);
    if (existing) {
      res.status(409).json({ error: 'Bu e-posta adresi veya kullanıcı adı zaten kullanılıyor.' });
      return;
    }

    const passHash = hashPassword(cleanPass);
    const info = db
      .prepare(
        "INSERT INTO users (email, username, full_name, password_hash, role, discord_tag, status) VALUES (?, ?, ?, ?, 'user', ?, 'active')"
      )
      .run(cleanEmail, cleanUsername, cleanFullName, passHash, cleanDiscord);

    const user = db
      .prepare(
        'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
      )
      .get(Number(info.lastInsertRowid)) as unknown as AuthUser;

    const token = signToken(user.id, user.role);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');

    if (!cleanEmail || !cleanPass) {
      res.status(400).json({ error: 'E-posta ve şifre gereklidir.' });
      return;
    }

    const row = db
      .prepare(
        'SELECT id, email, username, full_name, password_hash, role, discord_tag, status, created_at FROM users WHERE email = ?'
      )
      .get(cleanEmail) as (AuthUser & { password_hash: string }) | undefined;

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
        const adminCount = (
          db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
        ).c;
        if (adminCount === 0) {
          const username = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || 'yonetici';
          const info = db
            .prepare(
              "INSERT INTO users (email, username, full_name, password_hash, role, status) VALUES (?, ?, 'Platform Yöneticisi', ?, 'admin', 'active')"
            )
            .run(cleanEmail, username, hashPassword(envAdminPass));
          const created = db
            .prepare(
              'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
            )
            .get(Number(info.lastInsertRowid)) as unknown as AuthUser;
          res.json({ token: signToken(created.id, created.role), user: created });
          return;
        }
      }
    }

    if (!row || !verifyPassword(cleanPass, row.password_hash)) {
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
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.user });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const { full_name, discord_tag, current_password, new_password } = req.body ?? {};
    const cleanFullName = String(full_name || '').trim();
    const cleanDiscord = discord_tag ? String(discord_tag).trim().slice(0, 48) : null;

    if (cleanFullName.length < 2) {
      res.status(400).json({ error: 'Ad Soyad en az 2 karakter olmalıdır.' });
      return;
    }

    if (new_password) {
      const passStr = String(new_password);
      if (passStr.length < 8) {
        res.status(400).json({ error: 'Yeni şifre en az 8 karakter olmalıdır.' });
        return;
      }
      const currentRow = db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(userId) as { password_hash: string };
      if (!current_password || !verifyPassword(String(current_password), currentRow.password_hash)) {
        res.status(400).json({ error: 'Mevcut şifreniz doğrulanamadı.' });
        return;
      }
      db.prepare('UPDATE users SET full_name = ?, discord_tag = ?, password_hash = ? WHERE id = ?').run(
        cleanFullName,
        cleanDiscord,
        hashPassword(passStr),
        userId
      );
    } else {
      db.prepare('UPDATE users SET full_name = ?, discord_tag = ? WHERE id = ?').run(
        cleanFullName,
        cleanDiscord,
        userId
      );
    }

    const updated = db
      .prepare(
        'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
      )
      .get(userId) as unknown as AuthUser;
    res.json({ user: updated });
  });

  app.post('/api/auth/password-reset-request', (req, res) => {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(400).json({ error: 'E-posta adresi gereklidir.' });
      return;
    }

    const user = db
      .prepare('SELECT id, email FROM users WHERE email = ?')
      .get(cleanEmail) as { id: number; email: string } | undefined;

    if (!user) {
      // Do not leak user existence in production style, but return clean message
      res.json({
        message: 'Eğer bu e-posta adresine kayıtlı bir hesap varsa sıfırlama kodu oluşturuldu.',
      });
      return;
    }

    const resetCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    const tokenHash = crypto.createHash('sha256').update(resetCode).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    db.prepare(
      'INSERT INTO password_resets (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)'
    ).run(user.id, tokenHash, expiresAt);

    // Only expose reset preview code in local non-SMTP mode
    res.json({
      message: 'Şifre sıfırlama kodu oluşturuldu (15 dakika geçerli).',
      localPreviewCode: !isProduction ? resetCode : undefined,
    });
  });

  app.post('/api/auth/password-reset-confirm', (req, res) => {
    const { email, code, new_password } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanCode = String(code || '').trim().toUpperCase();
    const cleanPass = String(new_password || '');

    if (!cleanEmail || !cleanCode || cleanPass.length < 8) {
      res.status(400).json({ error: 'E-posta, doğrulama kodu ve en az 8 karakterli yeni şifre gereklidir.' });
      return;
    }

    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number }
      | undefined;
    if (!user) {
      res.status(400).json({ error: 'Geçersiz sıfırlama bilgisi.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
    const resetRow = db
      .prepare(
        'SELECT id, expires_at, used FROM password_resets WHERE user_id = ? AND token_hash = ? ORDER BY id DESC LIMIT 1'
      )
      .get(user.id, tokenHash) as { id: number; expires_at: string; used: number } | undefined;

    if (!resetRow || resetRow.used === 1 || new Date(resetRow.expires_at).getTime() < Date.now()) {
      res.status(400).json({ error: 'Sıfırlama kodu geçersiz veya süresi dolmuş.' });
      return;
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(cleanPass), user.id);
    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(resetRow.id);
    res.json({ message: 'Şifreniz başarıyla güncellendi. Yeni şifrenizle giriş yapabilirsiniz.' });
  });

  // -------------------- PUBLIC CONTENT & DIRECTORY --------------------

  app.get('/api/home', (_req, res) => {
    const featured = db
      .prepare(
        'SELECT * FROM servers WHERE is_featured = 1 OR is_sponsored = 1 ORDER BY is_sponsored DESC, votes DESC, created_at DESC LIMIT 6'
      )
      .all()
      .map((r) => formatServerRow(r as Record<string, unknown>));

    const recent = db
      .prepare('SELECT * FROM servers ORDER BY created_at DESC, id DESC LIMIT 6')
      .all()
      .map((r) => formatServerRow(r as Record<string, unknown>));

    const upcoming = db
      .prepare(
        "SELECT * FROM servers WHERE status = 'upcoming' ORDER BY opening_date ASC LIMIT 6"
      )
      .all()
      .map((r) => formatServerRow(r as Record<string, unknown>));

    const popular = db
      .prepare(
        'SELECT * FROM servers ORDER BY (detail_views + votes * 3) DESC, is_featured DESC LIMIT 6'
      )
      .all()
      .map((r) => formatServerRow(r as Record<string, unknown>));

    const categories = db
      .prepare(
        `SELECT c.*, COUNT(s.id) as server_count
         FROM categories c
         LEFT JOIN servers s ON s.server_type = c.name
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.id ASC`
      )
      .all();

    const banners = db
      .prepare(
        `SELECT c.*, p.name as package_name
         FROM advertising_campaigns c
         JOIN advertising_packages p ON p.id = c.package_id
         WHERE c.status = 'active'
         ORDER BY c.created_at DESC`
      )
      .all()
      .map((b) => ({
        ...b,
        is_demo: Boolean((b as Record<string, unknown>).is_demo),
      }));

    const announcements = db
      .prepare('SELECT * FROM announcements WHERE is_active = 1 ORDER BY published_at DESC LIMIT 4')
      .all()
      .map((a) => ({
        ...a,
        is_active: Boolean((a as Record<string, unknown>).is_active),
      }));

    const counts = db
      .prepare(
        `SELECT
          COUNT(*) as totalServers,
          SUM(CASE WHEN status = 'online' THEN 1 ELSE 0 END) as activeServers,
          SUM(CASE WHEN status = 'upcoming' THEN 1 ELSE 0 END) as upcomingServers,
          SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) as demoCount,
          SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) as realCount
         FROM servers`
      )
      .get() as Record<string, number>;

    res.json({
      featured,
      recent,
      upcoming,
      popular,
      categories,
      banners,
      announcements,
      stats: {
        totalServers: Number(counts.totalServers || 0),
        activeServers: Number(counts.activeServers || 0),
        upcomingServers: Number(counts.upcomingServers || 0),
        totalCategories: categories.length,
        demoCount: Number(counts.demoCount || 0),
        realCount: Number(counts.realCount || 0),
        backendMode: isSupabaseConfigured() ? 'supabase_ready' : 'local_sqlite',
        supabaseConfigured: isSupabaseConfigured(),
      },
    });
  });

  app.get('/api/categories', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*, COUNT(s.id) as server_count
         FROM categories c
         LEFT JOIN servers s ON s.server_type = c.name
         GROUP BY c.id
         ORDER BY c.sort_order ASC, c.id ASC`
      )
      .all();
    res.json({ categories: rows });
  });

  app.get('/api/servers', (req, res) => {
    const q = String(req.query.q || '').trim();
    const type = String(req.query.type || '').trim();
    const status = String(req.query.status || '').trim();
    const dateFilter = String(req.query.dateFilter || 'all').trim();
    const sort = String(req.query.sort || 'featured').trim();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(24, Math.max(1, Number(req.query.limit || 9)));

    const where: string[] = ['1=1'];
    const params: (string | number)[] = [];

    if (q) {
      where.push('(name LIKE ? OR short_description LIKE ? OR server_type LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    if (type && type !== 'Tümü') {
      where.push('server_type = ?');
      params.push(type);
    }
    if (status && status !== 'all') {
      where.push('status = ?');
      params.push(status);
    }
    if (dateFilter === 'this_week') {
      where.push("datetime(opening_date) >= datetime('now', '-1 day') AND datetime(opening_date) <= datetime('now', '+7 days')");
    } else if (dateFilter === 'this_month') {
      where.push("datetime(opening_date) >= datetime('now', '-1 day') AND datetime(opening_date) <= datetime('now', '+30 days')");
    } else if (dateFilter === 'opened') {
      where.push("datetime(opening_date) <= datetime('now')");
    } else if (dateFilter === 'upcoming_only') {
      where.push("datetime(opening_date) > datetime('now')");
    }

    let orderBy = 'is_sponsored DESC, is_featured DESC, votes DESC, created_at DESC';
    if (sort === 'newest') {
      orderBy = 'created_at DESC, id DESC';
    } else if (sort === 'popular') {
      orderBy = '(detail_views + votes * 3) DESC, is_featured DESC';
    } else if (sort === 'opening_soon') {
      orderBy = 'opening_date ASC';
    }

    const whereClause = where.join(' AND ');
    const totalRow = db
      .prepare(`SELECT COUNT(*) as total FROM servers WHERE ${whereClause}`)
      .get(...params) as { total: number };
    const total = Number(totalRow.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;

    const rows = db
      .prepare(`SELECT * FROM servers WHERE ${whereClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset)
      .map((r) => formatServerRow(r as Record<string, unknown>));

    res.json({
      servers: rows,
      pagination: {
        page: safePage,
        limit,
        total,
        totalPages,
      },
    });
  });

  app.get('/api/servers/:slug', (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const row = db.prepare('SELECT * FROM servers WHERE slug = ?').get(slug) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Sunucu bulunamadı.' });
      return;
    }

    const server = formatServerRow(row);
    const related = db
      .prepare(
        'SELECT * FROM servers WHERE id != ? AND server_type = ? ORDER BY is_featured DESC, votes DESC LIMIT 3'
      )
      .all(server.id, server.server_type)
      .map((r) => formatServerRow(r as Record<string, unknown>));

    res.json({ server, related });
  });

  app.post('/api/servers/:id/vote', (req, res) => {
    const serverId = Number(req.params.id);
    if (!Number.isInteger(serverId) || serverId <= 0) {
      res.status(400).json({ error: 'Geçersiz sunucu kimliği.' });
      return;
    }

    const existing = db.prepare('SELECT id, votes FROM servers WHERE id = ?').get(serverId) as
      | { id: number; votes: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Sunucu bulunamadı.' });
      return;
    }

    const visitorHash = hashVisitorIdentifier(
      req.ip || 'unknown',
      String(req.headers['user-agent'] || 'browser')
    );
    const key = `${visitorHash}:${serverId}`;
    const lastVoted = voteCooldowns.get(key) || 0;
    const cooldownMs = 12 * 60 * 60 * 1000;
    if (Date.now() - lastVoted < cooldownMs) {
      res.status(429).json({
        error: 'Bu sunucuya son 12 saat içinde zaten oy verdiniz.',
        votes: existing.votes,
      });
      return;
    }

    voteCooldowns.set(key, Date.now());
    db.prepare('UPDATE servers SET votes = votes + 1 WHERE id = ?').run(serverId);
    const updated = db.prepare('SELECT votes FROM servers WHERE id = ?').get(serverId) as {
      votes: number;
    };
    res.json({ votes: updated.votes, message: 'Oyunuz kaydedildi.' });
  });

  app.get('/api/packages', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM advertising_packages WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
      .all()
      .map((p) => {
        const row = p as Record<string, unknown>;
        return {
          ...row,
          price_tl: Number(row.price_tl),
          duration_days: Number(row.duration_days),
          features: parseJsonSafe<string[]>(row.features, []),
          is_active: Boolean(row.is_active),
        };
      });
    res.json({ packages: rows });
  });

  app.post('/api/contact', (req, res) => {
    const { name, email, subject, message } = req.body ?? {};
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim();
    const cleanSubject = String(subject || '').trim();
    const cleanMessage = String(message || '').trim();

    if (cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanMessage.length < 10) {
      res.status(400).json({ error: 'Lütfen adınız, geçerli e-posta adresiniz ve mesajınızı eksiksiz doldurun.' });
      return;
    }

    db.prepare(
      'INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)'
    ).run(cleanName, cleanEmail, cleanSubject || 'Genel İletişim', cleanMessage);

    res.status(201).json({ message: 'Mesajınız başarıyla iletildi. En kısa sürede dönüş yapılacaktır.' });
  });

  // -------------------- ANALYTICS TRACKING (REAL EVENTS ONLY) --------------------

  app.post('/api/analytics/pageview', (req, res) => {
    const { path: viewPath, page_type, server_id } = req.body ?? {};
    const cleanPath = String(viewPath || '/').slice(0, 200);
    const cleanType = String(page_type || 'static').slice(0, 40);
    const srvId = server_id != null && Number.isInteger(Number(server_id)) ? Number(server_id) : null;
    const visitorHash = hashVisitorIdentifier(
      req.ip || 'unknown',
      String(req.headers['user-agent'] || 'browser')
    );

    if (srvId) {
      const exists = db.prepare('SELECT id FROM servers WHERE id = ?').get(srvId);
      if (!exists) {
        res.status(404).json({ error: 'Sunucu bulunamadı.' });
        return;
      }
      db.prepare('UPDATE servers SET detail_views = detail_views + 1 WHERE id = ?').run(srvId);
    }

    db.prepare(
      'INSERT INTO page_views (path, page_type, server_id, visitor_hash) VALUES (?, ?, ?, ?)'
    ).run(cleanPath, cleanType, srvId, visitorHash);

    res.json({ recorded: true });
  });

  app.post('/api/analytics/ad-event', (req, res) => {
    const { campaign_id, event_type } = req.body ?? {};
    const campId = Number(campaign_id);
    if (!Number.isInteger(campId) || campId <= 0 || (event_type !== 'impression' && event_type !== 'click')) {
      res.status(400).json({ error: 'Geçersiz reklam etkinliği.' });
      return;
    }

    const exists = db.prepare('SELECT id FROM advertising_campaigns WHERE id = ?').get(campId);
    if (!exists) {
      res.status(404).json({ error: 'Kampanya bulunamadı.' });
      return;
    }

    const visitorHash = hashVisitorIdentifier(
      req.ip || 'unknown',
      String(req.headers['user-agent'] || 'browser')
    );

    db.prepare(
      'INSERT INTO advertisement_events (campaign_id, event_type, visitor_hash) VALUES (?, ?, ?)'
    ).run(campId, event_type, visitorHash);

    res.json({ recorded: true });
  });

  // -------------------- USER DASHBOARD ROUTES --------------------

  app.get('/api/user/submissions', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM server_submissions WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.user!.id)
      .map((r) => formatSubmissionRow(r as Record<string, unknown>));
    res.json({ submissions: rows });
  });

  app.post('/api/user/submissions', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const serverType = String(body.server_type || '').trim();
    const levelRange = String(body.level_range || '1-105').trim();
    const openingDate = String(body.opening_date || '').trim();
    const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
      ? String(body.status)
      : 'upcoming';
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
        error: 'Sunucu adı, türü, açılış tarihi, kısa açıklama (min 15) ve detaylı tanıtım (min 30) zorunludur.',
      });
      return;
    }
    if (!websiteUrl || !discordUrl) {
      res.status(400).json({
        error: 'Web sitesi ve Discord davet bağlantıları geçerli https:// veya http:// adresleri olmalıdır.',
      });
      return;
    }

    const catRow = db
      .prepare('SELECT id FROM categories WHERE name = ?')
      .get(serverType) as { id: number } | undefined;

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

    const slug = getUniqueSlug(name, 'servers');

    const info = db
      .prepare(`
        INSERT INTO server_submissions (
          user_id, name, slug, category_id, server_type, level_range, rates, opening_date,
          status, short_description, description, cover_image, logo_variant, screenshots,
          website_url, discord_url, social_links, approval_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `)
      .run(
        req.user!.id,
        name,
        slug,
        catRow?.id ?? null,
        serverType,
        levelRange,
        JSON.stringify(rates),
        openingDate,
        status,
        shortDesc,
        desc,
        coverImage,
        logoVariant,
        JSON.stringify(safeScreenshots.length ? safeScreenshots : [coverImage]),
        websiteUrl,
        discordUrl,
        JSON.stringify(socialLinks)
      );

    const created = db
      .prepare('SELECT * FROM server_submissions WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as Record<string, unknown>;

    res.status(201).json({ submission: formatSubmissionRow(created) });
  });

  app.put('/api/user/submissions/:id', requireAuth, (req: AuthedRequest, res) => {
    const subId = Number(req.params.id);
    const existing = db
      .prepare('SELECT * FROM server_submissions WHERE id = ? AND user_id = ?')
      .get(subId, req.user!.id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Başvuru bulunamadı.' });
      return;
    }

    const body = req.body ?? {};
    const name = String(body.name || existing.name).trim();
    const serverType = String(body.server_type || existing.server_type).trim();
    const levelRange = String(body.level_range || existing.level_range).trim();
    const openingDate = String(body.opening_date || existing.opening_date).trim();
    const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
      ? String(body.status)
      : String(existing.status);
    const shortDesc = String(body.short_description || existing.short_description).trim();
    const desc = String(body.description || existing.description).trim();
    const coverImage =
      sanitizeSafeUrl(String(body.cover_image || existing.cover_image), true) ||
      String(existing.cover_image);
    const websiteUrl = sanitizeSafeUrl(String(body.website_url || existing.website_url));
    const discordUrl = sanitizeSafeUrl(String(body.discord_url || existing.discord_url));

    if (!websiteUrl || !discordUrl || name.length < 3 || shortDesc.length < 15 || desc.length < 30) {
      res.status(400).json({ error: 'Lütfen tüm zorunlu sunucu alanlarını geçerli biçimde doldurun.' });
      return;
    }

    const rates = body.rates
      ? JSON.stringify({
          exp: String(body.rates.exp || '%100').slice(0, 20),
          drop: String(body.rates.drop || '%100').slice(0, 20),
          yang: String(body.rates.yang || '%100').slice(0, 20),
        })
      : String(existing.rates);

    // If it was rejected, resubmitting moves it back to pending review
    const nextApprovalStatus =
      existing.approval_status === 'rejected' ? 'pending' : String(existing.approval_status);

    db.prepare(`
      UPDATE server_submissions
      SET name = ?, server_type = ?, level_range = ?, rates = ?, opening_date = ?, status = ?,
          short_description = ?, description = ?, cover_image = ?, website_url = ?, discord_url = ?,
          approval_status = ?, updated_at = datetime('now')
      WHERE id = ? AND user_id = ?
    `).run(
      name,
      serverType,
      levelRange,
      rates,
      openingDate,
      status,
      shortDesc,
      desc,
      coverImage,
      websiteUrl,
      discordUrl,
      nextApprovalStatus,
      subId,
      req.user!.id
    );

    // If already approved and linked to a live server, sync owner-editable fields
    if (existing.approved_server_id && nextApprovalStatus === 'approved') {
      db.prepare(`
        UPDATE servers
        SET name = ?, server_type = ?, level_range = ?, rates = ?, opening_date = ?, status = ?,
            short_description = ?, description = ?, cover_image = ?, website_url = ?, discord_url = ?
        WHERE id = ? AND owner_id = ?
      `).run(
        name,
        serverType,
        levelRange,
        rates,
        openingDate,
        status,
        shortDesc,
        desc,
        coverImage,
        websiteUrl,
        discordUrl,
        Number(existing.approved_server_id),
        req.user!.id
      );
    }

    const updated = db
      .prepare('SELECT * FROM server_submissions WHERE id = ?')
      .get(subId) as Record<string, unknown>;
    res.json({ submission: formatSubmissionRow(updated) });
  });

  app.get('/api/user/campaigns', requireAuth, (req: AuthedRequest, res) => {
    const campaigns = db
      .prepare(
        `SELECT c.*, p.name as package_name, p.price_tl,
                (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'impression') as impressions,
                (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'click') as clicks
         FROM advertising_campaigns c
         JOIN advertising_packages p ON p.id = c.package_id
         WHERE c.user_id = ?
         ORDER BY c.created_at DESC`
      )
      .all(req.user!.id);

    const payments = db
      .prepare(
        `SELECT pay.*, pkg.name as package_name, cmp.server_name
         FROM payments pay
         JOIN advertising_packages pkg ON pkg.id = pay.package_id
         JOIN advertising_campaigns cmp ON cmp.id = pay.campaign_id
         WHERE pay.user_id = ?
         ORDER BY pay.created_at DESC`
      )
      .all(req.user!.id);

    res.json({ campaigns, payments });
  });

  app.post('/api/user/campaigns', requireAuth, (req: AuthedRequest, res) => {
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

    const pkg = db
      .prepare('SELECT * FROM advertising_packages WHERE id = ? AND is_active = 1')
      .get(packageId) as Record<string, unknown> | undefined;
    if (!pkg) {
      res.status(400).json({ error: 'Seçilen reklam paketi bulunamadı.' });
      return;
    }

    if (serverName.length < 2 || bannerTitle.length < 4 || !targetUrl || referenceCode.length < 4) {
      res.status(400).json({
        error: 'Sunucu adı, afiş başlığı, geçerli hedef bağlantı (https://) ve ödeme dekont/referans kodu zorunludur.',
      });
      return;
    }

    const serverId =
      body.server_id != null && Number.isInteger(Number(body.server_id))
        ? Number(body.server_id)
        : null;

    const campInfo = db
      .prepare(`
        INSERT INTO advertising_campaigns (
          user_id, package_id, server_id, server_name, placement, banner_title,
          banner_subtitle, banner_image, target_url, status, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 0)
      `)
      .run(
        req.user!.id,
        packageId,
        serverId,
        serverName,
        String(pkg.placement),
        bannerTitle,
        bannerSubtitle,
        bannerImage,
        targetUrl
      );

    const campaignId = Number(campInfo.lastInsertRowid);

    db.prepare(`
      INSERT INTO payments (
        campaign_id, user_id, package_id, amount_tl, currency, payment_method,
        reference_code, sender_name, status
      ) VALUES (?, ?, ?, ?, 'TRY', ?, ?, ?, 'pending')
    `).run(
      campaignId,
      req.user!.id,
      packageId,
      Number(pkg.price_tl),
      paymentMethod,
      referenceCode,
      senderName
    );

    res.status(201).json({
      message: 'Reklam talebiniz ve ödeme bildiriminiz kaydedildi. Yönetici onayının ardından kampanyanız yayına alınacaktır.',
      campaignId,
    });
  });

  // -------------------- ADMIN PANEL ROUTES --------------------

  app.get('/api/admin/analytics', requireAuth, requireAdmin, (_req, res) => {
    const dailyVisitors = (
      db
        .prepare(
          "SELECT COUNT(DISTINCT visitor_hash) as c FROM page_views WHERE datetime(created_at) >= datetime('now', '-1 day')"
        )
        .get() as { c: number }
    ).c;

    const weeklyVisitors = (
      db
        .prepare(
          "SELECT COUNT(DISTINCT visitor_hash) as c FROM page_views WHERE datetime(created_at) >= datetime('now', '-7 days')"
        )
        .get() as { c: number }
    ).c;

    const monthlyVisitors = (
      db
        .prepare(
          "SELECT COUNT(DISTINCT visitor_hash) as c FROM page_views WHERE datetime(created_at) >= datetime('now', '-30 days')"
        )
        .get() as { c: number }
    ).c;

    const totalPageViews = (
      db.prepare('SELECT COUNT(*) as c FROM page_views').get() as { c: number }
    ).c;

    const serverDetailViews = (
      db
        .prepare("SELECT COUNT(*) as c FROM page_views WHERE page_type = 'server_detail'")
        .get() as { c: number }
    ).c;

    const adImpressions = (
      db
        .prepare("SELECT COUNT(*) as c FROM advertisement_events WHERE event_type = 'impression'")
        .get() as { c: number }
    ).c;

    const adClicks = (
      db
        .prepare("SELECT COUNT(*) as c FROM advertisement_events WHERE event_type = 'click'")
        .get() as { c: number }
    ).c;

    const ctrPercent = adImpressions > 0 ? Number(((adClicks / adImpressions) * 100).toFixed(2)) : 0;

    // Build 14-day daily series from real events
    const dailyViewsMap = new Map<string, { visitors: number; pageViews: number; detailViews: number }>();
    const pvDailyRows = db
      .prepare(`
        SELECT date(created_at) as d,
               COUNT(DISTINCT visitor_hash) as visitors,
               COUNT(*) as pageViews,
               SUM(CASE WHEN page_type = 'server_detail' THEN 1 ELSE 0 END) as detailViews
        FROM page_views
        WHERE datetime(created_at) >= datetime('now', '-13 days')
        GROUP BY date(created_at)
      `)
      .all() as Array<{ d: string; visitors: number; pageViews: number; detailViews: number }>;

    for (const row of pvDailyRows) {
      dailyViewsMap.set(row.d, {
        visitors: Number(row.visitors),
        pageViews: Number(row.pageViews),
        detailViews: Number(row.detailViews),
      });
    }

    const adDailyMap = new Map<string, { impressions: number; clicks: number }>();
    const adDailyRows = db
      .prepare(`
        SELECT date(created_at) as d,
               SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as impressions,
               SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicks
        FROM advertisement_events
        WHERE datetime(created_at) >= datetime('now', '-13 days')
        GROUP BY date(created_at)
      `)
      .all() as Array<{ d: string; impressions: number; clicks: number }>;

    for (const row of adDailyRows) {
      adDailyMap.set(row.d, {
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
      });
    }

    const dailySeries = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86400000);
      const isoDate = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short' });
      const pv = dailyViewsMap.get(isoDate) || { visitors: 0, pageViews: 0, detailViews: 0 };
      const ad = adDailyMap.get(isoDate) || { impressions: 0, clicks: 0 };
      dailySeries.push({
        date: isoDate,
        label,
        visitors: pv.visitors,
        pageViews: pv.pageViews,
        detailViews: pv.detailViews,
        impressions: ad.impressions,
        clicks: ad.clicks,
      });
    }

    const weeklySeries = db
      .prepare(`
        SELECT strftime('%Y-W%W', created_at) as week,
               COUNT(DISTINCT visitor_hash) as visitors,
               COUNT(*) as pageViews
        FROM page_views
        WHERE datetime(created_at) >= datetime('now', '-56 days')
        GROUP BY strftime('%Y-W%W', created_at)
        ORDER BY week ASC
      `)
      .all()
      .map((r) => ({
        week: String((r as Record<string, unknown>).week),
        visitors: Number((r as Record<string, unknown>).visitors),
        pageViews: Number((r as Record<string, unknown>).pageViews),
      }));

    const monthlySeries = db
      .prepare(`
        SELECT strftime('%Y-%m', created_at) as month,
               COUNT(DISTINCT visitor_hash) as visitors,
               COUNT(*) as pageViews
        FROM page_views
        WHERE datetime(created_at) >= datetime('now', '-180 days')
        GROUP BY strftime('%Y-%m', created_at)
        ORDER BY month ASC
      `)
      .all()
      .map((r) => ({
        month: String((r as Record<string, unknown>).month),
        visitors: Number((r as Record<string, unknown>).visitors),
        pageViews: Number((r as Record<string, unknown>).pageViews),
      }));

    const mostViewedServers = db
      .prepare(`
        SELECT id, name, slug, server_type, detail_views as views, votes, is_demo
        FROM servers
        ORDER BY detail_views DESC, votes DESC
        LIMIT 8
      `)
      .all()
      .map((r) => ({
        id: Number((r as Record<string, unknown>).id),
        name: String((r as Record<string, unknown>).name),
        slug: String((r as Record<string, unknown>).slug),
        server_type: String((r as Record<string, unknown>).server_type),
        views: Number((r as Record<string, unknown>).views),
        votes: Number((r as Record<string, unknown>).votes),
        is_demo: Boolean((r as Record<string, unknown>).is_demo),
      }));

    const campaignPerformance = db
      .prepare(`
        SELECT c.id, c.server_name, c.banner_title, c.status,
               SUM(CASE WHEN e.event_type = 'impression' THEN 1 ELSE 0 END) as impressions,
               SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END) as clicks
        FROM advertising_campaigns c
        LEFT JOIN advertisement_events e ON e.campaign_id = c.id
        GROUP BY c.id
        ORDER BY c.created_at DESC
      `)
      .all()
      .map((r) => {
        const row = r as Record<string, unknown>;
        const imps = Number(row.impressions || 0);
        const clicks = Number(row.clicks || 0);
        return {
          id: Number(row.id),
          server_name: String(row.server_name),
          banner_title: String(row.banner_title),
          status: String(row.status),
          impressions: imps,
          clicks,
          ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
        };
      });

    res.json({
      dailyVisitors: Number(dailyVisitors),
      weeklyVisitors: Number(weeklyVisitors),
      monthlyVisitors: Number(monthlyVisitors),
      totalPageViews: Number(totalPageViews),
      serverDetailViews: Number(serverDetailViews),
      adImpressions: Number(adImpressions),
      adClicks: Number(adClicks),
      ctrPercent,
      dailySeries,
      weeklySeries,
      monthlySeries,
      mostViewedServers,
      campaignPerformance,
    });
  });

  app.get('/api/admin/submissions', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, u.username, u.email as user_email
         FROM server_submissions s
         JOIN users u ON u.id = s.user_id
         ORDER BY CASE WHEN s.approval_status = 'pending' THEN 0 ELSE 1 END, s.created_at DESC`
      )
      .all()
      .map((r) => formatSubmissionRow(r as Record<string, unknown>));
    res.json({ submissions: rows });
  });

  app.post('/api/admin/submissions/:id/review', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const subId = Number(req.params.id);
    const { action, admin_note } = req.body ?? {};
    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ error: 'Geçersiz inceleme işlemi.' });
      return;
    }

    const sub = db
      .prepare('SELECT * FROM server_submissions WHERE id = ?')
      .get(subId) as Record<string, unknown> | undefined;
    if (!sub) {
      res.status(404).json({ error: 'Başvuru bulunamadı.' });
      return;
    }

    const cleanNote = admin_note ? String(admin_note).trim() : null;

    if (action === 'approve') {
      let approvedServerId = sub.approved_server_id ? Number(sub.approved_server_id) : null;
      if (!approvedServerId) {
        const uniqueSlug = getUniqueSlug(String(sub.name), 'servers');
        const info = db
          .prepare(`
            INSERT INTO servers (
              owner_id, category_id, name, slug, short_description, description, server_type,
              level_range, rates, opening_date, status, is_featured, is_sponsored,
              cover_image, logo_variant, screenshots, website_url, discord_url, social_links, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, 0)
          `)
          .run(
            Number(sub.user_id),
            sub.category_id != null ? Number(sub.category_id) : null,
            String(sub.name),
            uniqueSlug,
            String(sub.short_description),
            String(sub.description),
            String(sub.server_type),
            String(sub.level_range),
            String(sub.rates),
            String(sub.opening_date),
            String(sub.status),
            String(sub.cover_image),
            String(sub.logo_variant || 'dragon'),
            String(sub.screenshots),
            String(sub.website_url),
            String(sub.discord_url),
            String(sub.social_links)
          );
        approvedServerId = Number(info.lastInsertRowid);
      }

      db.prepare(`
        UPDATE server_submissions
        SET approval_status = 'approved', approved_server_id = ?, admin_note = ?,
            reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(approvedServerId, cleanNote, req.user!.id, subId);

      res.json({ message: 'Sunucu başvurusu onaylandı ve yayına alındı.', approvedServerId });
      return;
    }

    db.prepare(`
      UPDATE server_submissions
      SET approval_status = 'rejected', admin_note = ?, reviewed_by = ?,
          reviewed_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?
    `).run(cleanNote || 'Başvuru kriterleri karşılanmadı.', req.user!.id, subId);

    res.json({ message: 'Başvuru reddedildi.' });
  });

  app.get('/api/admin/servers', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM servers ORDER BY is_demo ASC, created_at DESC')
      .all()
      .map((r) => formatServerRow(r as Record<string, unknown>));
    res.json({ servers: rows });
  });

  app.post('/api/admin/servers', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const name = String(body.name || '').trim();
    const serverType = String(body.server_type || '').trim();
    const levelRange = String(body.level_range || '1-105').trim();
    const openingDate = String(body.opening_date || new Date().toISOString()).trim();
    const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
      ? String(body.status)
      : 'online';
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

    const catRow = db
      .prepare('SELECT id FROM categories WHERE name = ?')
      .get(serverType) as { id: number } | undefined;

    const slug = getUniqueSlug(name, 'servers');
    const rates = JSON.stringify({
      exp: String(body.rates?.exp || '%100'),
      drop: String(body.rates?.drop || '%100'),
      yang: String(body.rates?.yang || '%100'),
    });

    const info = db
      .prepare(`
        INSERT INTO servers (
          owner_id, category_id, name, slug, short_description, description, server_type,
          level_range, rates, opening_date, status, is_featured, is_sponsored,
          cover_image, logo_variant, screenshots, website_url, discord_url, social_links, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0)
      `)
      .run(
        req.user!.id,
        catRow?.id ?? null,
        name,
        slug,
        shortDesc || `${name} Metin2 Private Server`,
        desc || shortDesc || `${name} resmi tanıtım sayfası.`,
        serverType,
        levelRange,
        rates,
        openingDate,
        status,
        body.is_featured ? 1 : 0,
        body.is_sponsored ? 1 : 0,
        coverImage,
        String(body.logo_variant || 'dragon'),
        JSON.stringify([coverImage]),
        websiteUrl,
        discordUrl
      );

    const created = db
      .prepare('SELECT * FROM servers WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    res.status(201).json({ server: formatServerRow(created) });
  });

  app.put('/api/admin/servers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM servers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Sunucu bulunamadı.' });
      return;
    }

    const body = req.body ?? {};
    const name = String(body.name ?? existing.name).trim();
    const serverType = String(body.server_type ?? existing.server_type).trim();
    const levelRange = String(body.level_range ?? existing.level_range).trim();
    const openingDate = String(body.opening_date ?? existing.opening_date).trim();
    const status = ['online', 'upcoming', 'closed'].includes(String(body.status))
      ? String(body.status)
      : String(existing.status);
    const shortDesc = String(body.short_description ?? existing.short_description).trim();
    const desc = String(body.description ?? existing.description).trim();
    const isFeatured =
      body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : Number(existing.is_featured);
    const isSponsored =
      body.is_sponsored !== undefined ? (body.is_sponsored ? 1 : 0) : Number(existing.is_sponsored);
    const coverImage =
      sanitizeSafeUrl(String(body.cover_image ?? existing.cover_image), true) ||
      String(existing.cover_image);
    const websiteUrl =
      sanitizeSafeUrl(String(body.website_url ?? existing.website_url)) ||
      String(existing.website_url);
    const discordUrl =
      sanitizeSafeUrl(String(body.discord_url ?? existing.discord_url)) ||
      String(existing.discord_url);

    const rates = body.rates
      ? JSON.stringify({
          exp: String(body.rates.exp || '%100'),
          drop: String(body.rates.drop || '%100'),
          yang: String(body.rates.yang || '%100'),
        })
      : String(existing.rates);

    db.prepare(`
      UPDATE servers
      SET name = ?, server_type = ?, level_range = ?, rates = ?, opening_date = ?, status = ?,
          short_description = ?, description = ?, is_featured = ?, is_sponsored = ?,
          cover_image = ?, website_url = ?, discord_url = ?
      WHERE id = ?
    `).run(
      name,
      serverType,
      levelRange,
      rates,
      openingDate,
      status,
      shortDesc,
      desc,
      isFeatured,
      isSponsored,
      coverImage,
      websiteUrl,
      discordUrl,
      id
    );

    const updated = db.prepare('SELECT * FROM servers WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ server: formatServerRow(updated) });
  });

  app.delete('/api/admin/servers/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM servers WHERE id = ?').run(id);
    res.json({ deleted: true });
  });

  app.delete('/api/admin/demo-servers', requireAuth, requireAdmin, (_req, res) => {
    db.prepare('DELETE FROM servers WHERE is_demo = 1').run();
    db.prepare('DELETE FROM advertising_campaigns WHERE is_demo = 1').run();
    res.json({ message: 'Örnek vitrin verileri temizlendi.' });
  });

  // Categories CRUD
  app.post('/api/admin/categories', requireAuth, requireAdmin, (req, res) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const sortOrder = Number(req.body?.sort_order || 10);
    if (name.length < 2) {
      res.status(400).json({ error: 'Kategori adı en az 2 karakter olmalıdır.' });
      return;
    }
    const slug = getUniqueSlug(name, 'categories');
    const info = db
      .prepare('INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)')
      .run(name, slug, description, sortOrder);
    const created = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ category: created });
  });

  app.put('/api/admin/categories/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const sortOrder = Number(req.body?.sort_order || 0);
    if (name.length < 2) {
      res.status(400).json({ error: 'Kategori adı geçersiz.' });
      return;
    }
    db.prepare('UPDATE categories SET name = ?, description = ?, sort_order = ? WHERE id = ?').run(
      name,
      description,
      sortOrder,
      id
    );
    const updated = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    res.json({ category: updated });
  });

  app.delete('/api/admin/categories/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    res.json({ deleted: true });
  });

  // Packages CRUD (Admin editable pricing!)
  app.get('/api/admin/packages', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM advertising_packages ORDER BY sort_order ASC, id ASC')
      .all()
      .map((p) => {
        const row = p as Record<string, unknown>;
        return {
          ...row,
          price_tl: Number(row.price_tl),
          duration_days: Number(row.duration_days),
          features: parseJsonSafe<string[]>(row.features, []),
          is_active: Boolean(row.is_active),
        };
      });
    res.json({ packages: rows });
  });

  app.put('/api/admin/packages/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM advertising_packages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paket bulunamadı.' });
      return;
    }

    const body = req.body ?? {};
    const name = String(body.name ?? existing.name).trim();
    const priceTl = Number(body.price_tl ?? existing.price_tl);
    const durationDays = Math.max(1, Number(body.duration_days ?? existing.duration_days));
    const description = String(body.description ?? existing.description).trim();
    const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
    const features = Array.isArray(body.features)
      ? JSON.stringify(body.features.map((f: unknown) => String(f).trim()).filter(Boolean))
      : String(existing.features);

    if (!Number.isFinite(priceTl) || priceTl < 0) {
      res.status(400).json({ error: 'Geçerli bir TL fiyatı giriniz.' });
      return;
    }

    db.prepare(`
      UPDATE advertising_packages
      SET name = ?, price_tl = ?, duration_days = ?, description = ?, features = ?, is_active = ?
      WHERE id = ?
    `).run(name, priceTl, durationDays, description, features, isActive, id);

    const updated = db.prepare('SELECT * FROM advertising_packages WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    res.json({
      package: {
        ...updated,
        price_tl: Number(updated.price_tl),
        duration_days: Number(updated.duration_days),
        features: parseJsonSafe<string[]>(updated.features, []),
        is_active: Boolean(updated.is_active),
      },
    });
  });

  // Campaigns & Banners Management
  app.get('/api/admin/campaigns', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*, p.name as package_name, p.price_tl, u.username,
                (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'impression') as impressions,
                (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'click') as clicks
         FROM advertising_campaigns c
         JOIN advertising_packages p ON p.id = c.package_id
         LEFT JOIN users u ON u.id = c.user_id
         ORDER BY c.created_at DESC`
      )
      .all()
      .map((r) => ({
        ...r,
        is_demo: Boolean((r as Record<string, unknown>).is_demo),
      }));
    res.json({ campaigns: rows });
  });

  app.post('/api/admin/campaigns', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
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

    const pkg = db.prepare('SELECT * FROM advertising_packages WHERE id = ?').get(packageId) as
      | Record<string, unknown>
      | undefined;
    if (!pkg || !serverName || !bannerTitle) {
      res.status(400).json({ error: 'Paket, sunucu adı ve afiş başlığı zorunludur.' });
      return;
    }

    const durationDays = Number(pkg.duration_days || 30);
    const info = db
      .prepare(`
        INSERT INTO advertising_campaigns (
          user_id, package_id, server_id, server_name, placement, banner_title,
          banner_subtitle, banner_image, target_url, status, starts_at, ends_at, is_demo
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now', ?), 0)
      `)
      .run(
        req.user!.id,
        packageId,
        serverName,
        String(pkg.placement),
        bannerTitle,
        bannerSubtitle,
        bannerImage,
        targetUrl,
        status,
        `+${durationDays} days`
      );

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  app.patch('/api/admin/campaigns/:id', requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM advertising_campaigns WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kampanya bulunamadı.' });
      return;
    }

    const body = req.body ?? {};
    const status = ['pending_payment', 'active', 'paused', 'rejected', 'expired'].includes(
      String(body.status)
    )
      ? String(body.status)
      : String(existing.status);
    const bannerTitle = String(body.banner_title ?? existing.banner_title).trim();
    const bannerSubtitle = String(body.banner_subtitle ?? existing.banner_subtitle).trim();
    const bannerImage =
      sanitizeSafeUrl(String(body.banner_image ?? existing.banner_image), true) ||
      String(existing.banner_image);
    const targetUrl =
      sanitizeSafeUrl(String(body.target_url ?? existing.target_url), true) ||
      String(existing.target_url);

    db.prepare(`
      UPDATE advertising_campaigns
      SET status = ?, banner_title = ?, banner_subtitle = ?, banner_image = ?, target_url = ?
      WHERE id = ?
    `).run(status, bannerTitle, bannerSubtitle, bannerImage, targetUrl, id);

    res.json({ updated: true });
  });

  // Manual Payments Management
  app.get('/api/admin/payments', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(`
        SELECT pay.*, u.username, u.email as user_email, pkg.name as package_name, cmp.server_name
        FROM payments pay
        JOIN users u ON u.id = pay.user_id
        JOIN advertising_packages pkg ON pkg.id = pay.package_id
        JOIN advertising_campaigns cmp ON cmp.id = pay.campaign_id
        ORDER BY CASE WHEN pay.status = 'pending' THEN 0 ELSE 1 END, pay.created_at DESC
      `)
      .all();
    res.json({ payments: rows });
  });

  app.post('/api/admin/payments/:id/verify', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const paymentId = Number(req.params.id);
    const { action, admin_note } = req.body ?? {};
    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ error: 'Geçersiz ödeme doğrulama işlemi.' });
      return;
    }

    const pay = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
      | Record<string, unknown>
      | undefined;
    if (!pay) {
      res.status(404).json({ error: 'Ödeme kaydı bulunamadı.' });
      return;
    }

    const cleanNote = admin_note ? String(admin_note).trim() : null;

    if (action === 'approve') {
      const pkg = db
        .prepare('SELECT duration_days FROM advertising_packages WHERE id = ?')
        .get(Number(pay.package_id)) as { duration_days: number } | undefined;
      const days = pkg?.duration_days ?? 30;

      db.prepare(`
        UPDATE payments
        SET status = 'approved', admin_note = ?, verified_by = ?, verified_at = datetime('now')
        WHERE id = ?
      `).run(cleanNote || 'Havale/EFT onaylandı', req.user!.id, paymentId);

      db.prepare(`
        UPDATE advertising_campaigns
        SET status = 'active', starts_at = datetime('now'), ends_at = datetime('now', ?)
        WHERE id = ?
      `).run(`+${days} days`, Number(pay.campaign_id));

      res.json({ message: 'Ödeme onaylandı ve reklam kampanyası aktifleştirildi.' });
      return;
    }

    db.prepare(`
      UPDATE payments
      SET status = 'rejected', admin_note = ?, verified_by = ?, verified_at = datetime('now')
      WHERE id = ?
    `).run(cleanNote || 'Ödeme doğrulanamadı', req.user!.id, paymentId);

    db.prepare("UPDATE advertising_campaigns SET status = 'rejected' WHERE id = ?").run(
      Number(pay.campaign_id)
    );
    res.json({ message: 'Ödeme kaydı reddedildi.' });
  });

  // Users Management
  app.get('/api/admin/users', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users ORDER BY created_at DESC'
      )
      .all();
    res.json({ users: rows });
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'Kendi yönetici rolünüzü veya durumunuzu değiştiremezsiniz.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as AuthUser | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
      return;
    }

    const role = req.body?.role === 'admin' ? 'admin' : req.body?.role === 'user' ? 'user' : existing.role;
    const status =
      req.body?.status === 'suspended'
        ? 'suspended'
        : req.body?.status === 'active'
          ? 'active'
          : existing.status;

    db.prepare('UPDATE users SET role = ?, status = ? WHERE id = ?').run(role, status, targetId);
    const updated = db
      .prepare(
        'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
      )
      .get(targetId);
    res.json({ user: updated });
  });

  // Announcements & Contact Messages
  app.get('/api/admin/announcements', requireAuth, requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM announcements ORDER BY published_at DESC').all();
    res.json({ announcements: rows });
  });

  app.post('/api/admin/announcements', requireAuth, requireAdmin, (req, res) => {
    const title = String(req.body?.title || '').trim();
    const summary = String(req.body?.summary || '').trim();
    const category = String(req.body?.category || 'Duyuru').trim();
    if (title.length < 3 || summary.length < 10) {
      res.status(400).json({ error: 'Duyuru başlığı ve özeti gereklidir.' });
      return;
    }
    const info = db
      .prepare('INSERT INTO announcements (title, summary, category, is_active) VALUES (?, ?, ?, 1)')
      .run(title, summary, category);
    const created = db.prepare('SELECT * FROM announcements WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ announcement: created });
  });

  app.delete('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
    db.prepare('DELETE FROM announcements WHERE id = ?').run(Number(req.params.id));
    res.json({ deleted: true });
  });

  app.get('/api/admin/contact-messages', requireAuth, requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 50').all();
    res.json({ messages: rows });
  });

  app.get('/api/health', (_req, res) => {
    const adminCount = (
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
    ).c;
    const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
    res.json({
      ok: true,
      backendMode: isSupabaseConfigured() ? 'supabase_ready' : 'local_sqlite',
      supabaseConfigured: isSupabaseConfigured(),
      needsAdminSetup: adminCount === 0 && !envPasscodeSet,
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
    const modeLabel = isSupabaseConfigured()
      ? 'Supabase Hazır Modu'
      : 'Yerel SQLite Geliştirme Modu';
    console.log(`ServerRadar sunucusu http://0.0.0.0:${PORT} adresinde çalışıyor (${modeLabel}).`);
  });
}

startServer().catch((err) => {
  console.error('Sunucu başlatma hatası:', err);
  process.exit(1);
});
