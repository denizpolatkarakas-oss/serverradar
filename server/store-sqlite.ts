import { slugifyTr } from './auth.ts';
import { db } from './db.ts';
import type {
  AuthUserRecord,
  AuthUserWithHash,
  DataStore,
  EntityId,
  ServerSubmissionInput,
} from './store-types.ts';
import { isSupabaseConfigured } from './supabase.ts';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return (raw as T) ?? fallback;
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

export function createSqliteStore(): DataStore {
  return {
    mode: 'local_sqlite',

    async getAdminCount() {
      const row = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as {
        c: number;
      };
      return Number(row.c || 0);
    },

    async findUserById(id: EntityId) {
      const idNum = Number(id);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const row = db
        .prepare(
          'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users WHERE id = ?'
        )
        .get(idNum) as unknown as AuthUserRecord | undefined;
      return row ?? null;
    },

    async findUserByEmailWithHash(email: string) {
      const row = db
        .prepare(
          'SELECT id, email, username, full_name, password_hash, role, discord_tag, status, created_at FROM users WHERE email = ?'
        )
        .get(email) as unknown as AuthUserWithHash | undefined;
      return row ?? null;
    },

    async findUserConflict(email: string, username: string) {
      const row = db
        .prepare('SELECT id FROM users WHERE email = ? OR username = ?')
        .get(email, username);
      return Boolean(row);
    },

    async createUser(input) {
      const info = db
        .prepare(
          "INSERT INTO users (email, username, full_name, password_hash, role, discord_tag, status) VALUES (?, ?, ?, ?, ?, ?, 'active')"
        )
        .run(
          input.email,
          input.username,
          input.full_name,
          input.password_hash,
          input.role,
          input.discord_tag ?? null
        );
      return (await this.findUserById(Number(info.lastInsertRowid)))!;
    },

    async updateUserProfile(userId, input) {
      if (input.password_hash) {
        db.prepare('UPDATE users SET full_name = ?, discord_tag = ?, password_hash = ? WHERE id = ?').run(
          input.full_name,
          input.discord_tag,
          input.password_hash,
          Number(userId)
        );
      } else {
        db.prepare('UPDATE users SET full_name = ?, discord_tag = ? WHERE id = ?').run(
          input.full_name,
          input.discord_tag,
          Number(userId)
        );
      }
      return (await this.findUserById(userId))!;
    },

    async getUserPasswordHash(userId) {
      const row = db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(Number(userId)) as { password_hash: string } | undefined;
      return row?.password_hash ?? null;
    },

    async createPasswordReset(userId, tokenHash, expiresAt) {
      db.prepare(
        'INSERT INTO password_resets (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)'
      ).run(Number(userId), tokenHash, expiresAt);
    },

    async findLatestPasswordReset(userId, tokenHash) {
      const row = db
        .prepare(
          'SELECT id, expires_at, used FROM password_resets WHERE user_id = ? AND token_hash = ? ORDER BY id DESC LIMIT 1'
        )
        .get(Number(userId), tokenHash) as
        | { id: number; expires_at: string; used: number }
        | undefined;
      if (!row) return null;
      return { id: row.id, expires_at: row.expires_at, used: row.used === 1 };
    },

    async completePasswordReset(resetId, userId, passwordHash) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, Number(userId));
      db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(Number(resetId));
    },

    async getHomeData() {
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
        .prepare("SELECT * FROM servers WHERE status = 'upcoming' ORDER BY opening_date ASC LIMIT 6")
        .all()
        .map((r) => formatServerRow(r as Record<string, unknown>));

      const popular = db
        .prepare(
          'SELECT * FROM servers ORDER BY (detail_views + votes * 3) DESC, is_featured DESC LIMIT 6'
        )
        .all()
        .map((r) => formatServerRow(r as Record<string, unknown>));

      const categories = await this.listCategories();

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

      return {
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
          backendMode: 'local_sqlite',
          supabaseConfigured: isSupabaseConfigured(),
        },
      };
    },

    async listCategories() {
      return db
        .prepare(
          `SELECT c.*, COUNT(s.id) as server_count
           FROM categories c
           LEFT JOIN servers s ON s.server_type = c.name
           GROUP BY c.id
           ORDER BY c.sort_order ASC, c.id ASC`
        )
        .all() as Array<Record<string, unknown>>;
    },

    async listServers({ q, type, status, dateFilter, sort, page, limit }) {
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
        where.push(
          "datetime(opening_date) >= datetime('now', '-1 day') AND datetime(opening_date) <= datetime('now', '+7 days')"
        );
      } else if (dateFilter === 'this_month') {
        where.push(
          "datetime(opening_date) >= datetime('now', '-1 day') AND datetime(opening_date) <= datetime('now', '+30 days')"
        );
      } else if (dateFilter === 'opened') {
        where.push("datetime(opening_date) <= datetime('now')");
      } else if (dateFilter === 'upcoming_only') {
        where.push("datetime(opening_date) > datetime('now')");
      }

      let orderBy = 'is_sponsored DESC, is_featured DESC, votes DESC, created_at DESC';
      if (sort === 'newest') orderBy = 'created_at DESC, id DESC';
      else if (sort === 'popular') orderBy = '(detail_views + votes * 3) DESC, is_featured DESC';
      else if (sort === 'opening_soon') orderBy = 'opening_date ASC';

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

      return {
        servers: rows,
        pagination: { page: safePage, limit, total, totalPages },
      };
    },

    async getServerBySlug(slug) {
      const row = db.prepare('SELECT * FROM servers WHERE slug = ?').get(slug) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;

      const server = formatServerRow(row);
      const related = db
        .prepare(
          'SELECT * FROM servers WHERE id != ? AND server_type = ? ORDER BY is_featured DESC, votes DESC LIMIT 3'
        )
        .all(server.id, server.server_type)
        .map((r) => formatServerRow(r as Record<string, unknown>));
      return { server, related };
    },

    async voteServer(serverId) {
      const idNum = Number(serverId);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const existing = db.prepare('SELECT id FROM servers WHERE id = ?').get(idNum);
      if (!existing) return null;
      db.prepare('UPDATE servers SET votes = votes + 1 WHERE id = ?').run(idNum);
      const updated = db.prepare('SELECT votes FROM servers WHERE id = ?').get(idNum) as {
        votes: number;
      };
      return { votes: Number(updated.votes) };
    },

    async listActivePackages() {
      return db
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
    },

    async createContactMessage(input) {
      db.prepare(
        'INSERT INTO contact_messages (name, email, subject, message) VALUES (?, ?, ?, ?)'
      ).run(input.name, input.email, input.subject, input.message);
    },

    async recordPageView({ path, page_type, server_id, visitor_hash }) {
      const srvId = server_id != null ? Number(server_id) : null;
      if (srvId !== null) {
        const exists = db.prepare('SELECT id FROM servers WHERE id = ?').get(srvId);
        if (!exists) return false;
        db.prepare('UPDATE servers SET detail_views = detail_views + 1 WHERE id = ?').run(srvId);
      }
      db.prepare(
        'INSERT INTO page_views (path, page_type, server_id, visitor_hash) VALUES (?, ?, ?, ?)'
      ).run(path, page_type, srvId, visitor_hash);
      return true;
    },

    async recordAdEvent({ campaign_id, event_type, visitor_hash }) {
      const campId = Number(campaign_id);
      if (!Number.isInteger(campId) || campId <= 0) return false;
      const exists = db.prepare('SELECT id FROM advertising_campaigns WHERE id = ?').get(campId);
      if (!exists) return false;
      db.prepare(
        'INSERT INTO advertisement_events (campaign_id, event_type, visitor_hash) VALUES (?, ?, ?)'
      ).run(campId, event_type, visitor_hash);
      return true;
    },

    async listUserSubmissions(userId) {
      return db
        .prepare('SELECT * FROM server_submissions WHERE user_id = ? ORDER BY created_at DESC')
        .all(Number(userId))
        .map((r) => formatSubmissionRow(r as Record<string, unknown>));
    },

    async createUserSubmission(userId, input: ServerSubmissionInput) {
      const catRow = db
        .prepare('SELECT id FROM categories WHERE name = ?')
        .get(input.server_type) as { id: number } | undefined;
      const slug = getUniqueSlug(input.name, 'servers');

      const info = db
        .prepare(`
          INSERT INTO server_submissions (
            user_id, name, slug, category_id, server_type, level_range, rates, opening_date,
            status, short_description, description, cover_image, logo_variant, screenshots,
            website_url, discord_url, social_links, approval_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `)
        .run(
          Number(userId),
          input.name,
          slug,
          catRow?.id ?? null,
          input.server_type,
          input.level_range,
          JSON.stringify(input.rates),
          input.opening_date,
          input.status,
          input.short_description,
          input.description,
          input.cover_image,
          input.logo_variant,
          JSON.stringify(input.screenshots),
          input.website_url,
          input.discord_url,
          JSON.stringify(input.social_links)
        );

      const created = db
        .prepare('SELECT * FROM server_submissions WHERE id = ?')
        .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
      return formatSubmissionRow(created);
    },

    async updateUserSubmission(subId, userId, input) {
      const existing = db
        .prepare('SELECT * FROM server_submissions WHERE id = ? AND user_id = ?')
        .get(Number(subId), Number(userId)) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const name = String(input.name ?? existing.name).trim();
      const serverType = String(input.server_type ?? existing.server_type).trim();
      const levelRange = String(input.level_range ?? existing.level_range).trim();
      const openingDate = String(input.opening_date ?? existing.opening_date).trim();
      const status = String(input.status ?? existing.status);
      const shortDesc = String(input.short_description ?? existing.short_description).trim();
      const desc = String(input.description ?? existing.description).trim();
      const coverImage = String(input.cover_image ?? existing.cover_image);
      const websiteUrl = String(input.website_url ?? existing.website_url);
      const discordUrl = String(input.discord_url ?? existing.discord_url);
      const rates = input.rates ? JSON.stringify(input.rates) : String(existing.rates);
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
        Number(subId),
        Number(userId)
      );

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
          Number(userId)
        );
      }

      const updated = db
        .prepare('SELECT * FROM server_submissions WHERE id = ?')
        .get(Number(subId)) as Record<string, unknown>;
      return formatSubmissionRow(updated);
    },

    async listUserCampaignsAndPayments(userId) {
      const uid = Number(userId);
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
        .all(uid) as Array<Record<string, unknown>>;

      const payments = db
        .prepare(
          `SELECT pay.*, pkg.name as package_name, cmp.server_name
           FROM payments pay
           JOIN advertising_packages pkg ON pkg.id = pay.package_id
           JOIN advertising_campaigns cmp ON cmp.id = pay.campaign_id
           WHERE pay.user_id = ?
           ORDER BY pay.created_at DESC`
        )
        .all(uid) as Array<Record<string, unknown>>;

      return { campaigns, payments };
    },

    async createUserCampaignAndPayment(userId, input) {
      const pkg = db
        .prepare('SELECT * FROM advertising_packages WHERE id = ? AND is_active = 1')
        .get(Number(input.package_id)) as Record<string, unknown> | undefined;
      if (!pkg) return null;

      const campInfo = db
        .prepare(`
          INSERT INTO advertising_campaigns (
            user_id, package_id, server_id, server_name, placement, banner_title,
            banner_subtitle, banner_image, target_url, status, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 0)
        `)
        .run(
          Number(userId),
          Number(input.package_id),
          input.server_id != null ? Number(input.server_id) : null,
          input.server_name,
          String(pkg.placement),
          input.banner_title,
          input.banner_subtitle,
          input.banner_image,
          input.target_url
        );

      const campaignId = Number(campInfo.lastInsertRowid);

      db.prepare(`
        INSERT INTO payments (
          campaign_id, user_id, package_id, amount_tl, currency, payment_method,
          reference_code, sender_name, status
        ) VALUES (?, ?, ?, ?, 'TRY', ?, ?, ?, 'pending')
      `).run(
        campaignId,
        Number(userId),
        Number(input.package_id),
        Number(pkg.price_tl),
        input.payment_method,
        input.reference_code,
        input.sender_name
      );

      return { campaignId };
    },

    async getAdminAnalytics() {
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

      const totalPageViews = (db.prepare('SELECT COUNT(*) as c FROM page_views').get() as { c: number }).c;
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

      return {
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
      };
    },

    async listAdminSubmissions() {
      return db
        .prepare(
          `SELECT s.*, u.username, u.email as user_email
           FROM server_submissions s
           JOIN users u ON u.id = s.user_id
           ORDER BY CASE WHEN s.approval_status = 'pending' THEN 0 ELSE 1 END, s.created_at DESC`
        )
        .all()
        .map((r) => formatSubmissionRow(r as Record<string, unknown>));
    },

    async reviewSubmission(subId, adminId, action, adminNote) {
      const sub = db
        .prepare('SELECT * FROM server_submissions WHERE id = ?')
        .get(Number(subId)) as Record<string, unknown> | undefined;
      if (!sub) return { notFound: true };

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
        `).run(approvedServerId, adminNote, Number(adminId), Number(subId));

        return { approvedServerId };
      }

      db.prepare(`
        UPDATE server_submissions
        SET approval_status = 'rejected', admin_note = ?, reviewed_by = ?,
            reviewed_at = datetime('now'), updated_at = datetime('now')
        WHERE id = ?
      `).run(adminNote || 'Başvuru kriterleri karşılanmadı.', Number(adminId), Number(subId));

      return {};
    },

    async listAdminServers() {
      return db
        .prepare('SELECT * FROM servers ORDER BY is_demo ASC, created_at DESC')
        .all()
        .map((r) => formatServerRow(r as Record<string, unknown>));
    },

    async createAdminServer(adminId, input) {
      const catRow = db
        .prepare('SELECT id FROM categories WHERE name = ?')
        .get(input.server_type) as { id: number } | undefined;
      const slug = getUniqueSlug(input.name, 'servers');

      const info = db
        .prepare(`
          INSERT INTO servers (
            owner_id, category_id, name, slug, short_description, description, server_type,
            level_range, rates, opening_date, status, is_featured, is_sponsored,
            cover_image, logo_variant, screenshots, website_url, discord_url, social_links, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0)
        `)
        .run(
          Number(adminId),
          catRow?.id ?? null,
          input.name,
          slug,
          input.short_description,
          input.description,
          input.server_type,
          input.level_range,
          JSON.stringify(input.rates),
          input.opening_date,
          input.status,
          input.is_featured ? 1 : 0,
          input.is_sponsored ? 1 : 0,
          input.cover_image,
          input.logo_variant,
          JSON.stringify(input.screenshots),
          input.website_url,
          input.discord_url
        );

      const created = db
        .prepare('SELECT * FROM servers WHERE id = ?')
        .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
      return formatServerRow(created);
    },

    async updateAdminServer(id, input) {
      const idNum = Number(id);
      const existing = db.prepare('SELECT * FROM servers WHERE id = ?').get(idNum) as
        | Record<string, unknown>
        | undefined;
      if (!existing) return null;

      const name = String(input.name ?? existing.name).trim();
      const serverType = String(input.server_type ?? existing.server_type).trim();
      const levelRange = String(input.level_range ?? existing.level_range).trim();
      const openingDate = String(input.opening_date ?? existing.opening_date).trim();
      const status = String(input.status ?? existing.status);
      const shortDesc = String(input.short_description ?? existing.short_description).trim();
      const desc = String(input.description ?? existing.description).trim();
      const isFeatured =
        input.is_featured !== undefined ? (input.is_featured ? 1 : 0) : Number(existing.is_featured);
      const isSponsored =
        input.is_sponsored !== undefined ? (input.is_sponsored ? 1 : 0) : Number(existing.is_sponsored);
      const coverImage = String(input.cover_image ?? existing.cover_image);
      const websiteUrl = String(input.website_url ?? existing.website_url);
      const discordUrl = String(input.discord_url ?? existing.discord_url);
      const rates = input.rates ? JSON.stringify(input.rates) : String(existing.rates);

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
        idNum
      );

      const updated = db.prepare('SELECT * FROM servers WHERE id = ?').get(idNum) as Record<
        string,
        unknown
      >;
      return formatServerRow(updated);
    },

    async deleteServer(id) {
      db.prepare('DELETE FROM servers WHERE id = ?').run(Number(id));
    },

    async clearDemoData() {
      db.prepare('DELETE FROM servers WHERE is_demo = 1').run();
      db.prepare('DELETE FROM advertising_campaigns WHERE is_demo = 1').run();
    },

    async createCategory({ name, description, sort_order }) {
      const slug = getUniqueSlug(name, 'categories');
      const info = db
        .prepare('INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)')
        .run(name, slug, description, sort_order);
      return db
        .prepare('SELECT * FROM categories WHERE id = ?')
        .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    },

    async updateCategory(id, { name, description, sort_order }) {
      const idNum = Number(id);
      db.prepare('UPDATE categories SET name = ?, description = ?, sort_order = ? WHERE id = ?').run(
        name,
        description,
        sort_order,
        idNum
      );
      const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(idNum) as
        | Record<string, unknown>
        | undefined;
      return row ?? null;
    },

    async deleteCategory(id) {
      db.prepare('DELETE FROM categories WHERE id = ?').run(Number(id));
    },

    async listAdminPackages() {
      return db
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
    },

    async updatePackage(id, input) {
      const idNum = Number(id);
      const existing = db
        .prepare('SELECT * FROM advertising_packages WHERE id = ?')
        .get(idNum) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const name = String(input.name ?? existing.name).trim();
      const priceTl = Number(input.price_tl ?? existing.price_tl);
      const durationDays = Math.max(1, Number(input.duration_days ?? existing.duration_days));
      const description = String(input.description ?? existing.description).trim();
      const isActive =
        input.is_active !== undefined ? (input.is_active ? 1 : 0) : Number(existing.is_active);
      const features = Array.isArray(input.features)
        ? JSON.stringify(input.features)
        : String(existing.features);

      db.prepare(`
        UPDATE advertising_packages
        SET name = ?, price_tl = ?, duration_days = ?, description = ?, features = ?, is_active = ?
        WHERE id = ?
      `).run(name, priceTl, durationDays, description, features, isActive, idNum);

      const updated = db
        .prepare('SELECT * FROM advertising_packages WHERE id = ?')
        .get(idNum) as Record<string, unknown>;
      return {
        ...updated,
        price_tl: Number(updated.price_tl),
        duration_days: Number(updated.duration_days),
        features: parseJsonSafe<string[]>(updated.features, []),
        is_active: Boolean(updated.is_active),
      };
    },

    async listAdminCampaigns() {
      return db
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
    },

    async createAdminCampaign(adminId, input) {
      const pkg = db
        .prepare('SELECT * FROM advertising_packages WHERE id = ?')
        .get(Number(input.package_id)) as Record<string, unknown> | undefined;
      if (!pkg) return null;

      const durationDays = Number(pkg.duration_days || 30);
      const info = db
        .prepare(`
          INSERT INTO advertising_campaigns (
            user_id, package_id, server_id, server_name, placement, banner_title,
            banner_subtitle, banner_image, target_url, status, starts_at, ends_at, is_demo
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now', ?), 0)
        `)
        .run(
          Number(adminId),
          Number(input.package_id),
          input.server_name,
          String(pkg.placement),
          input.banner_title,
          input.banner_subtitle,
          input.banner_image,
          input.target_url,
          input.status,
          `+${durationDays} days`
        );

      return { id: Number(info.lastInsertRowid) };
    },

    async updateAdminCampaign(id, input) {
      const idNum = Number(id);
      const existing = db
        .prepare('SELECT * FROM advertising_campaigns WHERE id = ?')
        .get(idNum) as Record<string, unknown> | undefined;
      if (!existing) return false;

      db.prepare(`
        UPDATE advertising_campaigns
        SET status = ?, banner_title = ?, banner_subtitle = ?, banner_image = ?, target_url = ?
        WHERE id = ?
      `).run(
        String(input.status ?? existing.status),
        String(input.banner_title ?? existing.banner_title).trim(),
        String(input.banner_subtitle ?? existing.banner_subtitle).trim(),
        String(input.banner_image ?? existing.banner_image),
        String(input.target_url ?? existing.target_url),
        idNum
      );
      return true;
    },

    async listAdminPayments() {
      return db
        .prepare(`
          SELECT pay.*, u.username, u.email as user_email, pkg.name as package_name, cmp.server_name
          FROM payments pay
          JOIN users u ON u.id = pay.user_id
          JOIN advertising_packages pkg ON pkg.id = pay.package_id
          JOIN advertising_campaigns cmp ON cmp.id = pay.campaign_id
          ORDER BY CASE WHEN pay.status = 'pending' THEN 0 ELSE 1 END, pay.created_at DESC
        `)
        .all() as Array<Record<string, unknown>>;
    },

    async verifyPayment(paymentId, adminId, action, adminNote) {
      const idNum = Number(paymentId);
      const pay = db.prepare('SELECT * FROM payments WHERE id = ?').get(idNum) as
        | Record<string, unknown>
        | undefined;
      if (!pay) return { ok: false };

      if (action === 'approve') {
        const pkg = db
          .prepare('SELECT duration_days FROM advertising_packages WHERE id = ?')
          .get(Number(pay.package_id)) as { duration_days: number } | undefined;
        const days = pkg?.duration_days ?? 30;

        db.prepare(`
          UPDATE payments
          SET status = 'approved', admin_note = ?, verified_by = ?, verified_at = datetime('now')
          WHERE id = ?
        `).run(adminNote || 'Havale/EFT onaylandı', Number(adminId), idNum);

        db.prepare(`
          UPDATE advertising_campaigns
          SET status = 'active', starts_at = datetime('now'), ends_at = datetime('now', ?)
          WHERE id = ?
        `).run(`+${days} days`, Number(pay.campaign_id));

        return { ok: true };
      }

      db.prepare(`
        UPDATE payments
        SET status = 'rejected', admin_note = ?, verified_by = ?, verified_at = datetime('now')
        WHERE id = ?
      `).run(adminNote || 'Ödeme doğrulanamadı', Number(adminId), idNum);

      db.prepare("UPDATE advertising_campaigns SET status = 'rejected' WHERE id = ?").run(
        Number(pay.campaign_id)
      );
      return { ok: true };
    },

    async listUsers() {
      return db
        .prepare(
          'SELECT id, email, username, full_name, role, discord_tag, status, created_at FROM users ORDER BY created_at DESC'
        )
        .all() as unknown as AuthUserRecord[];
    },

    async updateAdminUser(targetId, input) {
      const idNum = Number(targetId);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const existing = await this.findUserById(idNum);
      if (!existing) return null;
      const role = input.role ?? existing.role;
      const status = input.status ?? existing.status;
      db.prepare('UPDATE users SET role = ?, status = ? WHERE id = ?').run(role, status, idNum);
      return await this.findUserById(idNum);
    },

    async listAnnouncements() {
      return db
        .prepare('SELECT * FROM announcements ORDER BY published_at DESC')
        .all()
        .map((a) => ({
          ...a,
          is_active: Boolean((a as Record<string, unknown>).is_active),
        }));
    },

    async createAnnouncement({ title, summary, category }) {
      const info = db
        .prepare('INSERT INTO announcements (title, summary, category, is_active) VALUES (?, ?, ?, 1)')
        .run(title, summary, category);
      return db
        .prepare('SELECT * FROM announcements WHERE id = ?')
        .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    },

    async deleteAnnouncement(id) {
      db.prepare('DELETE FROM announcements WHERE id = ?').run(Number(id));
    },

    async listContactMessages() {
      return db
        .prepare('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 50')
        .all() as Array<Record<string, unknown>>;
    },
  };
}
