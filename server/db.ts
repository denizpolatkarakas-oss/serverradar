import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'serverradar.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      discord_tag TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS servers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      short_description TEXT NOT NULL,
      description TEXT NOT NULL,
      server_type TEXT NOT NULL,
      level_range TEXT NOT NULL DEFAULT '1-105',
      rates TEXT NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}',
      opening_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_sponsored INTEGER NOT NULL DEFAULT 0,
      package_tier TEXT NOT NULL DEFAULT 'none' CHECK (package_tier IN ('none', 'featured', 'premium')),
      package_starts_at TEXT,
      package_ends_at TEXT,
      package_campaign_id INTEGER,
      cover_image TEXT NOT NULL,
      logo_variant TEXT NOT NULL DEFAULT 'dragon',
      screenshots TEXT NOT NULL DEFAULT '[]',
      website_url TEXT NOT NULL,
      discord_url TEXT NOT NULL,
      social_links TEXT NOT NULL DEFAULT '{}',
      votes INTEGER NOT NULL DEFAULT 0,
      detail_views INTEGER NOT NULL DEFAULT 0,
      auto_boost_stage INTEGER NOT NULL DEFAULT 0,
      auto_votes INTEGER NOT NULL DEFAULT 0,
      auto_views INTEGER NOT NULL DEFAULT 0,
      listing_status TEXT NOT NULL DEFAULT 'active' CHECK (listing_status IN ('active', 'expired')),
      published_at TEXT,
      listing_starts_at TEXT,
      listing_ends_at TEXT,
      expired_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS server_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      approved_server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      server_type TEXT NOT NULL,
      level_range TEXT NOT NULL DEFAULT '1-105',
      rates TEXT NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}',
      opening_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
      short_description TEXT NOT NULL,
      description TEXT NOT NULL,
      cover_image TEXT NOT NULL,
      logo_variant TEXT NOT NULL DEFAULT 'dragon',
      screenshots TEXT NOT NULL DEFAULT '[]',
      website_url TEXT NOT NULL,
      discord_url TEXT NOT NULL,
      social_links TEXT NOT NULL DEFAULT '{}',
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
      admin_note TEXT,
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS advertising_packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      price_tl REAL NOT NULL,
      duration_days INTEGER NOT NULL DEFAULT 7,
      placement TEXT NOT NULL CHECK (placement IN ('listing_highlight', 'featured_grid', 'premium_spotlight', 'homepage_banner')),
      description TEXT NOT NULL,
      features TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS ad_media_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      storage_key TEXT NOT NULL UNIQUE,
      storage_provider TEXT NOT NULL DEFAULT 'local_fs' CHECK (storage_provider IN ('supabase_storage', 'local_fs', 'r2')),
      mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
      byte_size INTEGER NOT NULL,
      original_filename TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS advertising_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      package_id INTEGER NOT NULL REFERENCES advertising_packages(id),
      server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      server_name TEXT NOT NULL,
      placement TEXT NOT NULL,
      banner_title TEXT NOT NULL,
      banner_subtitle TEXT NOT NULL DEFAULT '',
      banner_image TEXT NOT NULL,
      target_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'paused', 'rejected', 'expired')),
      starts_at TEXT,
      ends_at TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
      image_approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (image_approval_status IN ('pending', 'approved', 'rejected')),
      image_rejection_reason TEXT,
      device_target TEXT NOT NULL DEFAULT 'all' CHECK (device_target IN ('all', 'desktop', 'mobile')),
      placement_slot TEXT,
      rejection_reason TEXT,
      package_name_snapshot TEXT,
      price_tl_snapshot REAL,
      duration_days_snapshot INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      package_id INTEGER NOT NULL REFERENCES advertising_packages(id),
      amount_tl REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'TRY',
      payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
      reference_code TEXT NOT NULL DEFAULT '',
      sender_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
      admin_note TEXT,
      rejection_reason TEXT,
      verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bank_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      bank_name TEXT NOT NULL DEFAULT '',
      account_holder TEXT NOT NULL DEFAULT '',
      iban TEXT NOT NULL DEFAULT '',
      payment_description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ad_placements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slot_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      device_type TEXT NOT NULL CHECK (device_type IN ('desktop', 'mobile')),
      is_active INTEGER NOT NULL DEFAULT 0,
      campaign_id INTEGER REFERENCES advertising_campaigns(id) ON DELETE SET NULL,
      title TEXT NOT NULL DEFAULT '',
      subtitle TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      target_url TEXT NOT NULL DEFAULT '',
      starts_at TEXT,
      ends_at TEXT,
      popup_cooldown_hours INTEGER NOT NULL DEFAULT 12,
      status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive', 'expired')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS page_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL,
      page_type TEXT NOT NULL,
      server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      visitor_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS advertisement_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
      visitor_hash TEXT NOT NULL,
      device_type TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('desktop', 'mobile')),
      placement_slot TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Platform',
      published_at TEXT NOT NULL DEFAULT (datetime('now')),
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_servers_status ON servers(status);
    CREATE INDEX IF NOT EXISTS idx_servers_type ON servers(server_type);
    CREATE INDEX IF NOT EXISTS idx_page_views_created ON page_views(created_at);
    CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON advertisement_events(campaign_id, event_type);
    CREATE INDEX IF NOT EXISTS idx_ad_media_user ON ad_media_assets(user_id);

    CREATE TABLE IF NOT EXISTS discovery_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL UNIQUE,
      source_type TEXT NOT NULL DEFAULT 'listing_site',
      is_active INTEGER NOT NULL DEFAULT 1,
      requires_approval INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'approved',
      reliability_score INTEGER NOT NULL DEFAULT 75,
      crawl_interval_hours INTEGER NOT NULL DEFAULT 24,
      discovered_from_url TEXT,
      last_scanned_at TEXT,
      last_success_at TEXT,
      last_error TEXT,
      error_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS discovery_candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      normalized_name TEXT NOT NULL,
      canonical_domain TEXT,
      server_name TEXT NOT NULL,
      website_url TEXT,
      promotion_url TEXT,
      discord_url TEXT,
      discord_invite_code TEXT,
      opening_date TEXT,
      opening_time TEXT,
      opening_date_confirmed INTEGER NOT NULL DEFAULT 0,
      server_type TEXT,
      server_tags TEXT NOT NULL DEFAULT '[]',
      max_level TEXT,
      features TEXT NOT NULL DEFAULT '[]',
      description TEXT,
      logo_url TEXT,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      confidence_tier TEXT NOT NULL DEFAULT 'low',
      status TEXT NOT NULL DEFAULT 'new',
      verification_status TEXT NOT NULL DEFAULT 'unverified',
      is_real_server INTEGER NOT NULL DEFAULT 1,
      candidate_kind TEXT NOT NULL DEFAULT 'real_server',
      non_server_reason TEXT,
      opening_status TEXT NOT NULL DEFAULT 'unknown',
      evidence_flags TEXT NOT NULL DEFAULT '[]',
      missing_fields TEXT NOT NULL DEFAULT '[]',
      conflicts TEXT NOT NULL DEFAULT '[]',
      duplicate_warnings TEXT NOT NULL DEFAULT '[]',
      source_count INTEGER NOT NULL DEFAULT 1,
      independent_source_count INTEGER NOT NULL DEFAULT 1,
      first_discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_server_id INTEGER REFERENCES servers(id) ON DELETE SET NULL,
      rejection_reason TEXT,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      last_rejected_at TEXT,
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS discovery_candidate_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL REFERENCES discovery_candidates(id) ON DELETE CASCADE,
      source_id INTEGER REFERENCES discovery_sources(id) ON DELETE SET NULL,
      source_name TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL,
      extracted_data TEXT NOT NULL DEFAULT '{}',
      discovered_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_checked_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (candidate_id, source_url)
    );

    CREATE TABLE IF NOT EXISTS discovery_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_type TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'queued',
      trigger_source TEXT,
      target_source_id INTEGER REFERENCES discovery_sources(id) ON DELETE SET NULL,
      cursor_state TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      sources_checked INTEGER NOT NULL DEFAULT 0,
      pages_checked INTEGER NOT NULL DEFAULT 0,
      candidates_found INTEGER NOT NULL DEFAULT 0,
      candidates_updated INTEGER NOT NULL DEFAULT 0,
      duplicates_skipped INTEGER NOT NULL DEFAULT 0,
      new_sources_discovered INTEGER NOT NULL DEFAULT 0,
      errors_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT,
      notification_read INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS discovery_scan_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scan_id INTEGER NOT NULL REFERENCES discovery_scans(id) ON DELETE CASCADE,
      source_id INTEGER REFERENCES discovery_sources(id) ON DELETE SET NULL,
      level TEXT NOT NULL DEFAULT 'info',
      url TEXT,
      message TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS discovery_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      cron_enabled INTEGER NOT NULL DEFAULT 1,
      cron_schedule TEXT NOT NULL DEFAULT '0 3 * * *',
      max_sources_per_scan INTEGER NOT NULL DEFAULT 6,
      max_pages_per_source INTEGER NOT NULL DEFAULT 8,
      max_pages_per_chunk INTEGER NOT NULL DEFAULT 6,
      request_timeout_ms INTEGER NOT NULL DEFAULT 6000,
      per_domain_delay_ms INTEGER NOT NULL DEFAULT 450,
      discover_new_sources INTEGER NOT NULL DEFAULT 1,
      search_patterns TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_disc_cand_status ON discovery_candidates(status, confidence_score DESC);
    CREATE INDEX IF NOT EXISTS idx_disc_cand_norm ON discovery_candidates(normalized_name);
    CREATE INDEX IF NOT EXISTS idx_disc_cand_domain ON discovery_candidates(canonical_domain);

    CREATE TABLE IF NOT EXISTS support_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      public_uuid TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      guest_token_hash TEXT,
      visitor_name TEXT NOT NULL DEFAULT 'Ziyaretçi',
      visitor_email TEXT,
      visitor_hash TEXT NOT NULL DEFAULT '',
      mode TEXT NOT NULL DEFAULT 'ai' CHECK (mode IN ('ai', 'waiting_admin', 'human', 'closed')),
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
      assigned_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      handoff_reason TEXT,
      ai_summary TEXT,
      unread_for_admin INTEGER NOT NULL DEFAULT 0 CHECK (unread_for_admin >= 0),
      unread_for_user INTEGER NOT NULL DEFAULT 0 CHECK (unread_for_user >= 0),
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT,
      closed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'ai', 'admin', 'system')),
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_label TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_support_conv_status_mode_last
      ON support_conversations(status, mode, last_message_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_conv_user_open
      ON support_conversations(user_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_conv_guest_open
      ON support_conversations(guest_token_hash, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_support_msg_conv_id
      ON support_messages(conversation_id, id ASC);
  `);

  migrateSqliteDiscoveryV2Columns();
  migrateSqliteAdsV2Schema();
  migrateSqliteAdOrdersSchema();
  migrateSqliteServerPackagesV3();
  migrateSqliteAdSpacesV4();
  migrateSqliteAdProductsV5();
  seedInitialData();
  migrateSqliteServerInitialMetrics();
  migrateSqliteServerAutoMetricsV2();
  migrateSqliteServerListingExpiry();
  migrateSqliteAdMediaGifSupport();
}

function migrateSqliteDiscoveryV2Columns(): void {
  const cols = db.prepare('PRAGMA table_info(discovery_candidates)').all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['confidence_tier', "TEXT NOT NULL DEFAULT 'low'"],
    ['is_real_server', 'INTEGER NOT NULL DEFAULT 1'],
    ['candidate_kind', "TEXT NOT NULL DEFAULT 'real_server'"],
    ['non_server_reason', 'TEXT'],
    ['opening_status', "TEXT NOT NULL DEFAULT 'unknown'"],
    ['evidence_flags', "TEXT NOT NULL DEFAULT '[]'"],
    ['independent_source_count', 'INTEGER NOT NULL DEFAULT 1'],
  ];
  for (const [colName, colDef] of additions) {
    if (!existing.has(colName)) {
      db.exec(`ALTER TABLE discovery_candidates ADD COLUMN ${colName} ${colDef};`);
    }
  }
}

function migrateSqliteAdsV2Schema(): void {
  // 1. advertising_campaigns V2 columns
  const campCols = db.prepare('PRAGMA table_info(advertising_campaigns)').all() as Array<{ name: string }>;
  const campSet = new Set(campCols.map((c) => c.name));
  const campAdditions: Array<[string, string]> = [
    ['image_asset_id', 'INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL'],
    ['image_approval_status', "TEXT NOT NULL DEFAULT 'approved'"],
    ['image_rejection_reason', 'TEXT'],
    ['device_target', "TEXT NOT NULL DEFAULT 'all'"],
    ['placement_slot', 'TEXT'],
    ['rejection_reason', 'TEXT'],
    ['updated_at', 'TEXT'],
  ];
  for (const [colName, colDef] of campAdditions) {
    if (!campSet.has(colName)) {
      db.exec(`ALTER TABLE advertising_campaigns ADD COLUMN ${colName} ${colDef};`);
    }
  }

  // 2. advertisement_events V2 columns
  const evCols = db.prepare('PRAGMA table_info(advertisement_events)').all() as Array<{ name: string }>;
  const evSet = new Set(evCols.map((c) => c.name));
  if (!evSet.has('device_type')) {
    db.exec("ALTER TABLE advertisement_events ADD COLUMN device_type TEXT NOT NULL DEFAULT 'desktop';");
  }
  if (!evSet.has('placement_slot')) {
    db.exec('ALTER TABLE advertisement_events ADD COLUMN placement_slot TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_ad_events_camp_created ON advertisement_events(campaign_id, created_at);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_ad_events_device ON advertisement_events(campaign_id, event_type, device_type);');

  // 3. payments V2 migration (preserve rows while upgrading status CHECK to include 'cancelled' & adding rejection_reason)
  const paySchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'payments'")
    .get() as { sql?: string } | undefined;
  if (paySchemaRow?.sql && !paySchemaRow.sql.includes("'cancelled'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec(`
        BEGIN;
        CREATE TABLE payments_v2_mig (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          campaign_id INTEGER NOT NULL REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          package_id INTEGER NOT NULL REFERENCES advertising_packages(id),
          amount_tl REAL NOT NULL,
          currency TEXT NOT NULL DEFAULT 'TRY',
          payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
          reference_code TEXT NOT NULL DEFAULT '',
          sender_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
          admin_note TEXT,
          rejection_reason TEXT,
          verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          verified_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO payments_v2_mig (
          id, campaign_id, user_id, package_id, amount_tl, currency, payment_method,
          reference_code, sender_name, status, admin_note, rejection_reason, verified_by, verified_at, created_at
        )
        SELECT id, campaign_id, user_id, package_id, amount_tl, currency, payment_method,
               COALESCE(reference_code, ''), sender_name, status, admin_note, NULL, verified_by, verified_at, created_at
        FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_v2_mig RENAME TO payments;
        COMMIT;
      `);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    const payCols = db.prepare('PRAGMA table_info(payments)').all() as Array<{ name: string }>;
    const paySet = new Set(payCols.map((c) => c.name));
    if (!paySet.has('rejection_reason')) {
      db.exec('ALTER TABLE payments ADD COLUMN rejection_reason TEXT;');
    }
  }
}

export function migrateSqliteServerPackagesV3(targetDb: DatabaseSync = db): void {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const srvCols = targetDb.prepare('PRAGMA table_info(servers)').all() as Array<{ name: string }>;
  const srvSet = new Set(srvCols.map((c) => c.name));
  const srvAdditions: Array<[string, string]> = [
    ['package_tier', "TEXT NOT NULL DEFAULT 'none'"],
    ['package_starts_at', 'TEXT'],
    ['package_ends_at', 'TEXT'],
    ['package_campaign_id', 'INTEGER'],
  ];
  for (const [colName, colDef] of srvAdditions) {
    if (!srvSet.has(colName)) {
      targetDb.exec(`ALTER TABLE servers ADD COLUMN ${colName} ${colDef};`);
    }
  }
  targetDb.exec('CREATE INDEX IF NOT EXISTS idx_servers_package_tier ON servers(package_tier, package_ends_at);');

  const campCols = targetDb
    .prepare('PRAGMA table_info(advertising_campaigns)')
    .all() as Array<{ name: string }>;
  const campSet = new Set(campCols.map((c) => c.name));
  const campAdditions: Array<[string, string]> = [
    ['package_name_snapshot', 'TEXT'],
    ['price_tl_snapshot', 'REAL'],
    ['duration_days_snapshot', 'INTEGER'],
  ];
  for (const [colName, colDef] of campAdditions) {
    if (!campSet.has(colName)) {
      targetDb.exec(`ALTER TABLE advertising_campaigns ADD COLUMN ${colName} ${colDef};`);
    }
  }

  const pkgCols = targetDb
    .prepare('PRAGMA table_info(advertising_packages)')
    .all() as Array<{ name: string }>;
  const pkgSet = new Set(pkgCols.map((c) => c.name));
  if (!pkgSet.has('sort_order')) {
    targetDb.exec('ALTER TABLE advertising_packages ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;');
  }

  const alreadyApplied = targetDb
    .prepare("SELECT key FROM schema_migrations WHERE key = 'server_packages_v3_4_to_2'")
    .get() as { key: string } | undefined;
  if (alreadyApplied) return;

  targetDb.exec('BEGIN;');
  try {
    // 1. Retire legacy packages (Standart & Ana Sayfa) from active sales while preserving rows for FK history
    targetDb.exec(`
      UPDATE advertising_packages
      SET is_active = 0
      WHERE slug IN ('standart', 'ana-sayfa', 'ana-sayfa-sponsorlugu')
         OR placement IN ('listing_highlight', 'homepage_banner');
    `);

    // 2. Ensure the 2 active packages exist with proper sort order
    const featuredPkg = targetDb
      .prepare("SELECT id FROM advertising_packages WHERE slug = 'one-cikan' OR placement = 'featured_grid' LIMIT 1")
      .get() as { id: number } | undefined;
    if (!featuredPkg) {
      targetDb
        .prepare(`
          INSERT INTO advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order)
          VALUES (?, 'one-cikan', 500, 7, 'featured_grid', ?, ?, 1, 1)
        `)
        .run(
          'Öne Çıkan',
          'Ana sayfa Öne Çıkan Sunucular vitrininde görünürlük, rehberde öncelikli sıralama ve belirgin kart tasarımı.',
          JSON.stringify([
            'Ana sayfa Öne Çıkan Sunucular bölümünde yayın',
            'Normal sunucuların üzerinde öncelikli sıralama',
            'Özel Öne Çıkan rozeti ve vurgulu kart çerçevesi',
          ])
        );
    } else {
      targetDb
        .prepare('UPDATE advertising_packages SET sort_order = 1 WHERE id = ?')
        .run(featuredPkg.id);
    }

    const premiumPkg = targetDb
      .prepare("SELECT id FROM advertising_packages WHERE slug = 'premium' OR placement = 'premium_spotlight' LIMIT 1")
      .get() as { id: number } | undefined;
    if (!premiumPkg) {
      targetDb
        .prepare(`
          INSERT INTO advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order)
          VALUES (?, 'premium', 1000, 7, 'premium_spotlight', ?, ?, 1, 2)
        `)
        .run(
          'Premium',
          'Ana sayfanın en üstündeki Premium Sunucular alanında en yüksek prestijli görünüm ve maksimum erişim.',
          JSON.stringify([
            'Ana sayfanın en üstünde Premium Sunucular vitrini',
            'Tüm sunucuların ve Öne Çıkanların üzerinde zirve sıralama',
            'Altın çerçeveli prestijli Premium kart tasarımı ve rozet',
          ])
        );
    } else {
      targetDb
        .prepare('UPDATE advertising_packages SET sort_order = 2 WHERE id = ?')
        .run(premiumPkg.id);
    }

    // 3. Backfill historical campaign snapshots without altering payments.amount_tl
    const camps = targetDb
      .prepare(`
        SELECT c.id, c.package_id, c.starts_at, c.ends_at,
               c.package_name_snapshot, c.price_tl_snapshot, c.duration_days_snapshot,
               p.name as pkg_name, p.price_tl as pkg_price_tl, p.duration_days as pkg_duration_days,
               (SELECT pay.amount_tl FROM payments pay WHERE pay.campaign_id = c.id ORDER BY pay.id DESC LIMIT 1) as paid_amount_tl
        FROM advertising_campaigns c
        LEFT JOIN advertising_packages p ON p.id = c.package_id
      `)
      .all() as Array<Record<string, unknown>>;

    const updateSnap = targetDb.prepare(`
      UPDATE advertising_campaigns
      SET package_name_snapshot = ?, price_tl_snapshot = ?, duration_days_snapshot = ?
      WHERE id = ?
    `);

    for (const c of camps) {
      const snapName: string | null =
        c.package_name_snapshot != null
          ? String(c.package_name_snapshot)
          : c.pkg_name != null
            ? String(c.pkg_name)
            : null;
      const snapPrice =
        c.price_tl_snapshot != null
          ? Number(c.price_tl_snapshot)
          : c.paid_amount_tl != null
            ? Number(c.paid_amount_tl)
            : c.pkg_price_tl != null
              ? Number(c.pkg_price_tl)
              : null;
      let snapDuration =
        c.duration_days_snapshot != null
          ? Number(c.duration_days_snapshot)
          : c.pkg_duration_days != null
            ? Number(c.pkg_duration_days)
            : 7;
      if (c.duration_days_snapshot == null && c.starts_at && c.ends_at) {
        const startMs = Date.parse(String(c.starts_at));
        const endMs = Date.parse(String(c.ends_at));
        if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
          const diffDays = Math.round((endMs - startMs) / 86400000);
          if (diffDays >= 1) snapDuration = diffDays;
        }
      }
      updateSnap.run(snapName, snapPrice, snapDuration, Number(c.id));
    }

    // 4. Migrate active campaigns & legacy server flags to package_tier preserving existing deadlines
    const activeCamps = targetDb
      .prepare(`
        SELECT id, server_id, placement, starts_at, ends_at
        FROM advertising_campaigns
        WHERE status = 'active'
          AND server_id IS NOT NULL
          AND (ends_at IS NULL OR datetime(ends_at) > datetime('now'))
        ORDER BY
          CASE placement
            WHEN 'premium_spotlight' THEN 3
            WHEN 'homepage_banner' THEN 2
            WHEN 'featured_grid' THEN 1
            ELSE 0
          END DESC,
          id DESC
      `)
      .all() as Array<{
      id: number;
      server_id: number;
      placement: string;
      starts_at: string | null;
      ends_at: string | null;
    }>;

    const migratedServerIds = new Set<number>();
    const updateSrvFromCamp = targetDb.prepare(`
      UPDATE servers
      SET package_tier = ?,
          is_featured = ?,
          is_sponsored = ?,
          package_starts_at = ?,
          package_ends_at = ?,
          package_campaign_id = ?
      WHERE id = ?
    `);

    for (const c of activeCamps) {
      const sid = Number(c.server_id);
      if (!sid || migratedServerIds.has(sid)) continue;
      if (c.placement === 'premium_spotlight' || c.placement === 'homepage_banner') {
        // Legacy Premium and active Ana Sayfa Sponsorluğu rights both map to top-tier Premium, preserving starts_at/ends_at
        updateSrvFromCamp.run('premium', 1, 1, c.starts_at, c.ends_at, Number(c.id), sid);
        migratedServerIds.add(sid);
      } else if (c.placement === 'featured_grid') {
        updateSrvFromCamp.run('featured', 1, 0, c.starts_at, c.ends_at, Number(c.id), sid);
        migratedServerIds.add(sid);
      }
    }

    const allServers = targetDb
      .prepare('SELECT id, is_featured, is_sponsored, is_demo, package_starts_at, package_ends_at FROM servers')
      .all() as Array<{
      id: number;
      is_featured: number;
      is_sponsored: number;
      is_demo: number;
      package_starts_at: string | null;
      package_ends_at: string | null;
    }>;

    const updateSrvFallback = targetDb.prepare(`
      UPDATE servers
      SET package_tier = ?,
          is_featured = ?,
          is_sponsored = ?,
          package_starts_at = ?,
          package_ends_at = ?
      WHERE id = ?
    `);

    for (const srv of allServers) {
      const sid = Number(srv.id);
      if (migratedServerIds.has(sid)) continue;
      const nowIso = new Date().toISOString();
      const plus7Iso = new Date(Date.now() + 7 * 86400000).toISOString();
      if (Number(srv.is_sponsored) === 1) {
        updateSrvFallback.run(
          'premium',
          1,
          1,
          srv.package_starts_at ?? (srv.is_demo ? nowIso : null),
          srv.package_ends_at ?? (srv.is_demo ? plus7Iso : null),
          sid
        );
      } else if (Number(srv.is_featured) === 1) {
        updateSrvFallback.run(
          'featured',
          1,
          0,
          srv.package_starts_at ?? (srv.is_demo ? nowIso : null),
          srv.package_ends_at ?? (srv.is_demo ? plus7Iso : null),
          sid
        );
      } else {
        updateSrvFallback.run('none', 0, 0, null, null, sid);
      }
    }

    targetDb
      .prepare("INSERT INTO schema_migrations (key) VALUES ('server_packages_v3_4_to_2')")
      .run();
    targetDb.exec('COMMIT;');
  } catch (err) {
    targetDb.exec('ROLLBACK;');
    throw err;
  }
}

function migrateSqliteAdOrdersSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ad_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price_tl REAL NOT NULL DEFAULT 0 CHECK (price_tl >= 0),
      duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days = 7),
      area_keys TEXT NOT NULL DEFAULT '[]',
      slot_keys TEXT NOT NULL DEFAULT '[]',
      dimensions_text TEXT NOT NULL DEFAULT '',
      supported_ratios TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_for_sale INTEGER NOT NULL DEFAULT 1,
      max_concurrent_ads INTEGER NOT NULL DEFAULT 3,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ad_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES ad_products(id) ON DELETE RESTRICT,
      product_key TEXT NOT NULL CHECK (product_key IN ('wide_package', 'popup_ad', 'slider_ad')),
      product_name_snapshot TEXT NOT NULL,
      allocated_slots TEXT NOT NULL DEFAULT '[]',
      server_name TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      contact_info TEXT NOT NULL,
      ad_title TEXT NOT NULL,
      ad_description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
      target_url TEXT NOT NULL,
      price_tl REAL NOT NULL CHECK (price_tl >= 0),
      duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days = 7),
      payment_method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_method IN ('bank_transfer', 'eft')),
      sender_name TEXT NOT NULL DEFAULT '',
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'rejected', 'cancelled')),
      order_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (order_status IN ('pending_payment', 'awaiting_approval', 'active', 'paused', 'rejected', 'cancelled', 'expired')),
      reservation_expires_at TEXT,
      starts_at TEXT,
      ends_at TEXT,
      admin_note TEXT,
      rejection_reason TEXT,
      payment_verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      payment_verified_at TEXT,
      approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ad_orders_user ON ad_orders(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON ad_orders(order_status, payment_status, created_at DESC);

    CREATE TABLE IF NOT EXISTS ad_slot_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES ad_orders(id) ON DELETE CASCADE,
      slot_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'active', 'released', 'expired')),
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_slot_reservations_unique_busy
      ON ad_slot_reservations(slot_key)
      WHERE status IN ('reserved', 'active');

    CREATE INDEX IF NOT EXISTS idx_ad_slot_reservations_order
      ON ad_slot_reservations(order_id);
  `);

  const placeCols = db.prepare('PRAGMA table_info(ad_placements)').all() as Array<{ name: string }>;
  const placeSet = new Set(placeCols.map((c) => c.name));
  if (!placeSet.has('order_id')) {
    db.exec('ALTER TABLE ad_placements ADD COLUMN order_id INTEGER REFERENCES ad_orders(id) ON DELETE SET NULL;');
  }
}

function migrateSqliteAdSpacesV4(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // 1. Ensure ad_placements has V4 area management columns
  const placeCols = db.prepare('PRAGMA table_info(ad_placements)').all() as Array<{ name: string }>;
  const placeSet = new Set(placeCols.map((c) => c.name));
  const placeAdditions: Array<[string, string]> = [
    ['area_key', 'TEXT'],
    ['area_is_active', 'INTEGER NOT NULL DEFAULT 1'],
    ['is_for_sale', 'INTEGER NOT NULL DEFAULT 1'],
    ['daily_price_tl', 'REAL NOT NULL DEFAULT 250'],
    ['weekly_price_tl', 'REAL NOT NULL DEFAULT 1200'],
    ['monthly_price_tl', 'REAL NOT NULL DEFAULT 4000'],
    ['max_concurrent_ads', 'INTEGER NOT NULL DEFAULT 3'],
    ['description', "TEXT NOT NULL DEFAULT ''"],
    ['dimensions_text', "TEXT NOT NULL DEFAULT ''"],
    ['supported_ratios', "TEXT NOT NULL DEFAULT ''"],
    ['display_order', 'INTEGER NOT NULL DEFAULT 0'],
    ['order_item_id', 'INTEGER'],
  ];
  for (const [colName, colDef] of placeAdditions) {
    if (!placeSet.has(colName)) {
      db.exec(`ALTER TABLE ad_placements ADD COLUMN ${colName} ${colDef};`);
    }
  }

  // Ensure canonical 7 area rows exist on ad_placements
  const insAreaSlot = db.prepare(`
    INSERT OR IGNORE INTO ad_placements (
      slot_key, area_key, name, device_type, is_active, area_is_active, is_for_sale,
      daily_price_tl, weekly_price_tl, monthly_price_tl, max_concurrent_ads,
      description, dimensions_text, supported_ratios, display_order, status, popup_cooldown_hours
    ) VALUES (?, ?, ?, 'desktop', 0, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, 'inactive', 12)
  `);

  const areaSeeds: Array<{
    slotKey: string;
    areaKey: string;
    name: string;
    daily: number;
    weekly: number;
    monthly: number;
    maxAds: number;
    desc: string;
    dims: string;
    ratios: string;
    order: number;
  }> = [
    {
      slotKey: 'desktop_top',
      areaKey: 'top_banner',
      name: 'Üst Banner Reklamı',
      daily: 350,
      weekly: 1750,
      monthly: 6000,
      maxAds: 3,
      desc: 'Ana sayfada header ve navigasyon menüsünün hemen altında yer alan geniş yatay reklam alanı.',
      dims: '1200×180 px',
      ratios: '21:4 · 6:1 Yatay Banner',
      order: 1,
    },
    {
      slotKey: 'desktop_left',
      areaKey: 'left_sidebar',
      name: 'Sol Sidebar Reklamı',
      daily: 250,
      weekly: 1250,
      monthly: 4200,
      maxAds: 3,
      desc: 'Ana sayfanın sol dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.',
      dims: '240×680 px',
      ratios: '1:3 · 9:16 Dikey Skyscraper',
      order: 2,
    },
    {
      slotKey: 'desktop_right',
      areaKey: 'right_sidebar',
      name: 'Sağ Sidebar Reklamı',
      daily: 250,
      weekly: 1250,
      monthly: 4200,
      maxAds: 3,
      desc: 'Ana sayfanın sağ dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.',
      dims: '240×680 px',
      ratios: '1:3 · 9:16 Dikey Skyscraper',
      order: 3,
    },
    {
      slotKey: 'desktop_popup',
      areaKey: 'entry_popup',
      name: 'Giriş Popup Reklamı',
      daily: 300,
      weekly: 1500,
      monthly: 5000,
      maxAds: 2,
      desc: 'Kullanıcı siteye giriş yaptığında merkezde açılan büyük görsel popup penceresi.',
      dims: '1280×720 px',
      ratios: '16:9 · 4:3 Büyük Görsel',
      order: 4,
    },
    {
      slotKey: 'center_area',
      areaKey: 'center_area',
      name: 'Orta Alan Reklamı',
      daily: 400,
      weekly: 2000,
      monthly: 6800,
      maxAds: 5,
      desc: 'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü reklam alanı.',
      dims: '1280×540 px',
      ratios: '16:9 · 21:9 Geniş Afiş',
      order: 5,
    },
    {
      slotKey: 'in_list',
      areaKey: 'in_list',
      name: 'Liste İçi Reklam',
      daily: 200,
      weekly: 1000,
      monthly: 3500,
      maxAds: 3,
      desc: 'Sunucu listelerinin ve rehber kartlarının arasında akışı bozmadan yer alan yatay sunucu tarzı reklam.',
      dims: '1200×220 px',
      ratios: '5:1 · 16:3 Yatay Liste Kartı',
      order: 6,
    },
    {
      slotKey: 'above_footer',
      areaKey: 'above_footer',
      name: 'Footer Üstü Reklamı',
      daily: 220,
      weekly: 1100,
      monthly: 3800,
      maxAds: 3,
      desc: 'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay kapanış bannerı.',
      dims: '1280×200 px',
      ratios: '6:1 · 16:3 Geniş Yatay Banner',
      order: 7,
    },
  ];

  for (const seed of areaSeeds) {
    insAreaSlot.run(
      seed.slotKey,
      seed.areaKey,
      seed.name,
      seed.daily,
      seed.weekly,
      seed.monthly,
      seed.maxAds,
      seed.desc,
      seed.dims,
      seed.ratios,
      seed.order
    );
  }

  // Always drop the single-ad unique lock index so concurrent/rotating ads work up to max_concurrent_ads
  db.exec('DROP INDEX IF EXISTS idx_ad_slot_reservations_unique_busy;');

  // Create ad_order_items table if missing
  db.exec(`
    CREATE TABLE IF NOT EXISTS ad_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES ad_orders(id) ON DELETE CASCADE,
      area_key TEXT NOT NULL CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer')),
      slot_key TEXT NOT NULL,
      area_name_snapshot TEXT NOT NULL,
      duration_type TEXT NOT NULL DEFAULT 'weekly' CHECK (duration_type IN ('daily','weekly','monthly')),
      duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
      unit_price_tl REAL NOT NULL DEFAULT 0 CHECK (unit_price_tl >= 0),
      ad_title TEXT NOT NULL DEFAULT '',
      ad_description TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
      target_url TEXT NOT NULL DEFAULT '',
      approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected','unpublished')),
      item_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (item_status IN ('pending_payment','awaiting_approval','active','paused','rejected','cancelled','expired')),
      starts_at TEXT,
      ends_at TEXT,
      impressions_served INTEGER NOT NULL DEFAULT 0,
      last_served_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ad_order_items_order ON ad_order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_ad_order_items_area_status ON ad_order_items(area_key, approval_status, item_status, starts_at, ends_at);
  `);

  const applied = db
    .prepare("SELECT 1 FROM schema_migrations WHERE key = 'ad_spaces_v4'")
    .get();
  if (applied) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN;');
  try {
    // Backfill defaults onto existing placement rows
    const updAreaDefaults = db.prepare(`
      UPDATE ad_placements
      SET area_key = ?,
          name = CASE WHEN area_key IS NULL THEN ? ELSE name END,
          daily_price_tl = CASE WHEN area_key IS NULL THEN ? ELSE daily_price_tl END,
          weekly_price_tl = CASE WHEN area_key IS NULL THEN ? ELSE weekly_price_tl END,
          monthly_price_tl = CASE WHEN area_key IS NULL THEN ? ELSE monthly_price_tl END,
          max_concurrent_ads = CASE WHEN area_key IS NULL THEN ? ELSE max_concurrent_ads END,
          description = CASE WHEN description = '' THEN ? ELSE description END,
          dimensions_text = CASE WHEN dimensions_text = '' THEN ? ELSE dimensions_text END,
          supported_ratios = CASE WHEN supported_ratios = '' THEN ? ELSE supported_ratios END,
          display_order = CASE WHEN display_order = 0 THEN ? ELSE display_order END
      WHERE slot_key = ?
    `);
    for (const seed of areaSeeds) {
      updAreaDefaults.run(
        seed.areaKey,
        seed.name,
        seed.daily,
        seed.weekly,
        seed.monthly,
        seed.maxAds,
        seed.desc,
        seed.dims,
        seed.ratios,
        seed.order,
        seed.slotKey
      );
    }

    db.exec(`
      UPDATE ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND area_key IS NULL;
      UPDATE ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND area_key IS NULL;
      UPDATE ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND area_key IS NULL;
      UPDATE ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND area_key IS NULL;
    `);

    // Rebuild ad_orders to drop rigid product_key and duration_days=7 CHECK constraints & make product_id nullable
    db.exec(`
      CREATE TABLE ad_orders_v4_tmp (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_code TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES ad_products(id) ON DELETE SET NULL,
        product_key TEXT NOT NULL DEFAULT 'multi_space',
        product_name_snapshot TEXT NOT NULL,
        allocated_slots TEXT NOT NULL DEFAULT '[]',
        server_name TEXT NOT NULL,
        contact_name TEXT NOT NULL,
        contact_info TEXT NOT NULL,
        ad_title TEXT NOT NULL,
        ad_description TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL,
        image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
        target_url TEXT NOT NULL,
        price_tl REAL NOT NULL CHECK (price_tl >= 0),
        duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
        payment_method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_method IN ('bank_transfer', 'eft')),
        sender_name TEXT NOT NULL DEFAULT '',
        payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'rejected', 'cancelled')),
        order_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (order_status IN ('pending_payment', 'awaiting_approval', 'active', 'paused', 'rejected', 'cancelled', 'expired')),
        reservation_expires_at TEXT,
        starts_at TEXT,
        ends_at TEXT,
        admin_note TEXT,
        rejection_reason TEXT,
        payment_verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        payment_verified_at TEXT,
        approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        approved_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      INSERT INTO ad_orders_v4_tmp (
        id, order_code, user_id, product_id, product_key, product_name_snapshot,
        allocated_slots, server_name, contact_name, contact_info, ad_title,
        ad_description, image_url, image_asset_id, target_url, price_tl,
        duration_days, payment_method, sender_name, payment_status, order_status,
        reservation_expires_at, starts_at, ends_at, admin_note, rejection_reason,
        payment_verified_by, payment_verified_at, approved_by, approved_at,
        created_at, updated_at
      )
      SELECT
        id, order_code, user_id, product_id, product_key, product_name_snapshot,
        allocated_slots, server_name, contact_name, contact_info, ad_title,
        ad_description, image_url, image_asset_id, target_url, price_tl,
        duration_days, payment_method, sender_name, payment_status, order_status,
        reservation_expires_at, starts_at, ends_at, admin_note, rejection_reason,
        payment_verified_by, payment_verified_at, approved_by, approved_at,
        created_at, updated_at
      FROM ad_orders;

      DROP TABLE ad_orders;
      ALTER TABLE ad_orders_v4_tmp RENAME TO ad_orders;

      CREATE INDEX IF NOT EXISTS idx_ad_orders_user ON ad_orders(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON ad_orders(order_status, payment_status, created_at DESC);
    `);

    // Rebuild advertisement_events so campaign_id can be NULL and order_id/order_item_id/area_key are tracked
    const evCols = db.prepare('PRAGMA table_info(advertisement_events)').all() as Array<{ name: string }>;
    const evSet = new Set(evCols.map((c) => c.name));
    if (!evSet.has('order_item_id')) {
      db.exec(`
        CREATE TABLE advertisement_events_v4_tmp (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          campaign_id INTEGER REFERENCES advertising_campaigns(id) ON DELETE CASCADE,
          order_id INTEGER REFERENCES ad_orders(id) ON DELETE CASCADE,
          order_item_id INTEGER REFERENCES ad_order_items(id) ON DELETE CASCADE,
          area_key TEXT,
          event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
          visitor_hash TEXT NOT NULL,
          device_type TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('desktop', 'mobile')),
          placement_slot TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO advertisement_events_v4_tmp (
          id, campaign_id, event_type, visitor_hash, device_type, placement_slot, created_at
        )
        SELECT id, campaign_id, event_type, visitor_hash, device_type, placement_slot, created_at
        FROM advertisement_events;

        DROP TABLE advertisement_events;
        ALTER TABLE advertisement_events_v4_tmp RENAME TO advertisement_events;

        CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON advertisement_events(campaign_id, event_type);
        CREATE INDEX IF NOT EXISTS idx_ad_events_order ON advertisement_events(order_id, event_type);
        CREATE INDEX IF NOT EXISTS idx_ad_events_order_item ON advertisement_events(order_item_id, event_type);
        CREATE INDEX IF NOT EXISTS idx_ad_events_area ON advertisement_events(area_key, event_type, created_at);
      `);
    }

    // Backfill ad_order_items for any legacy ad_orders rows that don't yet have items
    const legacyOrders = db.prepare(`
      SELECT * FROM ad_orders o
      WHERE NOT EXISTS (SELECT 1 FROM ad_order_items i WHERE i.order_id = o.id)
    `).all() as Array<Record<string, unknown>>;

    const insOrderItem = db.prepare(`
      INSERT INTO ad_order_items (
        order_id, area_key, slot_key, area_name_snapshot, duration_type, duration_days,
        unit_price_tl, ad_title, ad_description, image_url, image_asset_id, target_url,
        approval_status, item_status, starts_at, ends_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'weekly', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const slotToArea = (slot: string): { areaKey: string; slotKey: string; areaName: string } => {
      if (slot === 'desktop_top' || slot === 'mobile_top') {
        return { areaKey: 'top_banner', slotKey: 'desktop_top', areaName: 'Üst Banner Reklamı' };
      }
      if (slot === 'desktop_left') {
        return { areaKey: 'left_sidebar', slotKey: 'desktop_left', areaName: 'Sol Sidebar Reklamı' };
      }
      if (slot === 'desktop_right' || slot === 'mobile_inline') {
        return { areaKey: 'right_sidebar', slotKey: 'desktop_right', areaName: 'Sağ Sidebar Reklamı' };
      }
      if (slot === 'desktop_popup' || slot === 'mobile_popup') {
        return { areaKey: 'entry_popup', slotKey: 'desktop_popup', areaName: 'Giriş Popup Reklamı' };
      }
      if (slot === 'in_list') {
        return { areaKey: 'in_list', slotKey: 'in_list', areaName: 'Liste İçi Reklam' };
      }
      if (slot === 'above_footer') {
        return { areaKey: 'above_footer', slotKey: 'above_footer', areaName: 'Footer Üstü Reklamı' };
      }
      return { areaKey: 'center_area', slotKey: 'center_area', areaName: 'Orta Alan Reklamı' };
    };

    for (const o of legacyOrders) {
      let slots: string[] = [];
      try {
        const parsed = JSON.parse(String(o.allocated_slots || '[]'));
        if (Array.isArray(parsed)) slots = parsed.map(String);
      } catch {
        slots = [];
      }
      if (slots.length === 0) {
        if (o.product_key === 'wide_package') slots = ['desktop_left', 'desktop_right', 'desktop_top'];
        else if (o.product_key === 'popup_ad') slots = ['desktop_popup'];
        else slots = ['center_area'];
      }
      const uniqueAreas = new Map<string, { areaKey: string; slotKey: string; areaName: string }>();
      for (const s of slots) {
        const mapped = slotToArea(s);
        if (!uniqueAreas.has(mapped.areaKey)) uniqueAreas.set(mapped.areaKey, mapped);
      }
      const areaList = Array.from(uniqueAreas.values());
      const unitPrice = areaList.length > 0 ? Number((Number(o.price_tl || 0) / areaList.length).toFixed(2)) : 0;
      const oStatus = String(o.order_status || 'pending_payment');
      const appStatus =
        oStatus === 'active' || oStatus === 'expired'
          ? 'approved'
          : oStatus === 'rejected'
            ? 'rejected'
            : oStatus === 'paused'
              ? 'unpublished'
              : 'pending';
      for (const a of areaList) {
        insOrderItem.run(
          Number(o.id),
          a.areaKey,
          a.slotKey,
          a.areaName,
          Math.max(1, Number(o.duration_days || 7)),
          unitPrice,
          String(o.ad_title || ''),
          String(o.ad_description || ''),
          String(o.image_url || ''),
          o.image_asset_id != null ? Number(o.image_asset_id) : null,
          String(o.target_url || ''),
          appStatus,
          oStatus,
          o.starts_at != null ? String(o.starts_at) : null,
          o.ends_at != null ? String(o.ends_at) : null,
          String(o.created_at || new Date().toISOString()),
          String(o.updated_at || new Date().toISOString())
        );
      }
    }

    db.prepare("INSERT INTO schema_migrations (key) VALUES ('ad_spaces_v4')").run();
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

function migrateSqliteAdProductsV5(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Ensure mobile mirrors and slider rows always have their area_key populated
  db.exec(`
    UPDATE ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND (area_key IS NULL OR area_key = '');
    UPDATE ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND (area_key IS NULL OR area_key = '');
    UPDATE ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND (area_key IS NULL OR area_key = '');
    UPDATE ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND (area_key IS NULL OR area_key = '');
  `);

  const prodCols = db.prepare('PRAGMA table_info(ad_products)').all() as Array<{ name: string }>;
  const prodColSet = new Set(prodCols.map((c) => c.name));
  const prodSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ad_products'")
    .get() as { sql?: string } | undefined;

  const needsTableRebuild =
    (prodSchemaRow?.sql && prodSchemaRow.sql.includes("'slider_ad')")) ||
    !prodColSet.has('is_for_sale') ||
    !prodColSet.has('max_concurrent_ads') ||
    !prodColSet.has('area_keys') ||
    !prodColSet.has('dimensions_text') ||
    !prodColSet.has('supported_ratios');

  if (needsTableRebuild) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        CREATE TABLE ad_products_v5_tmp (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          product_key TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          price_tl REAL NOT NULL DEFAULT 0 CHECK (price_tl >= 0),
          duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days = 7),
          area_keys TEXT NOT NULL DEFAULT '[]',
          slot_keys TEXT NOT NULL DEFAULT '[]',
          dimensions_text TEXT NOT NULL DEFAULT '',
          supported_ratios TEXT NOT NULL DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          is_for_sale INTEGER NOT NULL DEFAULT 1,
          max_concurrent_ads INTEGER NOT NULL DEFAULT 3,
          sort_order INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO ad_products_v5_tmp (
          id, product_key, name, description, price_tl, duration_days,
          slot_keys, is_active, sort_order, updated_at
        )
        SELECT
          id, product_key, name, description, price_tl, 7,
          slot_keys, is_active, sort_order, updated_at
        FROM ad_products;

        DROP TABLE ad_products;
        ALTER TABLE ad_products_v5_tmp RENAME TO ad_products;
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Always verify ad_orders does not retain legacy V3 constraints (product_id NOT NULL / 3-key product_key CHECK / duration_days = 7)
  const ordersSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ad_orders'")
    .get() as { sql?: string } | undefined;
  const ordersSql = String(ordersSchemaRow?.sql || '');
  const ordersNeedsRebuild =
    ordersSql.includes("'slider_ad')") ||
    /product_id\s+INTEGER\s+NOT\s+NULL/i.test(ordersSql) ||
    /duration_days\s+INTEGER[^,)]*CHECK\s*\(\s*duration_days\s*=\s*7\s*\)/i.test(ordersSql);

  if (ordersNeedsRebuild) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        CREATE TABLE ad_orders_v5_tmp (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_code TEXT NOT NULL UNIQUE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          product_id INTEGER REFERENCES ad_products(id) ON DELETE SET NULL,
          product_key TEXT NOT NULL DEFAULT 'multi_space',
          product_name_snapshot TEXT NOT NULL,
          allocated_slots TEXT NOT NULL DEFAULT '[]',
          server_name TEXT NOT NULL,
          contact_name TEXT NOT NULL,
          contact_info TEXT NOT NULL,
          ad_title TEXT NOT NULL,
          ad_description TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL,
          image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
          target_url TEXT NOT NULL,
          price_tl REAL NOT NULL CHECK (price_tl >= 0),
          duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
          payment_method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_method IN ('bank_transfer', 'eft')),
          sender_name TEXT NOT NULL DEFAULT '',
          payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'rejected', 'cancelled')),
          order_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (order_status IN ('pending_payment', 'awaiting_approval', 'active', 'paused', 'rejected', 'cancelled', 'expired')),
          reservation_expires_at TEXT,
          starts_at TEXT,
          ends_at TEXT,
          admin_note TEXT,
          rejection_reason TEXT,
          payment_verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          payment_verified_at TEXT,
          approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          approved_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO ad_orders_v5_tmp (
          id, order_code, user_id, product_id, product_key, product_name_snapshot,
          allocated_slots, server_name, contact_name, contact_info, ad_title,
          ad_description, image_url, image_asset_id, target_url, price_tl,
          duration_days, payment_method, sender_name, payment_status, order_status,
          reservation_expires_at, starts_at, ends_at, admin_note, rejection_reason,
          payment_verified_by, payment_verified_at, approved_by, approved_at,
          created_at, updated_at
        )
        SELECT
          id, order_code, user_id, product_id, product_key, product_name_snapshot,
          allocated_slots, server_name, contact_name, contact_info, ad_title,
          ad_description, image_url, image_asset_id, target_url, price_tl,
          duration_days, payment_method, sender_name, payment_status, order_status,
          reservation_expires_at, starts_at, ends_at, admin_note, rejection_reason,
          payment_verified_by, payment_verified_at, approved_by, approved_at,
          created_at, updated_at
        FROM ad_orders;

        DROP TABLE ad_orders;
        ALTER TABLE ad_orders_v5_tmp RENAME TO ad_orders;

        CREATE INDEX IF NOT EXISTS idx_ad_orders_user ON ad_orders(user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON ad_orders(order_status, payment_status, created_at DESC);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Always verify ad_order_items allows all 7 physical area keys including in_list and above_footer
  const orderItemsSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ad_order_items'")
    .get() as { sql?: string } | undefined;
  const orderItemsSql = String(orderItemsSchemaRow?.sql || '');
  if (orderItemsSql && (!orderItemsSql.includes("'in_list'") || !orderItemsSql.includes("'above_footer'"))) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        CREATE TABLE ad_order_items_v5_tmp (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          order_id INTEGER NOT NULL REFERENCES ad_orders(id) ON DELETE CASCADE,
          area_key TEXT NOT NULL CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer')),
          slot_key TEXT NOT NULL,
          area_name_snapshot TEXT NOT NULL,
          duration_type TEXT NOT NULL DEFAULT 'weekly' CHECK (duration_type IN ('daily','weekly','monthly')),
          duration_days INTEGER NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
          unit_price_tl REAL NOT NULL DEFAULT 0 CHECK (unit_price_tl >= 0),
          ad_title TEXT NOT NULL DEFAULT '',
          ad_description TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL DEFAULT '',
          image_asset_id INTEGER REFERENCES ad_media_assets(id) ON DELETE SET NULL,
          target_url TEXT NOT NULL DEFAULT '',
          approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected','unpublished')),
          item_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (item_status IN ('pending_payment','awaiting_approval','active','paused','rejected','cancelled','expired')),
          starts_at TEXT,
          ends_at TEXT,
          impressions_served INTEGER NOT NULL DEFAULT 0,
          last_served_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT INTO ad_order_items_v5_tmp (
          id, order_id, area_key, slot_key, area_name_snapshot, duration_type, duration_days,
          unit_price_tl, ad_title, ad_description, image_url, image_asset_id, target_url,
          approval_status, item_status, starts_at, ends_at, impressions_served, last_served_at,
          created_at, updated_at
        )
        SELECT
          id, order_id, area_key, slot_key, area_name_snapshot, duration_type, duration_days,
          unit_price_tl, ad_title, ad_description, image_url, image_asset_id, target_url,
          approval_status, item_status, starts_at, ends_at, impressions_served, last_served_at,
          created_at, updated_at
        FROM ad_order_items;

        DROP TABLE ad_order_items;
        ALTER TABLE ad_order_items_v5_tmp RENAME TO ad_order_items;

        CREATE INDEX IF NOT EXISTS idx_ad_order_items_order ON ad_order_items(order_id);
        CREATE INDEX IF NOT EXISTS idx_ad_order_items_area_status ON ad_order_items(area_key, approval_status, item_status, starts_at, ends_at);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  const applied = db
    .prepare("SELECT 1 FROM schema_migrations WHERE key = 'ad_products_5model_v5'")
    .get();

  const getSpaceRow = (slotKey: string) =>
    db
      .prepare('SELECT weekly_price_tl, area_is_active, is_for_sale, max_concurrent_ads FROM ad_placements WHERE slot_key = ? LIMIT 1')
      .get(slotKey) as
      | { weekly_price_tl?: number; area_is_active?: number; is_for_sale?: number; max_concurrent_ads?: number }
      | undefined;

  const inListRow = getSpaceRow('in_list');
  const aboveFooterRow = getSpaceRow('above_footer');

  const upsertProduct = db.prepare(`
    INSERT INTO ad_products (
      product_key, name, description, price_tl, duration_days,
      area_keys, slot_keys, dimensions_text, supported_ratios,
      is_active, is_for_sale, max_concurrent_ads, sort_order
    ) VALUES (?, ?, ?, ?, 7, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(product_key) DO UPDATE SET
      name = CASE
        WHEN ad_products.name IN ('Geniş Reklam Alanı Paketi (Sol + Sağ + Üst)', 'Orta Alan – Ana Sayfa Slider Reklamı')
          THEN excluded.name
        ELSE ad_products.name
      END,
      description = CASE WHEN TRIM(ad_products.description) = '' THEN excluded.description ELSE ad_products.description END,
      area_keys = excluded.area_keys,
      slot_keys = excluded.slot_keys,
      dimensions_text = CASE WHEN TRIM(ad_products.dimensions_text) = '' THEN excluded.dimensions_text ELSE ad_products.dimensions_text END,
      supported_ratios = CASE WHEN TRIM(ad_products.supported_ratios) = '' THEN excluded.supported_ratios ELSE ad_products.supported_ratios END,
      sort_order = excluded.sort_order,
      duration_days = 7
  `);

  const canonicalProducts = [
    {
      key: 'wide_package',
      name: 'Yan + Üst Reklam Paketi',
      desc: 'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını tek paket halinde sunan tam kapsamlı 7 günlük vitrin paketi. Üç alan birlikte yayınlanır.',
      price: 3500,
      areaKeys: ['top_banner', 'left_sidebar', 'right_sidebar'],
      slotKeys: ['desktop_top', 'mobile_top', 'desktop_left', 'desktop_right', 'mobile_inline'],
      dims: 'Üst: 1200×180 px · Sol/Sağ: 240×680 px',
      ratios: 'Üst 21:4 · Yanlar 1:3 / 9:16',
      isActive: 1,
      isForSale: 1,
      maxAds: 3,
      order: 1,
    },
    {
      key: 'popup_ad',
      name: 'Giriş Popup Reklamı',
      desc: 'Kullanıcı siteye girdiğinde merkezde açılan yüksek dönüşümlü görsel popup reklam alanı.',
      price: 1500,
      areaKeys: ['entry_popup'],
      slotKeys: ['desktop_popup', 'mobile_popup'],
      dims: '1280×720 px',
      ratios: '16:9 · 4:3 Büyük Görsel',
      isActive: 1,
      isForSale: 1,
      maxAds: 2,
      order: 2,
    },
    {
      key: 'slider_ad',
      name: 'Orta Alan Reklamı',
      desc: 'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü afiş alanı.',
      price: 2000,
      areaKeys: ['center_area'],
      slotKeys: ['center_area', 'home_slider_1', 'home_slider_2', 'home_slider_3', 'home_slider_4', 'home_slider_5'],
      dims: '1280×540 px',
      ratios: '16:9 · 21:9 Geniş Afiş',
      isActive: 1,
      isForSale: 1,
      maxAds: 5,
      order: 3,
    },
    {
      key: 'in_list',
      name: 'Liste İçi Reklam',
      desc: 'Sunucu listelerinin arasında kart düzeniyle uyumlu yatay reklam alanı.',
      price: Number(inListRow?.weekly_price_tl ?? 1000) || 1000,
      areaKeys: ['in_list'],
      slotKeys: ['in_list'],
      dims: '1200×220 px',
      ratios: '5:1 · 16:3 Yatay Liste Kartı',
      isActive: Number(inListRow?.area_is_active ?? 1) === 1 ? 1 : 0,
      isForSale: Number(inListRow?.is_for_sale ?? 1) === 1 ? 1 : 0,
      maxAds: Math.max(1, Number(inListRow?.max_concurrent_ads ?? 3)),
      order: 4,
    },
    {
      key: 'above_footer',
      name: 'Footer Üstü Reklam',
      desc: 'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay reklam alanı.',
      price: Number(aboveFooterRow?.weekly_price_tl ?? 1100) || 1100,
      areaKeys: ['above_footer'],
      slotKeys: ['above_footer'],
      dims: '1280×200 px',
      ratios: '6:1 · 16:3 Geniş Yatay Banner',
      isActive: Number(aboveFooterRow?.area_is_active ?? 1) === 1 ? 1 : 0,
      isForSale: Number(aboveFooterRow?.is_for_sale ?? 1) === 1 ? 1 : 0,
      maxAds: Math.max(1, Number(aboveFooterRow?.max_concurrent_ads ?? 3)),
      order: 5,
    },
  ];

  const insertMissingProduct = db.prepare(`
    INSERT OR IGNORE INTO ad_products (
      product_key, name, description, price_tl, duration_days,
      area_keys, slot_keys, dimensions_text, supported_ratios,
      is_active, is_for_sale, max_concurrent_ads, sort_order
    ) VALUES (?, ?, ?, ?, 7, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN;');
  try {
    for (const p of canonicalProducts) {
      const stmt = applied ? insertMissingProduct : upsertProduct;
      stmt.run(
        p.key,
        p.name,
        p.desc,
        p.price,
        JSON.stringify(p.areaKeys),
        JSON.stringify(p.slotKeys),
        p.dims,
        p.ratios,
        p.isActive,
        p.isForSale,
        p.maxAds,
        p.order
      );
    }
    if (!applied) {
      db.prepare("INSERT INTO schema_migrations (key) VALUES ('ad_products_5model_v5')").run();
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function seedInitialData(): void {
  const catCount = (db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }).c;
  if (catCount === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (name, slug, description, sort_order) VALUES (?, ?, ?, ?)'
    );
    const categories = [
      ['Emek', 'emek', 'Klasik 1-99 ve 1-105 zorlukta uzun soluklu Metin2 deneyimi.', 1],
      ['Farm', 'farm', 'Yüksek metin ve boss odaklı ekipman geliştirme sunucuları.', 2],
      ['PvP', 'pvp', 'Hızlı gelişim, lonca savaşları ve turnuva odaklı rekabet.', 3],
      ['Orta Emek', 'orta-emek', 'Dengeli drop oranları ile hem farm hem PvP keyfi.', 4],
      ['Zor Emek', 'zor-emek', 'Saf nostalji, düşük oranlar ve gerçek ticaret ekonomisi.', 5],
    ];
    for (const row of categories) {
      insertCat.run(row[0], row[1], row[2], row[3]);
    }
  }

  const pkgCount = (db.prepare('SELECT COUNT(*) as c FROM advertising_packages').get() as { c: number }).c;
  if (pkgCount === 0) {
    const insertPkg = db.prepare(`
      INSERT INTO advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const packages = [
      [
        'Öne Çıkan',
        'one-cikan',
        500,
        7,
        'featured_grid',
        'Ana sayfa Öne Çıkan Sunucular vitrininde görünürlük, rehberde öncelikli sıralama ve belirgin kart tasarımı.',
        JSON.stringify([
          'Ana sayfa Öne Çıkan Sunucular bölümünde yayın',
          'Normal sunucuların üzerinde öncelikli sıralama',
          'Özel Öne Çıkan rozeti ve vurgulu kart çerçevesi',
        ]),
        1,
      ],
      [
        'Premium',
        'premium',
        1000,
        7,
        'premium_spotlight',
        'Ana sayfanın en üstündeki Premium Sunucular alanında en yüksek prestijli görünüm ve maksimum erişim.',
        JSON.stringify([
          'Ana sayfanın en üstünde Premium Sunucular vitrini',
          'Tüm sunucuların ve Öne Çıkanların üzerinde zirve sıralama',
          'Altın çerçeveli prestijli Premium kart tasarımı ve rozet',
        ]),
        2,
      ],
    ];
    for (const p of packages) {
      insertPkg.run(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
    }
  }

  const bankCount = (db.prepare('SELECT COUNT(*) as c FROM bank_settings').get() as { c: number }).c;
  if (bankCount === 0) {
    db.prepare(`
      INSERT INTO bank_settings (id, bank_name, account_holder, iban, payment_description, instructions)
      VALUES (1, '', '', '', 'ServerRadar 7 Günlük Reklam Paketi', ?)
    `).run(
      'Ödemenizi yukarıdaki banka hesabına havale/EFT ile gönderdikten sonra ödeme bildirimi formunu doldurun. Yöneticimiz banka hesabını kontrol ederek kampanyanızı onaylayacaktır.'
    );
  }

  const placementSlots: Array<[string, string, 'desktop' | 'mobile']> = [
    ['desktop_left', 'Masaüstü Sol Dikey Reklam', 'desktop'],
    ['desktop_right', 'Masaüstü Sağ Dikey Reklam', 'desktop'],
    ['desktop_top', 'Masaüstü Üst Yatay Banner', 'desktop'],
    ['desktop_popup', 'Masaüstü Açılış Popup Reklamı', 'desktop'],
    ['mobile_top', 'Mobil Üst Banner', 'mobile'],
    ['mobile_inline', 'Mobil İçerik İçi Reklam', 'mobile'],
    ['mobile_popup', 'Mobil Açılış Popup Reklamı', 'mobile'],
    ['home_slider_1', 'Ana Sayfa Slider – 1. Görsel', 'desktop'],
    ['home_slider_2', 'Ana Sayfa Slider – 2. Görsel', 'desktop'],
    ['home_slider_3', 'Ana Sayfa Slider – 3. Görsel', 'desktop'],
    ['home_slider_4', 'Ana Sayfa Slider – 4. Görsel', 'desktop'],
    ['home_slider_5', 'Ana Sayfa Slider – 5. Görsel', 'desktop'],
  ];
  const insPlace = db.prepare(`
    INSERT OR IGNORE INTO ad_placements (slot_key, name, device_type, is_active, status, popup_cooldown_hours)
    VALUES (?, ?, ?, 0, 'inactive', 12)
  `);
  for (const [slotKey, name, deviceType] of placementSlots) {
    insPlace.run(slotKey, name, deviceType);
  }

  const insProduct = db.prepare(`
    INSERT OR IGNORE INTO ad_products (
      product_key, name, description, price_tl, duration_days,
      area_keys, slot_keys, dimensions_text, supported_ratios,
      is_active, is_for_sale, max_concurrent_ads, sort_order
    ) VALUES (?, ?, ?, ?, 7, ?, ?, ?, ?, 1, 1, ?, ?)
  `);
  const defaultAdProducts: Array<[string, string, string, number, string, string, string, string, number, number]> = [
    [
      'wide_package',
      'Yan + Üst Reklam Paketi',
      'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını tek paket halinde sunan tam kapsamlı 7 günlük vitrin paketi. Üç alan birlikte yayınlanır.',
      3500,
      JSON.stringify(['top_banner', 'left_sidebar', 'right_sidebar']),
      JSON.stringify(['desktop_top', 'mobile_top', 'desktop_left', 'desktop_right', 'mobile_inline']),
      'Üst: 1200×180 px · Sol/Sağ: 240×680 px',
      'Üst 21:4 · Yanlar 1:3 / 9:16',
      3,
      1,
    ],
    [
      'popup_ad',
      'Giriş Popup Reklamı',
      'Kullanıcı siteye girdiğinde merkezde açılan yüksek dönüşümlü görsel popup reklam alanı.',
      1500,
      JSON.stringify(['entry_popup']),
      JSON.stringify(['desktop_popup', 'mobile_popup']),
      '1280×720 px',
      '16:9 · 4:3 Büyük Görsel',
      2,
      2,
    ],
    [
      'slider_ad',
      'Orta Alan Reklamı',
      'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü afiş alanı.',
      2000,
      JSON.stringify(['center_area']),
      JSON.stringify(['center_area', 'home_slider_1', 'home_slider_2', 'home_slider_3', 'home_slider_4', 'home_slider_5']),
      '1280×540 px',
      '16:9 · 21:9 Geniş Afiş',
      5,
      3,
    ],
    [
      'in_list',
      'Liste İçi Reklam',
      'Sunucu listelerinin arasında kart düzeniyle uyumlu yatay reklam alanı.',
      1000,
      JSON.stringify(['in_list']),
      JSON.stringify(['in_list']),
      '1200×220 px',
      '5:1 · 16:3 Yatay Liste Kartı',
      3,
      4,
    ],
    [
      'above_footer',
      'Footer Üstü Reklam',
      'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay reklam alanı.',
      1100,
      JSON.stringify(['above_footer']),
      JSON.stringify(['above_footer']),
      '1280×200 px',
      '6:1 · 16:3 Geniş Yatay Banner',
      3,
      5,
    ],
  ];
  for (const row of defaultAdProducts) {
    insProduct.run(row[0], row[1], row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[9]);
  }

  const srvCount = (db.prepare('SELECT COUNT(*) as c FROM servers').get() as { c: number }).c;
  if (srvCount === 0) {
    const getCatId = (slug: string) =>
      (db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug) as { id: number } | undefined)?.id ?? null;

    const now = Date.now();
    const daysFromNow = (d: number) => new Date(now + d * 86400000).toISOString();
    const daysAgo = (d: number) => new Date(now - d * 86400000).toISOString();

    const insertServer = db.prepare(`
      INSERT INTO servers (
        owner_id, category_id, name, slug, short_description, description, server_type,
        level_range, rates, opening_date, status, is_featured, is_sponsored,
        package_tier, package_starts_at, package_ends_at,
        cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
        votes, detail_views, is_demo
      ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1)
    `);

    const demoServers = [
      {
        catSlug: 'orta-emek',
        name: 'Ejderha Kalesi',
        slug: 'ejderha-kalesi',
        short: '1-105 dengeli orta emek yapısı, yenilenmiş Razadör zindanları ve adil lonca turnuvaları.',
        desc: 'Ejderha Kalesi, klasik Metin2 ruhunu modern zindan mekanikleriyle birleştirir. Otomatik av ve çevrimdışı pazar altyapısı ile hem çalışan oyuncular hem rekabetçi loncalar için dengelenmiş bir ekonomi sunar. Haftalık 50.000 TL ödüllü lonca turnuvaları ve kesintisiz anti-hile koruması aktiftir.',
        type: 'Orta Emek',
        level: '1-105',
        rates: { exp: '%250', drop: '%150', yang: '%200' },
        opening: daysFromNow(4),
        status: 'upcoming',
        featured: 1,
        sponsored: 1,
        cover: '/src/assets/images/server_cover_dragon_1796015545008.jpg',
        logo: 'dragon',
        screens: [
          '/src/assets/images/server_cover_dragon_1796015545008.jpg',
          '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        ],
        web: 'https://serverradar.example/ejderha-kalesi',
        discord: 'https://discord.com',
        social: { youtube: 'https://youtube.com', instagram: 'https://instagram.com' },
      },
      {
        catSlug: 'emek',
        name: 'Kızıl Sancak',
        slug: 'kizil-sancak',
        short: '1-99 eski usul emek sunucusu, simyasız ve kuşaksız saf oyun deneyimi.',
        desc: 'Kızıl Sancak, 2008-2010 döneminin saf rekabetini özleyen oyuncular için tasarlandı. Simya, kuşak ve lycan olmadan sadece bilek gücü ve ticaret zekasına dayalı uzun soluklu bir emek dünyası. Dolunay ve KDP düşürmenin heyecanını yeniden yaşayın.',
        type: 'Emek',
        level: '1-99',
        rates: { exp: '%100', drop: '%75', yang: '%100' },
        opening: daysAgo(12),
        status: 'online',
        featured: 1,
        sponsored: 1,
        cover: '/src/assets/images/server_cover_samurai_1796015545615.jpg',
        logo: 'blade',
        screens: [
          '/src/assets/images/server_cover_samurai_1796015545615.jpg',
          '/src/assets/images/hero_citadel_banner_1796015545194.jpg',
        ],
        web: 'https://serverradar.example/kizil-sancak',
        discord: 'https://discord.com',
        social: { youtube: 'https://youtube.com' },
      },
      {
        catSlug: 'farm',
        name: 'Buzul Hisarı',
        slug: 'buzul-hisari',
        short: '55-120 yüksek hasarlı farm yapısı, tek kat boss zindanları ve sınırsız metin haritaları.',
        desc: 'Buzul Hisarı, kesintisiz farm keyfi arayan oyuncular için optimize edilmiş 55-120 sistemine sahiptir. 15 farklı özel boss haritası, otomatik patron takip sistemi ve hızlı biyolog görevleri ile karakterinizi saatler içinde güçlendirebilirsiniz.',
        type: 'Farm',
        level: '55-120',
        rates: { exp: '%500', drop: '%350', yang: '%400' },
        opening: daysAgo(5),
        status: 'online',
        featured: 1,
        sponsored: 0,
        cover: '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg',
        logo: 'citadel',
        screens: [
          '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg',
          '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg',
        ],
        web: 'https://serverradar.example/buzul-hisari',
        discord: 'https://discord.com',
        social: { instagram: 'https://instagram.com' },
      },
      {
        catSlug: 'pvp',
        name: 'Gölge Vadisi',
        slug: 'golge-vadisi',
        short: '98-99 wslik PvP sunucusu, hazır efsunlu başlangıç ve günlük 1v1 düello ligi.',
        desc: 'Gölge Vadisi ile saatlerce kasılma derdine son verin. 98 seviye hazır başlangıç, ücretsiz kostüm seçenekleri, dengelenmiş karakter hasarları ve her akşam düzenlenen 1v1 ve 8v8 arena savaşları ile doğrudan aksiyona katılın.',
        type: 'PvP',
        level: '98-99',
        rates: { exp: '%1000', drop: '%500', yang: '%1000' },
        opening: daysFromNow(9),
        status: 'upcoming',
        featured: 1,
        sponsored: 0,
        cover: '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg',
        logo: 'shadow',
        screens: ['/src/assets/images/server_cover_shadow_valley_1796015546163.jpg'],
        web: 'https://serverradar.example/golge-vadisi',
        discord: 'https://discord.com',
        social: {},
      },
      {
        catSlug: 'zor-emek',
        name: 'Anka Toprakları',
        slug: 'anka-topraklari',
        short: '1-99 hardcore zor emek, BK düşürmeli klasik ekonomi ve gerçek lonca rekabeti.',
        desc: 'Anka Toprakları, her beceri kitabının ve her ruh taşının değer taşıdığı gerçek bir zor emek projesidir. Nesne markette P2W eşyalar bulunmaz; başarı yalnızca ekip çalışması ve sabırla elde edilir.',
        type: 'Zor Emek',
        level: '1-99',
        rates: { exp: '%50', drop: '%50', yang: '%75' },
        opening: daysFromNow(16),
        status: 'upcoming',
        featured: 0,
        sponsored: 0,
        cover: '/src/assets/images/hero_citadel_banner_1796015545194.jpg',
        logo: 'phoenix',
        screens: ['/src/assets/images/hero_citadel_banner_1796015545194.jpg'],
        web: 'https://serverradar.example/anka-topraklari',
        discord: 'https://discord.com',
        social: {},
      },
      {
        catSlug: 'orta-emek',
        name: 'Demir Taht',
        slug: 'demir-taht',
        short: '1-105 kuşaklı ve betalı orta emek sunucusu, sezonluk krallık savaşları.',
        desc: 'Demir Taht, üç krallık arasındaki bölge hakimiyeti savaşlarını merkeze alan yenilikçi bir 1-105 orta emek sunucusudur. Aktif yönetim ekibi ve düzenli etkinlik takvimi ile sezon boyunca canlı kalır.',
        type: 'Orta Emek',
        level: '1-105',
        rates: { exp: '%200', drop: '%175', yang: '%200' },
        opening: daysAgo(22),
        status: 'online',
        featured: 0,
        sponsored: 0,
        cover: '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        logo: 'crown',
        screens: ['/src/assets/images/ad_banner_chronicle_1796015546126.jpg'],
        web: 'https://serverradar.example/demir-taht',
        discord: 'https://discord.com',
        social: {},
      },
    ];

    for (const s of demoServers) {
      const tier = s.sponsored ? 'premium' : s.featured ? 'featured' : 'none';
      const startsAt = tier !== 'none' ? new Date(now).toISOString() : null;
      const endsAt = tier !== 'none' ? new Date(now + 7 * 86400000).toISOString() : null;
      insertServer.run(
        getCatId(s.catSlug),
        s.name,
        s.slug,
        s.short,
        s.desc,
        s.type,
        s.level,
        JSON.stringify(s.rates),
        s.opening,
        s.status,
        s.featured,
        s.sponsored,
        tier,
        startsAt,
        endsAt,
        s.cover,
        s.logo,
        JSON.stringify(s.screens),
        s.web,
        s.discord,
        JSON.stringify(s.social)
      );
    }
  }

  const campCount = (db.prepare('SELECT COUNT(*) as c FROM advertising_campaigns').get() as { c: number }).c;
  if (campCount === 0) {
    const bannerPkg = db
      .prepare("SELECT id, name, price_tl, duration_days FROM advertising_packages WHERE slug = 'premium' LIMIT 1")
      .get() as { id: number; name: string; price_tl: number; duration_days: number } | undefined;
    const dragonSrv = db
      .prepare("SELECT id FROM servers WHERE slug = 'ejderha-kalesi'")
      .get() as { id: number } | undefined;

    if (bannerPkg) {
      db.prepare(`
        INSERT INTO advertising_campaigns (
          user_id, package_id, server_id, server_name, placement, banner_title,
          banner_subtitle, banner_image, target_url, status, starts_at, ends_at, is_demo, image_approval_status, device_target,
          package_name_snapshot, price_tl_snapshot, duration_days_snapshot
        ) VALUES (NULL, ?, ?, ?, 'homepage_banner', ?, ?, ?, ?, 'active', datetime('now'), datetime('now', '+7 days'), 1, 'approved', 'all', ?, ?, ?)
      `).run(
        bannerPkg.id,
        dragonSrv?.id ?? null,
        'Ejderha Kalesi',
        'Ejderha Kalesi – Büyük Sezon Açılışı Yaklaşıyor',
        '1-105 Orta Emek • 50.000 TL Lonca Turnuvası Ödül Havuzu • Kayıtlar Açıldı',
        '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
        '/sunucular/ejderha-kalesi',
        bannerPkg.name,
        bannerPkg.price_tl,
        bannerPkg.duration_days
      );
    }
  }

  const annCount = (db.prepare('SELECT COUNT(*) as c FROM announcements').get() as { c: number }).c;
  if (annCount === 0) {
    const insertAnn = db.prepare(
      'INSERT INTO announcements (title, summary, category, is_active) VALUES (?, ?, ?, 1)'
    );
    insertAnn.run(
      'Kış Sezonu Sunucu Başvuruları Açıldı',
      'Yeni açılacak Emek, Farm ve PvP projelerinizi ServerRadar takvimine eklemek için kullanıcı panelinizden başvuru oluşturabilirsiniz.',
      'Duyuru'
    );
    insertAnn.run(
      'Sponsorlu Vitrin ve Ana Sayfa Afiş Paketleri Güncellendi',
      'Güncel reklam paketleri artık gerçek zamanlı gösterim ve tıklama oranı (CTR) raporlaması ile sunulmaktadır.',
      'Reklam'
    );
    insertAnn.run(
      'Doğrulanmış Sunucu İnceleme Kriterleri',
      'Liste kalitesini korumak amacıyla tüm yeni sunucu başvuruları yönetici onay sürecinden geçtikten sonra yayına alınmaktadır.',
      'Kurallar'
    );
  }

  const dSetCount = (db.prepare('SELECT COUNT(*) as c FROM discovery_settings').get() as { c: number }).c;
  if (dSetCount === 0) {
    db.prepare(`
      INSERT INTO discovery_settings (
        id, cron_enabled, cron_schedule, max_sources_per_scan, max_pages_per_source,
        max_pages_per_chunk, request_timeout_ms, per_domain_delay_ms, discover_new_sources, search_patterns
      ) VALUES (1, 1, '0 3 * * *', 6, 8, 2, 6000, 450, 1, ?)
    `).run(
      JSON.stringify([
        'Metin2 yeni server açılış',
        'Metin2 server tanıtım',
        'Metin2 açılıyor',
        'Metin2 server açılış tarihi',
        'Metin2 PvP server',
        'Metin2 emek server',
        'Metin2 farm server',
        'Metin2 global server',
        'Yakında açılacak Metin2 sunucuları',
        'Bugün açılan Metin2 serverlar',
        'Bu hafta açılacak Metin2 serverlar',
      ])
    );
  }

  const dSrcCount = (db.prepare('SELECT COUNT(*) as c FROM discovery_sources').get() as { c: number }).c;
  if (dSrcCount === 0) {
    const insSrc = db.prepare(`
      INSERT INTO discovery_sources (name, base_url, source_type, is_active, requires_approval, approval_status, reliability_score, notes)
      VALUES (?, ?, ?, 1, 0, 'approved', ?, ?)
    `);
    const realSources: Array<[string, string, string, number, string]> = [
      ['PVPLER.NET Sunucu Listesi', 'https://pvpler.net/metin2-pvp-serverler', 'listing_site', 85, 'Güncel ve yakında açılacak Metin2 PvP sunucu tanıtım rehberi.'],
      ['Metin2Box Açılış Merkezi', 'https://www.metin2box.com/metin2-serverler', 'listing_site', 85, 'Haftalık Metin2 server açılış takvimi ve tanıtım listesi.'],
      ['Metin2PvPServers.org', 'https://metin2pvpservers.org/sunucular', 'listing_site', 85, 'Metin2 sunucu profilleri, seviye aralıkları ve açılış tarihleri.'],
      ['Metin2PvP.com Vitrin', 'https://www.metin2pvp.com/', 'listing_site', 80, 'Köklü Metin2 özel sunucu tanıtım listesi.'],
      ['Metin2 PvP Serverler RSS', 'https://www.metin2-pvpserverler.com/forums/-/index.rss', 'rss', 75, 'XenForo forum tabanlı herkese açık RSS konu akışı.'],
      ['M2PvPServerler Forum RSS', 'https://m2pvpserverler.com/forums/-/index.rss', 'rss', 75, 'Herkese açık Metin2 PvP tanıtım forumu RSS akışı.'],
      ['Metin2UP Topluluk', 'https://www.metin2up.com/', 'forum', 70, 'Metin2 forum ve sunucu topluluk duyuru sayfaları.'],
    ];
    for (const s of realSources) {
      insSrc.run(s[0], s[1], s[2], s[3], s[4]);
    }
  }
}

function pickDistinctNaturalMetric(
  minVal: number,
  maxVal: number,
  usedValues: Set<number>,
  minGap: number,
  existingRealOffset = 0
): number {
  const safeMin = Math.max(0, Math.floor(minVal));
  const safeMax = Math.max(safeMin + 20, Math.floor(maxVal));

  const isSpaced = (candidate: number) => {
    for (const existing of usedValues) {
      if (Math.abs(existing - candidate) < minGap) return false;
    }
    return true;
  };

  for (let attempt = 0; attempt < 120; attempt += 1) {
    const base = crypto.randomInt(safeMin, safeMax + 1);
    const candidate = base + existingRealOffset;
    if (candidate % 50 === 0) continue;
    if (!usedValues.has(candidate) && isSpaced(candidate)) {
      usedValues.add(candidate);
      return candidate;
    }
  }

  for (let attempt = 0; attempt < 300; attempt += 1) {
    const candidate = crypto.randomInt(safeMin, safeMax + 1) + existingRealOffset;
    if (!usedValues.has(candidate)) {
      usedValues.add(candidate);
      return candidate;
    }
  }

  let cursor = safeMin + existingRealOffset;
  while (usedValues.has(cursor)) {
    cursor += 1;
  }
  usedValues.add(cursor);
  return cursor;
}

function migrateSqliteServerInitialMetrics(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const alreadyApplied = db
    .prepare("SELECT key FROM schema_migrations WHERE key = 'server_initial_votes_views_v1'")
    .get() as { key: string } | undefined;
  if (alreadyApplied) return;

  const MIN_INITIAL_VOTES = 496;
  const MAX_INITIAL_VOTES = 1380;
  const MIN_INITIAL_VIEWS = 1554;
  const MAX_INITIAL_VIEWS = 4850;

  const rows = db
    .prepare('SELECT id, votes, detail_views FROM servers ORDER BY id ASC')
    .all() as Array<{ id: number; votes: number | null; detail_views: number | null }>;

  const usedVotes = new Set<number>();
  const usedViews = new Set<number>();

  for (const row of rows) {
    const curVotes = Number(row.votes || 0);
    const curViews = Number(row.detail_views || 0);
    if (curVotes >= MIN_INITIAL_VOTES) usedVotes.add(curVotes);
    if (curViews >= MIN_INITIAL_VIEWS) usedViews.add(curViews);
  }

  const updateStmt = db.prepare('UPDATE servers SET votes = ?, detail_views = ? WHERE id = ?');

  db.exec('BEGIN;');
  try {
    for (const row of rows) {
      const id = Number(row.id);
      const curVotes = Math.max(0, Math.floor(Number(row.votes || 0)));
      const curViews = Math.max(0, Math.floor(Number(row.detail_views || 0)));

      const nextVotes =
        curVotes >= MIN_INITIAL_VOTES
          ? curVotes
          : pickDistinctNaturalMetric(
              MIN_INITIAL_VOTES,
              MAX_INITIAL_VOTES,
              usedVotes,
              32,
              curVotes
            );

      const minViewsForServer = Math.max(MIN_INITIAL_VIEWS, Math.min(3400, nextVotes * 2 + 180));
      const nextViews =
        curViews >= MIN_INITIAL_VIEWS
          ? curViews
          : pickDistinctNaturalMetric(
              minViewsForServer,
              Math.max(MAX_INITIAL_VIEWS, minViewsForServer + 900),
              usedViews,
              95,
              curViews
            );

      if (nextVotes !== curVotes || nextViews !== curViews) {
        updateStmt.run(nextVotes, nextViews, id);
      }
    }

    db.prepare("INSERT INTO schema_migrations (key) VALUES ('server_initial_votes_views_v1')").run();
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function migrateSqliteServerAutoMetricsV2(targetDb: DatabaseSync = db): void {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const srvCols = targetDb.prepare('PRAGMA table_info(servers)').all() as Array<{ name: string }>;
  const srvSet = new Set(srvCols.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['auto_boost_stage', 'INTEGER NOT NULL DEFAULT 0'],
    ['auto_votes', 'INTEGER NOT NULL DEFAULT 0'],
    ['auto_views', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [colName, colDef] of additions) {
    if (!srvSet.has(colName)) {
      targetDb.exec(`ALTER TABLE servers ADD COLUMN ${colName} ${colDef};`);
    }
  }

  targetDb.exec(
    'CREATE INDEX IF NOT EXISTS idx_servers_auto_boost ON servers(auto_boost_stage, created_at);'
  );

  const alreadyApplied = targetDb
    .prepare("SELECT key FROM schema_migrations WHERE key = 'server_auto_metrics_v2'")
    .get() as { key: string } | undefined;
  if (alreadyApplied) return;

  targetDb.exec('BEGIN;');
  try {
    // Mevcut tüm sunucular yeni 24 saatlik otomatik artış sistemine dahil edilmez;
    // mevcut oy ve gösterim sayıları korunur.
    targetDb.exec('UPDATE servers SET auto_boost_stage = -1 WHERE auto_boost_stage = 0;');
    targetDb.prepare("INSERT INTO schema_migrations (key) VALUES ('server_auto_metrics_v2')").run();
    targetDb.exec('COMMIT;');
  } catch (err) {
    targetDb.exec('ROLLBACK;');
    throw err;
  }
}

export function migrateSqliteServerListingExpiry(targetDb: DatabaseSync = db): void {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const srvCols = targetDb.prepare('PRAGMA table_info(servers)').all() as Array<{ name: string }>;
  const srvSet = new Set(srvCols.map((c) => c.name));
  const additions: Array<[string, string]> = [
    ['listing_status', "TEXT NOT NULL DEFAULT 'active' CHECK (listing_status IN ('active', 'expired'))"],
    ['published_at', 'TEXT'],
    ['listing_starts_at', 'TEXT'],
    ['listing_ends_at', 'TEXT'],
    ['expired_at', 'TEXT'],
  ];

  for (const [colName, colDef] of additions) {
    if (!srvSet.has(colName)) {
      targetDb.exec(`ALTER TABLE servers ADD COLUMN ${colName} ${colDef};`);
    }
  }

  targetDb.exec(
    'CREATE INDEX IF NOT EXISTS idx_servers_listing_expiry ON servers(listing_status, listing_ends_at);'
  );
  targetDb.exec(
    'CREATE INDEX IF NOT EXISTS idx_servers_expired_at ON servers(listing_status, expired_at DESC);'
  );

  const alreadyApplied = targetDb
    .prepare("SELECT key FROM schema_migrations WHERE key = 'server_listing_expiry_v1'")
    .get() as { key: string } | undefined;
  if (alreadyApplied) return;

  targetDb.exec('BEGIN;');
  try {
    // Mevcut yayındaki sunucular geriye dönük değiştirilmez; listing_ends_at NULL kalır
    // ve yeni otomatik 14 günlük kaldırma sistemine tabi tutulmazlar.
    targetDb.exec("UPDATE servers SET listing_status = 'active' WHERE listing_status IS NULL OR listing_status = '';");
    targetDb.prepare("INSERT INTO schema_migrations (key) VALUES ('server_listing_expiry_v1')").run();
    targetDb.exec('COMMIT;');
  } catch (err) {
    targetDb.exec('ROLLBACK;');
    throw err;
  }
}

export function migrateSqliteAdMediaGifSupport(targetDb: DatabaseSync = db): void {
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      key TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const mediaSchemaRow = targetDb
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ad_media_assets'")
    .get() as { sql?: string } | undefined;

  if (!mediaSchemaRow?.sql || mediaSchemaRow.sql.includes("'image/gif'")) {
    const alreadyApplied = targetDb
      .prepare("SELECT key FROM schema_migrations WHERE key = 'ad_media_gif_v1'")
      .get() as { key: string } | undefined;
    if (!alreadyApplied) {
      targetDb.prepare("INSERT OR IGNORE INTO schema_migrations (key) VALUES ('ad_media_gif_v1')").run();
    }
    return;
  }

  targetDb.exec('PRAGMA foreign_keys = OFF;');
  targetDb.exec('BEGIN;');
  try {
    targetDb.exec(`
      CREATE TABLE ad_media_assets_gif_tmp (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        storage_key TEXT NOT NULL UNIQUE,
        storage_provider TEXT NOT NULL DEFAULT 'local_fs' CHECK (storage_provider IN ('supabase_storage', 'local_fs', 'r2')),
        mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
        byte_size INTEGER NOT NULL,
        original_filename TEXT NOT NULL DEFAULT '',
        approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      INSERT INTO ad_media_assets_gif_tmp (
        id, user_id, storage_key, storage_provider, mime_type, byte_size, original_filename, approval_status, created_at
      )
      SELECT
        id, user_id, storage_key, storage_provider, mime_type, byte_size, original_filename, approval_status, created_at
      FROM ad_media_assets;

      DROP TABLE ad_media_assets;
      ALTER TABLE ad_media_assets_gif_tmp RENAME TO ad_media_assets;
      CREATE INDEX IF NOT EXISTS idx_ad_media_user ON ad_media_assets(user_id);
    `);
    targetDb.prepare("INSERT OR REPLACE INTO schema_migrations (key) VALUES ('ad_media_gif_v1')").run();
    targetDb.exec('COMMIT;');
  } catch (err) {
    targetDb.exec('ROLLBACK;');
    throw err;
  } finally {
    targetDb.exec('PRAGMA foreign_keys = ON;');
  }
}
