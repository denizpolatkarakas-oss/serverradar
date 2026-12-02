import crypto from 'node:crypto';
import {
  formatShortDateIstanbul,
  getIstanbulDateKey,
  getIstanbulIsoWeekKey,
  parseTimestampUtcMs,
} from '../shared/timezone.ts';
import { slugifyTr } from './auth.ts';
import { db } from './db.ts';
import { isSafeStorageKey } from './storage-shared.ts';
import type {
  AdMediaAssetRecord,
  AdOrderPaymentStatus,
  AdOrderStatus,
  AdPlacementRecord,
  AdPlacementSlotKey,
  AdProductKey,
  AdminAdOrderRecord,
  AdminAdProductRecord,
  AuthUserRecord,
  AuthUserWithHash,
  BankSettingsRecord,
  DataStore,
  EntityId,
  PublicAdProductRecord,
  ServerPackageTier,
  ServerSubmissionInput,
  SupportConversationMode,
  SupportConversationRecord,
  SupportConversationStatus,
  SupportMessageRecord,
  SupportMessageSenderType,
  SupportOverviewStats,
  UserAdOrderRecord,
} from './store-types.ts';
import { isSupabaseConfigured } from './supabase.ts';

const FIXED_AD_DURATION_DAYS = 7;
const WIDE_PACKAGE_SLOTS: AdPlacementSlotKey[] = ['desktop_left', 'desktop_right', 'desktop_top'];
const POPUP_AD_SLOTS: AdPlacementSlotKey[] = ['desktop_popup'];
const SLIDER_AD_SLOTS: AdPlacementSlotKey[] = [
  'home_slider_1',
  'home_slider_2',
  'home_slider_3',
  'home_slider_4',
  'home_slider_5',
];

function getIsoWeekKey(date: Date): string {
  return getIstanbulIsoWeekKey(date);
}

function expireEndedSqliteAds(): { expiredCampaigns: number; expiredPlacements: number } {
  const nowIso = new Date().toISOString();
  const campRes = db
    .prepare(
      `UPDATE advertising_campaigns
       SET status = 'expired', updated_at = ?
       WHERE status = 'active'
         AND ends_at IS NOT NULL
         AND datetime(ends_at) <= datetime(?)`
    )
    .run(nowIso, nowIso);

  const placeRes = db
    .prepare(
      `UPDATE ad_placements
       SET status = 'expired', is_active = 0, order_id = NULL, updated_at = ?
       WHERE (is_active = 1 OR status = 'active')
         AND ends_at IS NOT NULL
         AND datetime(ends_at) <= datetime(?)`
    )
    .run(nowIso, nowIso);

  // Expire active 7-day ad_orders whose broadcast window ended
  db.prepare(
    `UPDATE ad_orders
     SET order_status = 'expired', updated_at = ?
     WHERE order_status = 'active'
       AND ends_at IS NOT NULL
       AND datetime(ends_at) <= datetime(?)`
  ).run(nowIso, nowIso);

  // Expire unpaid reservation holds older than 24h
  db.prepare(
    `UPDATE ad_orders
     SET order_status = 'expired',
         payment_status = CASE WHEN payment_status = 'pending' THEN 'failed' ELSE payment_status END,
         rejection_reason = COALESCE(rejection_reason, '24 saat içinde ödeme doğrulaması tamamlanmadığı için rezervasyon süresi doldu.'),
         updated_at = ?
     WHERE payment_status = 'pending'
       AND order_status IN ('pending_payment', 'awaiting_approval')
       AND reservation_expires_at IS NOT NULL
       AND datetime(reservation_expires_at) <= datetime(?)`
  ).run(nowIso, nowIso);

  // Release/expire slot reservations whose window elapsed or whose order is no longer reserving/active
  db.prepare(
    `UPDATE ad_slot_reservations
     SET status = 'expired', updated_at = ?
     WHERE status IN ('reserved', 'active')
       AND (
         (expires_at IS NOT NULL AND datetime(expires_at) <= datetime(?))
         OR order_id IN (
           SELECT id FROM ad_orders WHERE order_status IN ('expired', 'rejected', 'cancelled')
         )
       )`
  ).run(nowIso, nowIso);

  // Auto-downgrade servers whose timed package expired
  db.prepare(
    `UPDATE servers
     SET package_tier = 'none',
         is_featured = 0,
         is_sponsored = 0,
         package_starts_at = NULL,
         package_ends_at = NULL,
         package_campaign_id = NULL
     WHERE package_tier != 'none'
       AND package_ends_at IS NOT NULL
       AND datetime(package_ends_at) <= datetime(?)`
  ).run(nowIso);

  return {
    expiredCampaigns: Number(campRes.changes || 0),
    expiredPlacements: Number(placeRes.changes || 0),
  };
}

function getSqliteOccupiedSlotKeys(): Set<string> {
  expireEndedSqliteAds();
  const nowIso = new Date().toISOString();
  const occupied = new Set<string>();

  const activePlacements = db
    .prepare(
      `SELECT slot_key FROM ad_placements
       WHERE is_active = 1
         AND status = 'active'
         AND (ends_at IS NULL OR datetime(ends_at) > datetime(?))`
    )
    .all(nowIso) as Array<{ slot_key: string }>;
  for (const row of activePlacements) {
    occupied.add(String(row.slot_key));
  }

  const activeReservations = db
    .prepare(
      `SELECT slot_key FROM ad_slot_reservations
       WHERE status IN ('reserved', 'active')
         AND (expires_at IS NULL OR datetime(expires_at) > datetime(?))`
    )
    .all(nowIso) as Array<{ slot_key: string }>;
  for (const row of activeReservations) {
    occupied.add(String(row.slot_key));
  }

  return occupied;
}

function computeProductAvailability(productKey: AdProductKey, occupied: Set<string>): boolean {
  if (productKey === 'wide_package') {
    return WIDE_PACKAGE_SLOTS.every((slot) => !occupied.has(slot));
  }
  if (productKey === 'popup_ad') {
    return POPUP_AD_SLOTS.every((slot) => !occupied.has(slot));
  }
  return SLIDER_AD_SLOTS.some((slot) => !occupied.has(slot));
}

function formatAdProductPublicSqlite(
  row: Record<string, unknown>,
  occupied: Set<string>
): PublicAdProductRecord {
  const productKey = String(row.product_key) as AdProductKey;
  const isActive = Boolean(row.is_active);
  const isAvailable = isActive && computeProductAvailability(productKey, occupied);
  return {
    id: Number(row.id),
    product_key: productKey,
    name: String(row.name || ''),
    description: String(row.description || ''),
    price_tl: Number(row.price_tl || 0),
    duration_days: FIXED_AD_DURATION_DAYS,
    is_active: isActive,
    is_available: isAvailable,
    availability_status: isAvailable ? 'Müsait' : 'Müsait Değil',
    sort_order: Number(row.sort_order || 0),
  };
}

function formatAdProductAdminSqlite(
  row: Record<string, unknown>,
  occupied: Set<string>
): AdminAdProductRecord {
  const pub = formatAdProductPublicSqlite(row, occupied);
  return {
    ...pub,
    slot_keys: parseJsonSafe<AdPlacementSlotKey[]>(row.slot_keys, []),
    updated_at: String(row.updated_at || ''),
  };
}

function formatUserAdOrderSqlite(row: Record<string, unknown>): UserAdOrderRecord {
  return {
    id: Number(row.id),
    order_code: String(row.order_code || ''),
    user_id: Number(row.user_id),
    product_id: Number(row.product_id),
    product_key: String(row.product_key) as AdProductKey,
    product_name_snapshot: String(row.product_name_snapshot || ''),
    server_name: String(row.server_name || ''),
    contact_name: String(row.contact_name || ''),
    contact_info: String(row.contact_info || ''),
    ad_title: String(row.ad_title || ''),
    ad_description: String(row.ad_description || ''),
    image_url: String(row.image_url || ''),
    image_asset_id: row.image_asset_id != null ? Number(row.image_asset_id) : null,
    target_url: String(row.target_url || ''),
    price_tl: Number(row.price_tl || 0),
    duration_days: FIXED_AD_DURATION_DAYS,
    payment_method: row.payment_method === 'eft' ? 'eft' : 'bank_transfer',
    sender_name: String(row.sender_name || ''),
    payment_status: String(row.payment_status || 'pending') as AdOrderPaymentStatus,
    order_status: String(row.order_status || 'pending_payment') as AdOrderStatus,
    reservation_expires_at: row.reservation_expires_at ? String(row.reservation_expires_at) : null,
    starts_at: row.starts_at ? String(row.starts_at) : null,
    ends_at: row.ends_at ? String(row.ends_at) : null,
    admin_note: row.admin_note ? String(row.admin_note) : null,
    rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatAdminAdOrderSqlite(row: Record<string, unknown>): AdminAdOrderRecord {
  return {
    ...formatUserAdOrderSqlite(row),
    allocated_slots: parseJsonSafe<AdPlacementSlotKey[]>(row.allocated_slots, []),
    payment_verified_by: row.payment_verified_by != null ? Number(row.payment_verified_by) : null,
    payment_verified_at: row.payment_verified_at ? String(row.payment_verified_at) : null,
    approved_by: row.approved_by != null ? Number(row.approved_by) : null,
    approved_at: row.approved_at ? String(row.approved_at) : null,
    user_username: row.user_username ? String(row.user_username) : undefined,
    user_email: row.user_email ? String(row.user_email) : undefined,
  };
}

function formatPlacementRowSqlite(row: Record<string, unknown>): AdPlacementRecord {
  const effectiveOrderId =
    row.order_id != null
      ? Number(row.order_id)
      : row.res_order_id != null
        ? Number(row.res_order_id)
        : null;
  return {
    id: Number(row.id),
    slot_key: String(row.slot_key) as AdPlacementSlotKey,
    name: String(row.name),
    device_type: row.device_type === 'mobile' ? 'mobile' : 'desktop',
    is_active: Boolean(row.is_active),
    campaign_id: row.campaign_id != null ? Number(row.campaign_id) : null,
    order_id: effectiveOrderId,
    title: String(row.title || ''),
    subtitle: String(row.subtitle || ''),
    image_url: String(row.image_url || ''),
    target_url: String(row.target_url || ''),
    starts_at: row.starts_at ? String(row.starts_at) : null,
    ends_at: row.ends_at ? String(row.ends_at) : null,
    popup_cooldown_hours: Number(row.popup_cooldown_hours || 12),
    status: (['active', 'inactive', 'expired'].includes(String(row.status))
      ? String(row.status)
      : 'inactive') as 'active' | 'inactive' | 'expired',
    updated_at: String(row.updated_at || ''),
    campaign_server_name: row.campaign_server_name ? String(row.campaign_server_name) : undefined,
    campaign_title: row.campaign_title ? String(row.campaign_title) : undefined,
    campaign_subtitle: row.campaign_subtitle ? String(row.campaign_subtitle) : undefined,
    campaign_image: row.campaign_image ? String(row.campaign_image) : undefined,
    campaign_target_url: row.campaign_target_url ? String(row.campaign_target_url) : undefined,
    order_code: row.order_code ? String(row.order_code) : undefined,
    order_server_name: row.order_server_name ? String(row.order_server_name) : undefined,
    order_username: row.order_username ? String(row.order_username) : undefined,
    order_contact_info: row.order_contact_info ? String(row.order_contact_info) : undefined,
    order_status: row.order_status ? (String(row.order_status) as AdOrderStatus) : undefined,
    order_payment_status: row.order_payment_status
      ? (String(row.order_payment_status) as AdOrderPaymentStatus)
      : undefined,
    reservation_status:
      row.reservation_status === 'reserved' || row.reservation_status === 'active'
        ? row.reservation_status
        : undefined,
    reservation_expires_at: row.reservation_expires_at ? String(row.reservation_expires_at) : null,
  };
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toPositiveIntOrNull(id: EntityId | null | undefined): number | null {
  if (id == null) return null;
  const num = Number(id);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function formatSupportConversationRowSqlite(
  row: Record<string, unknown>
): SupportConversationRecord {
  const rawMode = String(row.mode || 'ai');
  const mode: SupportConversationMode =
    rawMode === 'waiting_admin' || rawMode === 'human' || rawMode === 'closed'
      ? rawMode
      : 'ai';
  const status: SupportConversationStatus = row.status === 'closed' ? 'closed' : 'open';
  const rawLastSender = row.last_message_sender != null ? String(row.last_message_sender) : '';
  const lastMessageSender: SupportMessageSenderType | undefined =
    rawLastSender === 'user' ||
    rawLastSender === 'ai' ||
    rawLastSender === 'admin' ||
    rawLastSender === 'system'
      ? rawLastSender
      : undefined;

  return {
    id: Number(row.id),
    public_uuid: String(row.public_uuid),
    user_id: row.user_id != null ? Number(row.user_id) : null,
    guest_token_hash: row.guest_token_hash != null ? String(row.guest_token_hash) : null,
    visitor_name: String(row.visitor_name || 'Ziyaretçi'),
    visitor_email: row.visitor_email != null ? String(row.visitor_email) : null,
    visitor_hash: String(row.visitor_hash || ''),
    mode,
    status,
    assigned_admin_id: row.assigned_admin_id != null ? Number(row.assigned_admin_id) : null,
    handoff_reason: row.handoff_reason != null ? String(row.handoff_reason) : null,
    ai_summary: row.ai_summary != null ? String(row.ai_summary) : null,
    unread_for_admin: Number(row.unread_for_admin || 0),
    unread_for_user: Number(row.unread_for_user || 0),
    last_message_at: String(row.last_message_at || row.created_at || ''),
    closed_at: row.closed_at != null ? String(row.closed_at) : null,
    closed_by: row.closed_by != null ? Number(row.closed_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    ...(row.user_username != null ? { user_username: String(row.user_username) } : {}),
    ...(row.user_email != null ? { user_email: String(row.user_email) } : {}),
    ...(row.last_message_preview != null
      ? { last_message_preview: String(row.last_message_preview).slice(0, 180) }
      : {}),
    ...(lastMessageSender ? { last_message_sender: lastMessageSender } : {}),
    ...(row.message_count != null ? { message_count: Number(row.message_count) } : {}),
  };
}

function formatSupportMessageRowSqlite(row: Record<string, unknown>): SupportMessageRecord {
  const rawSender = String(row.sender_type || 'system');
  const sender_type: SupportMessageSenderType =
    rawSender === 'user' || rawSender === 'ai' || rawSender === 'admin'
      ? rawSender
      : 'system';
  return {
    id: Number(row.id),
    conversation_id: Number(row.conversation_id),
    sender_type,
    sender_user_id: row.sender_user_id != null ? Number(row.sender_user_id) : null,
    sender_label: String(row.sender_label || ''),
    content: String(row.content || ''),
    metadata: parseJsonSafe<Record<string, unknown>>(row.metadata, {}),
    created_at: String(row.created_at || ''),
  };
}

function resolveServerPackageTier(row: Record<string, unknown>): {
  tier: ServerPackageTier;
  isFeatured: boolean;
  isSponsored: boolean;
  startsAt: string | null;
  endsAt: string | null;
} {
  const rawTier = String(row.package_tier || '').trim();
  let tier: ServerPackageTier =
    rawTier === 'premium' || rawTier === 'featured' || rawTier === 'none'
      ? rawTier
      : Boolean(row.is_sponsored)
        ? 'premium'
        : Boolean(row.is_featured)
          ? 'featured'
          : 'none';

  let startsAt = row.package_starts_at ? String(row.package_starts_at) : null;
  let endsAt = row.package_ends_at ? String(row.package_ends_at) : null;

  if (tier !== 'none' && endsAt) {
    const endMs = parseTimestampUtcMs(endsAt);
    if (endMs !== null && endMs <= Date.now()) {
      tier = 'none';
      startsAt = null;
      endsAt = null;
    }
  }

  return {
    tier,
    isFeatured: tier === 'premium' || tier === 'featured',
    isSponsored: tier === 'premium',
    startsAt,
    endsAt,
  };
}

function tierToFlags(tier: ServerPackageTier): { isFeatured: number; isSponsored: number } {
  if (tier === 'premium') return { isFeatured: 1, isSponsored: 1 };
  if (tier === 'featured') return { isFeatured: 1, isSponsored: 0 };
  return { isFeatured: 0, isSponsored: 0 };
}

function applyServerPackageFromCampaignSqlite(
  campaign: {
    id: number;
    server_id: number | null;
    placement: string;
  },
  startsAt: string,
  endsAt: string
): void {
  if (!campaign.server_id) return;
  const tier: ServerPackageTier =
    campaign.placement === 'premium_spotlight' || campaign.placement === 'homepage_banner'
      ? 'premium'
      : campaign.placement === 'featured_grid'
        ? 'featured'
        : 'none';
  if (tier === 'none') return;
  const flags = tierToFlags(tier);
  db.prepare(`
    UPDATE servers
    SET package_tier = ?,
        is_featured = ?,
        is_sponsored = ?,
        package_starts_at = ?,
        package_ends_at = ?,
        package_campaign_id = ?
    WHERE id = ?
  `).run(tier, flags.isFeatured, flags.isSponsored, startsAt, endsAt, campaign.id, Number(campaign.server_id));
}

function clearServerPackageForCampaignSqlite(campaignId: number): void {
  db.prepare(`
    UPDATE servers
    SET package_tier = 'none',
        is_featured = 0,
        is_sponsored = 0,
        package_starts_at = NULL,
        package_ends_at = NULL,
        package_campaign_id = NULL
    WHERE package_campaign_id = ?
  `).run(campaignId);
}

function formatServerRow(row: Record<string, unknown>) {
  const resolved = resolveServerPackageTier(row);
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
    is_featured: resolved.isFeatured,
    is_sponsored: resolved.isSponsored,
    package_tier: resolved.tier,
    package_starts_at: resolved.startsAt,
    package_ends_at: resolved.endsAt,
    package_campaign_id: row.package_campaign_id != null ? Number(row.package_campaign_id) : null,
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
      expireEndedSqliteAds();
      const nowIso = new Date().toISOString();

      const activeStandartRows = db
        .prepare(
          `SELECT DISTINCT server_id
           FROM advertising_campaigns
           WHERE status = 'active'
             AND placement = 'listing_highlight'
             AND server_id IS NOT NULL
             AND (ends_at IS NULL OR datetime(ends_at) > datetime(?))`
        )
        .all(nowIso) as Array<{ server_id: number }>;
      const standartServerIds = new Set(activeStandartRows.map((r) => Number(r.server_id)));

      const attachStandard = (srv: ReturnType<typeof formatServerRow>) => ({
        ...srv,
        has_standard_package: srv.package_tier === 'none' && standartServerIds.has(Number(srv.id)),
      });

      const premium = db
        .prepare(
          "SELECT * FROM servers WHERE package_tier = 'premium' ORDER BY votes DESC, created_at DESC, id ASC LIMIT 24"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const featured = db
        .prepare(
          "SELECT * FROM servers WHERE package_tier = 'featured' ORDER BY votes DESC, created_at DESC, id ASC LIMIT 24"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const normalAll = db
        .prepare("SELECT * FROM servers WHERE package_tier = 'none' ORDER BY votes DESC, created_at DESC, id ASC")
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const normal = [...normalAll]
        .sort((a, b) => {
          const sa = a.has_standard_package ? 1 : 0;
          const sb = b.has_standard_package ? 1 : 0;
          if (sb !== sa) return sb - sa;
          if (b.votes !== a.votes) return b.votes - a.votes;
          const ct = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          if (ct !== 0) return ct;
          return Number(a.id) - Number(b.id);
        })
        .slice(0, 24);

      const recent = db
        .prepare("SELECT * FROM servers WHERE package_tier = 'none' ORDER BY created_at DESC, id DESC LIMIT 6")
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const upcoming = db
        .prepare(
          "SELECT * FROM servers WHERE package_tier = 'none' AND status = 'upcoming' ORDER BY opening_date ASC, id ASC LIMIT 6"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const popular = db
        .prepare(
          "SELECT * FROM servers WHERE package_tier = 'none' ORDER BY (detail_views + votes * 3) DESC, votes DESC, created_at DESC, id ASC LIMIT 6"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const categories = await this.listCategories();
      const banners = db
        .prepare(
          `SELECT c.*, COALESCE(c.package_name_snapshot, p.name) as package_name
           FROM advertising_campaigns c
           JOIN advertising_packages p ON p.id = c.package_id
           WHERE c.status = 'active'
             AND c.placement = 'homepage_banner'
             AND COALESCE(c.image_approval_status, 'approved') = 'approved'
             AND (c.ends_at IS NULL OR datetime(c.ends_at) > datetime(?))
           ORDER BY c.created_at DESC`
        )
        .all(nowIso)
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
        premium,
        featured,
        normal,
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
      expireEndedSqliteAds();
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

      const tierRankSql = "CASE package_tier WHEN 'premium' THEN 2 WHEN 'featured' THEN 1 ELSE 0 END";
      let orderBy = `${tierRankSql} DESC, votes DESC, created_at DESC`;
      if (sort === 'newest') orderBy = 'created_at DESC, id DESC';
      else if (sort === 'popular') orderBy = `(detail_views + votes * 3) DESC, ${tierRankSql} DESC, votes DESC`;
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
      expireEndedSqliteAds();
      const row = db.prepare('SELECT * FROM servers WHERE slug = ?').get(slug) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;

      const server = formatServerRow(row);
      const related = db
        .prepare(
          `SELECT * FROM servers
           WHERE id != ? AND server_type = ?
           ORDER BY CASE package_tier WHEN 'premium' THEN 2 WHEN 'featured' THEN 1 ELSE 0 END DESC, votes DESC
           LIMIT 3`
        )
        .all(server.id, server.server_type)
        .map((r) => formatServerRow(r as Record<string, unknown>));
      return { server, related };
    },

    async getServerById(id) {
      expireEndedSqliteAds();
      const idNum = Number(id);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const row = db.prepare('SELECT * FROM servers WHERE id = ?').get(idNum) as
        | Record<string, unknown>
        | undefined;
      return row ? formatServerRow(row) : null;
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
        .prepare(
          "SELECT * FROM advertising_packages WHERE is_active = 1 AND slug IN ('one-cikan', 'premium') ORDER BY sort_order ASC, id ASC"
        )
        .all()
        .map((p) => {
          const row = p as Record<string, unknown>;
          return {
            ...row,
            price_tl: Number(row.price_tl),
            duration_days: Math.max(1, Number(row.duration_days || 7)),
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

    async recordAdEvent({ campaign_id, event_type, visitor_hash, device_type, placement_slot }) {
      const campId = Number(campaign_id);
      if (!Number.isInteger(campId) || campId <= 0) return false;
      const exists = db.prepare('SELECT id FROM advertising_campaigns WHERE id = ?').get(campId);
      if (!exists) return false;
      const safeDevice = device_type === 'mobile' ? 'mobile' : 'desktop';
      db.prepare(
        'INSERT INTO advertisement_events (campaign_id, event_type, visitor_hash, device_type, placement_slot) VALUES (?, ?, ?, ?, ?)'
      ).run(campId, event_type, visitor_hash, safeDevice, placement_slot ?? null);
      return true;
    },

    async listUserSubmissions(userId) {
      expireEndedSqliteAds();
      const rows = db
        .prepare(
          `SELECT sub.*, srv.slug as server_slug, srv.package_tier as server_package_tier, srv.package_ends_at as server_package_ends_at
           FROM server_submissions sub
           LEFT JOIN servers srv ON srv.id = sub.approved_server_id
           WHERE sub.user_id = ?
           ORDER BY sub.created_at DESC`
        )
        .all(Number(userId)) as Array<Record<string, unknown>>;

      return rows.map((r) => ({
        ...formatSubmissionRow(r),
        server_slug: r.server_slug ? String(r.server_slug) : null,
        server_package_tier:
          r.server_package_tier === 'premium' ||
          r.server_package_tier === 'featured' ||
          r.server_package_tier === 'none'
            ? r.server_package_tier
            : 'none',
        server_package_ends_at: r.server_package_ends_at ? String(r.server_package_ends_at) : null,
      }));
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
      expireEndedSqliteAds();
      const uid = Number(userId);
      const rawCampaigns = db
        .prepare(
          `SELECT c.*,
                  COALESCE(c.package_name_snapshot, p.name) as package_name,
                  COALESCE(c.price_tl_snapshot, p.price_tl) as price_tl,
                  COALESCE(c.duration_days_snapshot, p.duration_days) as duration_days
           FROM advertising_campaigns c
           JOIN advertising_packages p ON p.id = c.package_id
           WHERE c.user_id = ?
           ORDER BY c.created_at DESC`
        )
        .all(uid) as Array<Record<string, unknown>>;

      const campIds = rawCampaigns.map((c) => Number(c.id));
      const eventsMap = new Map<
        number,
        Array<{ event_type: string; device_type: string; created_at: string }>
      >();
      if (campIds.length > 0) {
        const placeholders = campIds.map(() => '?').join(',');
        const evRows = db
          .prepare(
            `SELECT campaign_id, event_type, device_type, created_at
             FROM advertisement_events
             WHERE campaign_id IN (${placeholders})`
          )
          .all(...campIds) as Array<{
          campaign_id: number;
          event_type: string;
          device_type: string;
          created_at: string;
        }>;
        for (const ev of evRows) {
          const list = eventsMap.get(Number(ev.campaign_id)) || [];
          list.push(ev);
          eventsMap.set(Number(ev.campaign_id), list);
        }
      }

      const now = Date.now();
      const campaigns = rawCampaigns.map((row) => {
        const cid = Number(row.id);
        const evs = eventsMap.get(cid) || [];
        let impressions = 0;
        let clicks = 0;
        let desktopImpressions = 0;
        let mobileImpressions = 0;
        let desktopClicks = 0;
        let mobileClicks = 0;

        const dailyMap = new Map<
          string,
          { impressions: number; clicks: number; desktop_impressions: number; mobile_impressions: number }
        >();
        const weeklyMap = new Map<string, { impressions: number; clicks: number }>();

        for (const ev of evs) {
          const isMobile = ev.device_type === 'mobile';
          if (ev.event_type === 'impression') {
            impressions += 1;
            if (isMobile) mobileImpressions += 1;
            else desktopImpressions += 1;
          } else if (ev.event_type === 'click') {
            clicks += 1;
            if (isMobile) mobileClicks += 1;
            else desktopClicks += 1;
          }
          const ts = parseTimestampUtcMs(ev.created_at);
          if (ts !== null) {
            const dt = new Date(ts);
            const isoDay = getIstanbulDateKey(ts);
            const cur = dailyMap.get(isoDay) || {
              impressions: 0,
              clicks: 0,
              desktop_impressions: 0,
              mobile_impressions: 0,
            };
            if (ev.event_type === 'impression') {
              cur.impressions += 1;
              if (isMobile) cur.mobile_impressions += 1;
              else cur.desktop_impressions += 1;
            } else if (ev.event_type === 'click') {
              cur.clicks += 1;
            }
            dailyMap.set(isoDay, cur);

            const wk = getIsoWeekKey(dt);
            const curW = weeklyMap.get(wk) || { impressions: 0, clicks: 0 };
            if (ev.event_type === 'impression') curW.impressions += 1;
            else if (ev.event_type === 'click') curW.clicks += 1;
            weeklyMap.set(wk, curW);
          }
        }

        const daily_series = [];
        for (let i = 6; i >= 0; i -= 1) {
          const ts = now - i * 86400000;
          const isoDate = getIstanbulDateKey(ts);
          const label = formatShortDateIstanbul(ts);
          const val = dailyMap.get(isoDate) || {
            impressions: 0,
            clicks: 0,
            desktop_impressions: 0,
            mobile_impressions: 0,
          };
          daily_series.push({ date: isoDate, label, ...val });
        }

        const weekly_series = [...weeklyMap.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .slice(-4)
          .map(([week, val]) => ({ week, ...val }));

        return {
          ...row,
          price_tl: row.price_tl != null ? Number(row.price_tl) : undefined,
          duration_days: row.duration_days != null ? Number(row.duration_days) : undefined,
          is_demo: Boolean(row.is_demo),
          impressions,
          clicks,
          ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
          desktop_impressions: desktopImpressions,
          mobile_impressions: mobileImpressions,
          desktop_clicks: desktopClicks,
          mobile_clicks: mobileClicks,
          daily_series,
          weekly_series,
        };
      });

      const payments = db
        .prepare(
          `SELECT pay.*, COALESCE(cmp.package_name_snapshot, pkg.name) as package_name, cmp.server_name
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
        .prepare(
          "SELECT * FROM advertising_packages WHERE id = ? AND is_active = 1 AND slug IN ('one-cikan', 'premium')"
        )
        .get(Number(input.package_id)) as Record<string, unknown> | undefined;
      if (!pkg) return null;

      const safeDeviceTarget =
        input.device_target === 'desktop' || input.device_target === 'mobile'
          ? input.device_target
          : 'all';
      const hasUploadedAsset = input.image_asset_id != null && Number(input.image_asset_id) > 0;
      const isServerPackage =
        String(pkg.placement) === 'featured_grid' || String(pkg.placement) === 'premium_spotlight';
      const imageApprovalStatus = hasUploadedAsset ? 'pending' : isServerPackage ? 'approved' : 'pending';
      const durationDays = Math.max(1, Math.round(Number(pkg.duration_days || 7)));

      const campInfo = db
        .prepare(`
          INSERT INTO advertising_campaigns (
            user_id, package_id, server_id, server_name, placement, banner_title,
            banner_subtitle, banner_image, target_url, status, is_demo,
            image_asset_id, image_approval_status, device_target, placement_slot,
            package_name_snapshot, price_tl_snapshot, duration_days_snapshot
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 0, ?, ?, ?, ?, ?, ?, ?)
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
          input.target_url,
          hasUploadedAsset ? Number(input.image_asset_id) : null,
          imageApprovalStatus,
          safeDeviceTarget,
          input.placement_slot ?? null,
          String(pkg.name),
          Number(pkg.price_tl),
          durationDays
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
        String(input.reference_code || ''),
        input.sender_name
      );

      return { campaignId };
    },

    async cancelUserCampaign(userId, campaignId) {
      const uid = Number(userId);
      const cid = Number(campaignId);
      const camp = db
        .prepare('SELECT id, status FROM advertising_campaigns WHERE id = ? AND user_id = ?')
        .get(cid, uid) as { id: number; status: string } | undefined;
      if (!camp || camp.status !== 'pending_payment') return false;

      db.prepare(
        "UPDATE advertising_campaigns SET status = 'rejected', rejection_reason = 'Kullanıcı tarafından iptal edildi.', updated_at = datetime('now') WHERE id = ?"
      ).run(cid);
      db.prepare(
        "UPDATE payments SET status = 'cancelled', admin_note = 'Kullanıcı tarafından iptal edildi.' WHERE campaign_id = ? AND status = 'pending'"
      ).run(cid);
      return true;
    },

    async createAdMediaAsset(input) {
      const info = db
        .prepare(`
          INSERT INTO ad_media_assets (
            user_id, storage_key, storage_provider, mime_type, byte_size, original_filename, approval_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.user_id != null ? Number(input.user_id) : null,
          input.storage_key,
          input.storage_provider,
          input.mime_type,
          input.byte_size,
          input.original_filename,
          input.approval_status || 'pending'
        );
      return (await this.getAdMediaAssetById(Number(info.lastInsertRowid)))!;
    },

    async getAdMediaAssetByKey(storageKey) {
      const row = db
        .prepare('SELECT * FROM ad_media_assets WHERE storage_key = ?')
        .get(storageKey) as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        id: Number(row.id),
        user_id: row.user_id != null ? Number(row.user_id) : null,
        storage_key: String(row.storage_key),
        storage_provider: String(row.storage_provider) as AdMediaAssetRecord['storage_provider'],
        mime_type: String(row.mime_type) as AdMediaAssetRecord['mime_type'],
        byte_size: Number(row.byte_size),
        original_filename: String(row.original_filename || ''),
        approval_status: String(row.approval_status) as AdMediaAssetRecord['approval_status'],
        created_at: String(row.created_at),
      };
    },

    async getAdMediaAssetById(id) {
      const row = db
        .prepare('SELECT * FROM ad_media_assets WHERE id = ?')
        .get(Number(id)) as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        id: Number(row.id),
        user_id: row.user_id != null ? Number(row.user_id) : null,
        storage_key: String(row.storage_key),
        storage_provider: String(row.storage_provider) as AdMediaAssetRecord['storage_provider'],
        mime_type: String(row.mime_type) as AdMediaAssetRecord['mime_type'],
        byte_size: Number(row.byte_size),
        original_filename: String(row.original_filename || ''),
        approval_status: String(row.approval_status) as AdMediaAssetRecord['approval_status'],
        created_at: String(row.created_at),
      };
    },

    async getBankSettings(): Promise<BankSettingsRecord> {
      const row = db.prepare('SELECT * FROM bank_settings WHERE id = 1').get() as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        return {
          id: 1,
          bank_name: '',
          account_holder: '',
          iban: '',
          payment_description: '',
          instructions: '',
          updated_at: new Date().toISOString(),
        };
      }
      return {
        id: Number(row.id),
        bank_name: String(row.bank_name || ''),
        account_holder: String(row.account_holder || ''),
        iban: String(row.iban || ''),
        payment_description: String(row.payment_description || ''),
        instructions: String(row.instructions || ''),
        updated_at: String(row.updated_at || ''),
        updated_by: row.updated_by != null ? Number(row.updated_by) : null,
      };
    },

    async updateBankSettings(adminId, input): Promise<BankSettingsRecord> {
      db.prepare(`
        INSERT INTO bank_settings (id, bank_name, account_holder, iban, payment_description, instructions, updated_at, updated_by)
        VALUES (1, ?, ?, ?, ?, ?, datetime('now'), ?)
        ON CONFLICT(id) DO UPDATE SET
          bank_name = excluded.bank_name,
          account_holder = excluded.account_holder,
          iban = excluded.iban,
          payment_description = excluded.payment_description,
          instructions = excluded.instructions,
          updated_at = datetime('now'),
          updated_by = excluded.updated_by
      `).run(
        input.bank_name,
        input.account_holder,
        input.iban,
        input.payment_description,
        input.instructions,
        Number(adminId)
      );
      return this.getBankSettings();
    },

    async expireEndedAds() {
      return expireEndedSqliteAds();
    },

    async listPublicPlacements(deviceType = 'all') {
      expireEndedSqliteAds();
      const nowIso = new Date().toISOString();
      const where: string[] = [
        'p.is_active = 1',
        "p.status = 'active'",
        '(p.starts_at IS NULL OR datetime(p.starts_at) <= datetime(?))',
        '(p.ends_at IS NULL OR datetime(p.ends_at) > datetime(?))',
      ];
      const params: Array<string> = [nowIso, nowIso];
      if (deviceType === 'desktop' || deviceType === 'mobile') {
        where.push('p.device_type = ?');
        params.push(deviceType);
      }
      const rows = db
        .prepare(`
          SELECT p.*,
                 c.server_name as campaign_server_name,
                 c.banner_title as campaign_title,
                 c.banner_subtitle as campaign_subtitle,
                 c.banner_image as campaign_image,
                 c.target_url as campaign_target_url,
                 c.status as campaign_status,
                 c.image_approval_status as campaign_image_approval_status,
                 c.ends_at as campaign_ends_at
          FROM ad_placements p
          LEFT JOIN advertising_campaigns c ON c.id = p.campaign_id
          WHERE ${where.join(' AND ')}
          ORDER BY p.id ASC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      return rows
        .filter((r) => {
          if (r.campaign_id != null) {
            if (r.campaign_status !== 'active') return false;
            if (r.campaign_image_approval_status && r.campaign_image_approval_status !== 'approved') {
              return false;
            }
          }
          return true;
        })
        .map((r) => formatPlacementRowSqlite(r));
    },

    async listAdminPlacements() {
      expireEndedSqliteAds();
      const rows = db
        .prepare(`
          SELECT p.*,
                 c.server_name as campaign_server_name,
                 c.banner_title as campaign_title,
                 c.banner_subtitle as campaign_subtitle,
                 c.banner_image as campaign_image,
                 c.target_url as campaign_target_url,
                 res.order_id as res_order_id,
                 res.status as reservation_status,
                 res.expires_at as reservation_expires_at,
                 o.order_code as order_code,
                 o.server_name as order_server_name,
                 o.contact_info as order_contact_info,
                 o.order_status as order_status,
                 o.payment_status as order_payment_status,
                 u.username as order_username
          FROM ad_placements p
          LEFT JOIN advertising_campaigns c ON c.id = p.campaign_id
          LEFT JOIN ad_slot_reservations res
            ON res.slot_key = p.slot_key AND res.status IN ('reserved', 'active')
          LEFT JOIN ad_orders o ON o.id = COALESCE(p.order_id, res.order_id)
          LEFT JOIN users u ON u.id = o.user_id
          ORDER BY p.id ASC
        `)
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => formatPlacementRowSqlite(r));
    },

    async updateAdPlacement(slotOrId, input) {
      const isNumeric = Number.isInteger(Number(slotOrId)) && Number(slotOrId) > 0;
      const existing = (
        isNumeric
          ? db.prepare('SELECT * FROM ad_placements WHERE id = ?').get(Number(slotOrId))
          : db.prepare('SELECT * FROM ad_placements WHERE slot_key = ?').get(String(slotOrId))
      ) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const isActive =
        input.is_active !== undefined
          ? input.is_active
            ? 1
            : 0
          : input.status === 'active'
            ? 1
            : input.status === 'inactive' || input.status === 'expired'
              ? 0
              : Number(existing.is_active);
      const status: 'active' | 'inactive' | 'expired' = isActive
        ? 'active'
        : input.status === 'expired' ||
            (input.is_active === undefined && String(existing.status) === 'expired')
          ? 'expired'
          : 'inactive';
      const campaignId =
        input.campaign_id !== undefined ? input.campaign_id : (existing.campaign_id as number | null);
      const orderId =
        input.order_id !== undefined
          ? input.order_id
          : isActive
            ? (existing.order_id != null ? Number(existing.order_id) : null)
            : null;
      const title = input.title !== undefined ? input.title : String(existing.title || '');
      const subtitle = input.subtitle !== undefined ? input.subtitle : String(existing.subtitle || '');
      const imageUrl = input.image_url !== undefined ? input.image_url : String(existing.image_url || '');
      const targetUrl =
        input.target_url !== undefined ? input.target_url : String(existing.target_url || '');

      const existingIsActive = Boolean(existing.is_active) && String(existing.status) === 'active';
      const existingEndsAtMs = parseTimestampUtcMs(
        existing.ends_at != null ? String(existing.ends_at) : null
      );
      const existingStillValid =
        existingIsActive && (existingEndsAtMs === null || existingEndsAtMs > nowMs);

      let startsAt =
        input.starts_at !== undefined ? input.starts_at : (existing.starts_at as string | null);
      let endsAt = input.ends_at !== undefined ? input.ends_at : (existing.ends_at as string | null);

      if (isActive && input.starts_at === undefined && input.ends_at === undefined) {
        if (!existingStillValid) {
          startsAt = nowIso;
          endsAt = new Date(nowMs + SEVEN_DAYS_MS).toISOString();
        } else {
          startsAt = startsAt || nowIso;
          endsAt = endsAt || new Date(nowMs + SEVEN_DAYS_MS).toISOString();
        }
      }
      const cooldownHours =
        input.popup_cooldown_hours !== undefined
          ? Math.max(1, Number(input.popup_cooldown_hours))
          : Number(existing.popup_cooldown_hours || 12);
      const deviceType =
        input.device_type === 'desktop' || input.device_type === 'mobile'
          ? input.device_type
          : (String(existing.device_type) as 'desktop' | 'mobile');

      db.prepare(`
        UPDATE ad_placements
        SET is_active = ?, campaign_id = ?, order_id = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
            starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, status = ?, device_type = ?, updated_at = ?
        WHERE id = ?
      `).run(
        isActive,
        campaignId,
        orderId,
        title,
        subtitle,
        imageUrl,
        targetUrl,
        startsAt,
        endsAt,
        cooldownHours,
        status,
        deviceType,
        nowIso,
        Number(existing.id)
      );

      if (!isActive) {
        db.prepare(
          "UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE slot_key = ? AND status IN ('reserved', 'active')"
        ).run(nowIso, String(existing.slot_key));
      }

      if (isActive && imageUrl.startsWith('/api/ads/media/')) {
        const mediaKey = imageUrl.slice('/api/ads/media/'.length).split('?')[0];
        if (isSafeStorageKey(mediaKey)) {
          db.prepare(
            "UPDATE ad_media_assets SET approval_status = 'approved' WHERE storage_key = ?"
          ).run(mediaKey);
        }
      }

      const slotKey = String(existing.slot_key || '');
      const pairedMobileSlot =
        slotKey === 'desktop_top'
          ? 'mobile_top'
          : slotKey === 'desktop_popup'
            ? 'mobile_popup'
            : null;
      if (pairedMobileSlot) {
        db.prepare(`
          UPDATE ad_placements
          SET is_active = ?, campaign_id = ?, order_id = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
              starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, status = ?, updated_at = ?
          WHERE slot_key = ?
        `).run(
          isActive,
          campaignId,
          orderId,
          title,
          subtitle,
          imageUrl,
          targetUrl,
          startsAt,
          endsAt,
          cooldownHours,
          status,
          nowIso,
          pairedMobileSlot
        );
      }

      const updated = db
        .prepare(`
          SELECT p.*,
                 c.server_name as campaign_server_name,
                 c.banner_title as campaign_title,
                 c.banner_subtitle as campaign_subtitle,
                 c.banner_image as campaign_image,
                 c.target_url as campaign_target_url,
                 res.order_id as res_order_id,
                 res.status as reservation_status,
                 res.expires_at as reservation_expires_at,
                 o.order_code as order_code,
                 o.server_name as order_server_name,
                 o.contact_info as order_contact_info,
                 o.order_status as order_status,
                 o.payment_status as order_payment_status,
                 u.username as order_username
          FROM ad_placements p
          LEFT JOIN advertising_campaigns c ON c.id = p.campaign_id
          LEFT JOIN ad_slot_reservations res
            ON res.slot_key = p.slot_key AND res.status IN ('reserved', 'active')
          LEFT JOIN ad_orders o ON o.id = COALESCE(p.order_id, res.order_id)
          LEFT JOIN users u ON u.id = o.user_id
          WHERE p.id = ?
        `)
        .get(Number(existing.id)) as Record<string, unknown>;
      return formatPlacementRowSqlite(updated);
    },

    async getAdminAnalytics() {
      expireEndedSqliteAds();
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
      const adCounts = db
        .prepare(`
          SELECT
            SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as imps,
            SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicks,
            SUM(CASE WHEN event_type = 'impression' AND COALESCE(device_type, 'desktop') = 'desktop' THEN 1 ELSE 0 END) as desktopImps,
            SUM(CASE WHEN event_type = 'impression' AND device_type = 'mobile' THEN 1 ELSE 0 END) as mobileImps,
            SUM(CASE WHEN event_type = 'click' AND COALESCE(device_type, 'desktop') = 'desktop' THEN 1 ELSE 0 END) as desktopClicks,
            SUM(CASE WHEN event_type = 'click' AND device_type = 'mobile' THEN 1 ELSE 0 END) as mobileClicks
          FROM advertisement_events
        `)
        .get() as Record<string, number | null>;

      const adImpressions = Number(adCounts.imps || 0);
      const adClicks = Number(adCounts.clicks || 0);
      const desktopAdImpressions = Number(adCounts.desktopImps || 0);
      const mobileAdImpressions = Number(adCounts.mobileImps || 0);
      const desktopAdClicks = Number(adCounts.desktopClicks || 0);
      const mobileAdClicks = Number(adCounts.mobileClicks || 0);
      const ctrPercent = adImpressions > 0 ? Number(((adClicks / adImpressions) * 100).toFixed(2)) : 0;

      const dailyViewsMap = new Map<
        string,
        { visitors: Set<string>; pageViews: number; detailViews: number }
      >();
      const pvDailyRows = db
        .prepare(`
          SELECT visitor_hash, page_type, created_at
          FROM page_views
          WHERE datetime(created_at) >= datetime('now', '-14 days')
        `)
        .all() as Array<{ visitor_hash: string; page_type: string; created_at: string }>;

      for (const row of pvDailyRows) {
        const ts = parseTimestampUtcMs(row.created_at);
        if (ts === null) continue;
        const key = getIstanbulDateKey(ts);
        const cur = dailyViewsMap.get(key) || {
          visitors: new Set<string>(),
          pageViews: 0,
          detailViews: 0,
        };
        cur.visitors.add(String(row.visitor_hash));
        cur.pageViews += 1;
        if (row.page_type === 'server_detail') cur.detailViews += 1;
        dailyViewsMap.set(key, cur);
      }

      const adDailyMap = new Map<
        string,
        { impressions: number; clicks: number; desktopImpressions: number; mobileImpressions: number }
      >();
      const adDailyRows = db
        .prepare(`
          SELECT event_type, device_type, created_at
          FROM advertisement_events
          WHERE datetime(created_at) >= datetime('now', '-14 days')
        `)
        .all() as Array<{
        event_type: string;
        device_type: string | null;
        created_at: string;
      }>;

      for (const row of adDailyRows) {
        const ts = parseTimestampUtcMs(row.created_at);
        if (ts === null) continue;
        const key = getIstanbulDateKey(ts);
        const cur = adDailyMap.get(key) || {
          impressions: 0,
          clicks: 0,
          desktopImpressions: 0,
          mobileImpressions: 0,
        };
        const isMobile = row.device_type === 'mobile';
        if (row.event_type === 'impression') {
          cur.impressions += 1;
          if (isMobile) cur.mobileImpressions += 1;
          else cur.desktopImpressions += 1;
        } else if (row.event_type === 'click') {
          cur.clicks += 1;
        }
        adDailyMap.set(key, cur);
      }

      const dailySeries = [];
      for (let i = 13; i >= 0; i -= 1) {
        const ts = Date.now() - i * 86400000;
        const isoDate = getIstanbulDateKey(ts);
        const label = formatShortDateIstanbul(ts);
        const pv = dailyViewsMap.get(isoDate);
        const pvStats = pv
          ? { visitors: pv.visitors.size, pageViews: pv.pageViews, detailViews: pv.detailViews }
          : { visitors: 0, pageViews: 0, detailViews: 0 };
        const ad = adDailyMap.get(isoDate) || {
          impressions: 0,
          clicks: 0,
          desktopImpressions: 0,
          mobileImpressions: 0,
        };
        dailySeries.push({
          date: isoDate,
          label,
          visitors: pvStats.visitors,
          pageViews: pvStats.pageViews,
          detailViews: pvStats.detailViews,
          impressions: ad.impressions,
          clicks: ad.clicks,
          desktopImpressions: ad.desktopImpressions,
          mobileImpressions: ad.mobileImpressions,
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
                 SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END) as clicks,
                 SUM(CASE WHEN e.event_type = 'impression' AND COALESCE(e.device_type, 'desktop') = 'desktop' THEN 1 ELSE 0 END) as desktop_impressions,
                 SUM(CASE WHEN e.event_type = 'impression' AND e.device_type = 'mobile' THEN 1 ELSE 0 END) as mobile_impressions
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
            desktop_impressions: Number(row.desktop_impressions || 0),
            mobile_impressions: Number(row.mobile_impressions || 0),
            ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
          };
        });

      return {
        dailyVisitors: Number(dailyVisitors),
        weeklyVisitors: Number(weeklyVisitors),
        monthlyVisitors: Number(monthlyVisitors),
        totalPageViews: Number(totalPageViews),
        serverDetailViews: Number(serverDetailViews),
        adImpressions,
        adClicks,
        desktopAdImpressions,
        mobileAdImpressions,
        desktopAdClicks,
        mobileAdClicks,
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
      expireEndedSqliteAds();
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

      const tier: ServerPackageTier =
        input.package_tier === 'premium' || input.package_tier === 'featured' || input.package_tier === 'none'
          ? input.package_tier
          : input.is_sponsored
            ? 'premium'
            : input.is_featured
              ? 'featured'
              : 'none';
      const flags = tierToFlags(tier);
      const nowIso = new Date().toISOString();
      const durationDays =
        input.package_duration_days != null && Number(input.package_duration_days) > 0
          ? Math.round(Number(input.package_duration_days))
          : null;
      const packageStartsAt = tier !== 'none' ? nowIso : null;
      const packageEndsAt =
        tier === 'none'
          ? null
          : input.package_ends_at !== undefined
            ? input.package_ends_at
            : durationDays
              ? new Date(Date.now() + durationDays * 86400000).toISOString()
              : null;

      const info = db
        .prepare(`
          INSERT INTO servers (
            owner_id, category_id, name, slug, short_description, description, server_type,
            level_range, rates, opening_date, status, is_featured, is_sponsored,
            package_tier, package_starts_at, package_ends_at,
            cover_image, logo_variant, screenshots, website_url, discord_url, social_links, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', 0)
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
          flags.isFeatured,
          flags.isSponsored,
          tier,
          packageStartsAt,
          packageEndsAt,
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

      const currentTier = resolveServerPackageTier(existing).tier;
      let nextTier: ServerPackageTier = currentTier;
      if (input.package_tier === 'premium' || input.package_tier === 'featured' || input.package_tier === 'none') {
        nextTier = input.package_tier;
      } else if (input.is_sponsored !== undefined || input.is_featured !== undefined) {
        const nextSponsored =
          input.is_sponsored !== undefined ? Boolean(input.is_sponsored) : currentTier === 'premium';
        const nextFeatured =
          input.is_featured !== undefined ? Boolean(input.is_featured) : currentTier !== 'none';
        nextTier = nextSponsored ? 'premium' : nextFeatured ? 'featured' : 'none';
      }

      const flags = tierToFlags(nextTier);
      const nowIso = new Date().toISOString();
      let packageStartsAt = existing.package_starts_at ? String(existing.package_starts_at) : null;
      let packageEndsAt = existing.package_ends_at ? String(existing.package_ends_at) : null;
      let packageCampaignId = existing.package_campaign_id != null ? Number(existing.package_campaign_id) : null;

      if (nextTier === 'none') {
        packageStartsAt = null;
        packageEndsAt = null;
        packageCampaignId = null;
      } else if (input.package_duration_days != null && Number(input.package_duration_days) > 0) {
        const days = Math.round(Number(input.package_duration_days));
        packageStartsAt = nowIso;
        packageEndsAt = new Date(Date.now() + days * 86400000).toISOString();
      } else if (input.package_ends_at !== undefined) {
        packageStartsAt = packageStartsAt || nowIso;
        packageEndsAt = input.package_ends_at;
      } else if (nextTier !== currentTier) {
        packageStartsAt = nowIso;
      }

      const coverImage = String(input.cover_image ?? existing.cover_image);
      const websiteUrl = String(input.website_url ?? existing.website_url);
      const discordUrl = String(input.discord_url ?? existing.discord_url);
      const rates = input.rates ? JSON.stringify(input.rates) : String(existing.rates);

      db.prepare(`
        UPDATE servers
        SET name = ?, server_type = ?, level_range = ?, rates = ?, opening_date = ?, status = ?,
            short_description = ?, description = ?, is_featured = ?, is_sponsored = ?,
            package_tier = ?, package_starts_at = ?, package_ends_at = ?, package_campaign_id = ?,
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
        flags.isFeatured,
        flags.isSponsored,
        nextTier,
        packageStartsAt,
        packageEndsAt,
        packageCampaignId,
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
        .prepare(
          "SELECT * FROM advertising_packages WHERE slug IN ('one-cikan', 'premium') ORDER BY sort_order ASC, id ASC"
        )
        .all()
        .map((p) => {
          const row = p as Record<string, unknown>;
          return {
            ...row,
            price_tl: Number(row.price_tl),
            duration_days: Math.max(1, Number(row.duration_days || 7)),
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
      const durationDays =
        input.duration_days !== undefined
          ? Math.max(1, Math.min(3650, Math.round(Number(input.duration_days))))
          : Math.max(1, Number(existing.duration_days || 7));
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
        duration_days: Math.max(1, Number(updated.duration_days || 7)),
        features: parseJsonSafe<string[]>(updated.features, []),
        is_active: Boolean(updated.is_active),
      };
    },

    async listAdminCampaigns() {
      expireEndedSqliteAds();
      return db
        .prepare(
          `SELECT c.*,
                  COALESCE(c.package_name_snapshot, p.name) as package_name,
                  COALESCE(c.price_tl_snapshot, p.price_tl) as price_tl,
                  COALESCE(c.duration_days_snapshot, p.duration_days) as duration_days,
                  u.username,
                  (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'impression') as impressions,
                  (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'click') as clicks,
                  (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'impression' AND COALESCE(e.device_type, 'desktop') = 'desktop') as desktop_impressions,
                  (SELECT COUNT(*) FROM advertisement_events e WHERE e.campaign_id = c.id AND e.event_type = 'impression' AND e.device_type = 'mobile') as mobile_impressions
           FROM advertising_campaigns c
           JOIN advertising_packages p ON p.id = c.package_id
           LEFT JOIN users u ON u.id = c.user_id
           ORDER BY c.created_at DESC`
        )
        .all()
        .map((r) => {
          const row = r as Record<string, unknown>;
          const imps = Number(row.impressions || 0);
          const clicks = Number(row.clicks || 0);
          return {
            ...row,
            price_tl: row.price_tl != null ? Number(row.price_tl) : undefined,
            duration_days: row.duration_days != null ? Number(row.duration_days) : undefined,
            impressions: imps,
            clicks,
            desktop_impressions: Number(row.desktop_impressions || 0),
            mobile_impressions: Number(row.mobile_impressions || 0),
            ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
            is_demo: Boolean(row.is_demo),
          };
        });
    },

    async createAdminCampaign(adminId, input) {
      const pkg = db
        .prepare('SELECT * FROM advertising_packages WHERE id = ?')
        .get(Number(input.package_id)) as Record<string, unknown> | undefined;
      if (!pkg) return null;

      const safeDeviceTarget =
        input.device_target === 'desktop' || input.device_target === 'mobile'
          ? input.device_target
          : 'all';
      const durationDays = Math.max(1, Math.round(Number(pkg.duration_days || 7)));
      const nowIso = new Date().toISOString();
      const endsIso = new Date(Date.now() + durationDays * 86400000).toISOString();

      const info = db
        .prepare(`
          INSERT INTO advertising_campaigns (
            user_id, package_id, server_id, server_name, placement, banner_title,
            banner_subtitle, banner_image, target_url, status, starts_at, ends_at, is_demo,
            image_asset_id, image_approval_status, device_target, placement_slot,
            package_name_snapshot, price_tl_snapshot, duration_days_snapshot
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'approved', ?, ?, ?, ?, ?)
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
          nowIso,
          endsIso,
          input.image_asset_id ?? null,
          safeDeviceTarget,
          input.placement_slot ?? null,
          String(pkg.name),
          Number(pkg.price_tl),
          durationDays
        );

      return { id: Number(info.lastInsertRowid) };
    },

    async updateAdminCampaign(id, input) {
      const idNum = Number(id);
      const existing = db
        .prepare('SELECT * FROM advertising_campaigns WHERE id = ?')
        .get(idNum) as Record<string, unknown> | undefined;
      if (!existing) return false;

      const nextImgApproval = input.image_approval_status ?? String(existing.image_approval_status || 'approved');
      db.prepare(`
        UPDATE advertising_campaigns
        SET status = ?, banner_title = ?, banner_subtitle = ?, banner_image = ?, target_url = ?,
            image_approval_status = ?, image_rejection_reason = ?, rejection_reason = ?,
            device_target = ?, placement_slot = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        String(input.status ?? existing.status),
        String(input.banner_title ?? existing.banner_title).trim(),
        String(input.banner_subtitle ?? existing.banner_subtitle).trim(),
        String(input.banner_image ?? existing.banner_image),
        String(input.target_url ?? existing.target_url),
        nextImgApproval,
        input.image_rejection_reason !== undefined
          ? input.image_rejection_reason
          : (existing.image_rejection_reason as string | null),
        input.rejection_reason !== undefined
          ? input.rejection_reason
          : (existing.rejection_reason as string | null),
        String(input.device_target ?? existing.device_target ?? 'all'),
        input.placement_slot !== undefined
          ? input.placement_slot
          : (existing.placement_slot as string | null),
        idNum
      );

      if (existing.image_asset_id != null && input.image_approval_status) {
        db.prepare('UPDATE ad_media_assets SET approval_status = ? WHERE id = ?').run(
          nextImgApproval,
          Number(existing.image_asset_id)
        );
      }
      return true;
    },

    async reviewAdminCampaign(id, _adminId, action, reason) {
      const idNum = Number(id);
      const camp = db
        .prepare('SELECT * FROM advertising_campaigns WHERE id = ?')
        .get(idNum) as Record<string, unknown> | undefined;
      if (!camp) return { ok: false, error: 'Kampanya bulunamadı.' };

      const pkg = db
        .prepare('SELECT duration_days FROM advertising_packages WHERE id = ?')
        .get(Number(camp.package_id)) as { duration_days?: number } | undefined;
      const durationDays = Math.max(
        1,
        Math.round(Number(camp.duration_days_snapshot ?? pkg?.duration_days ?? 7))
      );
      const nowIso = new Date().toISOString();
      const endsIso = new Date(Date.now() + durationDays * 86400000).toISOString();

      if (action === 'approve' || action === 'activate') {
        const payRow = db
          .prepare('SELECT status FROM payments WHERE campaign_id = ? ORDER BY id DESC LIMIT 1')
          .get(idNum) as { status: string } | undefined;
        if (payRow && payRow.status !== 'approved') {
          return {
            ok: false,
            error: 'Ödeme onaylanmadan kampanya yayına alınamaz. Önce ödemeyi onaylayın.',
          };
        }

        const startsAt = camp.starts_at ? String(camp.starts_at) : nowIso;
        const existingEndMs = parseTimestampUtcMs(camp.ends_at ? String(camp.ends_at) : null);
        const endsAt =
          existingEndMs !== null && existingEndMs > Date.now()
            ? String(camp.ends_at)
            : endsIso;

        db.prepare(`
          UPDATE advertising_campaigns
          SET status = 'active',
              image_approval_status = 'approved',
              image_rejection_reason = NULL,
              rejection_reason = NULL,
              starts_at = ?,
              ends_at = ?,
              updated_at = ?
          WHERE id = ?
        `).run(startsAt, endsAt, nowIso, idNum);

        if (camp.image_asset_id != null) {
          db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE id = ?").run(
            Number(camp.image_asset_id)
          );
        }

        applyServerPackageFromCampaignSqlite(
          {
            id: idNum,
            server_id: camp.server_id != null ? Number(camp.server_id) : null,
            placement: String(camp.placement || ''),
          },
          startsAt,
          endsAt
        );
        return { ok: true };
      }

      if (action === 'pause') {
        db.prepare(
          "UPDATE advertising_campaigns SET status = 'paused', updated_at = ? WHERE id = ?"
        ).run(nowIso, idNum);
        clearServerPackageForCampaignSqlite(idNum);
        return { ok: true };
      }

      // action === 'reject'
      const cleanReason = reason?.trim() || 'Kampanya veya afiş görseli onaylanmadı.';
      db.prepare(`
        UPDATE advertising_campaigns
        SET status = 'rejected',
            image_approval_status = 'rejected',
            image_rejection_reason = ?,
            rejection_reason = ?,
            updated_at = ?
        WHERE id = ?
      `).run(cleanReason, cleanReason, nowIso, idNum);

      clearServerPackageForCampaignSqlite(idNum);

      if (camp.image_asset_id != null) {
        db.prepare("UPDATE ad_media_assets SET approval_status = 'rejected' WHERE id = ?").run(
          Number(camp.image_asset_id)
        );
      }
      return { ok: true };
    },

    async listAdminPayments() {
      return db
        .prepare(`
          SELECT pay.*, u.username, u.email as user_email,
                 COALESCE(cmp.package_name_snapshot, pkg.name) as package_name,
                 COALESCE(cmp.duration_days_snapshot, pkg.duration_days) as duration_days,
                 cmp.server_name, cmp.banner_image, cmp.image_approval_status, cmp.status as campaign_status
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
        const camp = db
          .prepare('SELECT id, server_id, placement, image_asset_id, duration_days_snapshot, package_id FROM advertising_campaigns WHERE id = ?')
          .get(Number(pay.campaign_id)) as {
            id: number;
            server_id: number | null;
            placement: string;
            image_asset_id: number | null;
            duration_days_snapshot: number | null;
            package_id: number;
          } | undefined;
        const pkg = db
          .prepare('SELECT duration_days FROM advertising_packages WHERE id = ?')
          .get(Number(camp?.package_id ?? pay.package_id)) as { duration_days?: number } | undefined;

        const durationDays = Math.max(
          1,
          Math.round(Number(camp?.duration_days_snapshot ?? pkg?.duration_days ?? 7))
        );
        const nowIso = new Date().toISOString();
        const endsIso = new Date(Date.now() + durationDays * 86400000).toISOString();

        db.prepare(`
          UPDATE payments
          SET status = 'approved', admin_note = ?, rejection_reason = NULL, verified_by = ?, verified_at = ?
          WHERE id = ?
        `).run(adminNote || 'Havale/EFT onaylandı', Number(adminId), nowIso, idNum);

        db.prepare(`
          UPDATE advertising_campaigns
          SET status = 'active',
              image_approval_status = 'approved',
              image_rejection_reason = NULL,
              rejection_reason = NULL,
              starts_at = ?,
              ends_at = ?,
              updated_at = ?
          WHERE id = ?
        `).run(nowIso, endsIso, nowIso, Number(pay.campaign_id));

        if (camp?.image_asset_id != null) {
          db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE id = ?").run(
            Number(camp.image_asset_id)
          );
        }

        if (camp) {
          applyServerPackageFromCampaignSqlite(camp, nowIso, endsIso);
        }

        return { ok: true };
      }

      if (action === 'cancel') {
        const cleanNote = adminNote || 'Ödeme iptal edildi.';
        db.prepare(`
          UPDATE payments
          SET status = 'cancelled', admin_note = ?, rejection_reason = ?, verified_by = ?, verified_at = datetime('now')
          WHERE id = ?
        `).run(cleanNote, cleanNote, Number(adminId), idNum);

        db.prepare(
          "UPDATE advertising_campaigns SET status = 'rejected', rejection_reason = ?, updated_at = datetime('now') WHERE id = ?"
        ).run(cleanNote, Number(pay.campaign_id));
        clearServerPackageForCampaignSqlite(Number(pay.campaign_id));
        return { ok: true };
      }

      const rejectReason = adminNote || 'Banka hesabında ödeme doğrulanamadı.';
      db.prepare(`
        UPDATE payments
        SET status = 'rejected', admin_note = ?, rejection_reason = ?, verified_by = ?, verified_at = datetime('now')
        WHERE id = ?
      `).run(rejectReason, rejectReason, Number(adminId), idNum);

      db.prepare(
        "UPDATE advertising_campaigns SET status = 'rejected', rejection_reason = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(rejectReason, Number(pay.campaign_id));
      clearServerPackageForCampaignSqlite(Number(pay.campaign_id));
      return { ok: true };
    },

    async listPublicAdProducts() {
      const occupied = getSqliteOccupiedSlotKeys();
      const rows = db
        .prepare('SELECT * FROM ad_products WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => formatAdProductPublicSqlite(r, occupied));
    },

    async listAdminAdProducts() {
      const occupied = getSqliteOccupiedSlotKeys();
      const rows = db
        .prepare('SELECT * FROM ad_products ORDER BY sort_order ASC, id ASC')
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => formatAdProductAdminSqlite(r, occupied));
    },

    async updateAdminAdProduct(keyOrId, input) {
      const idNum = toPositiveIntOrNull(keyOrId);
      const existing = (
        idNum
          ? db.prepare('SELECT * FROM ad_products WHERE id = ?').get(idNum)
          : db.prepare('SELECT * FROM ad_products WHERE product_key = ?').get(String(keyOrId))
      ) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const name = input.name !== undefined ? input.name.trim() : String(existing.name);
      const description =
        input.description !== undefined ? input.description.trim() : String(existing.description);
      const priceTl =
        input.price_tl !== undefined ? Math.max(0, Number(input.price_tl)) : Number(existing.price_tl);
      const isActive =
        input.is_active !== undefined ? (input.is_active ? 1 : 0) : Number(existing.is_active);
      const nowIso = new Date().toISOString();

      db.prepare(`
        UPDATE ad_products
        SET name = ?, description = ?, price_tl = ?, duration_days = 7, is_active = ?, updated_at = ?
        WHERE id = ?
      `).run(name, description, priceTl, isActive, nowIso, Number(existing.id));

      const updated = db
        .prepare('SELECT * FROM ad_products WHERE id = ?')
        .get(Number(existing.id)) as Record<string, unknown>;
      return formatAdProductAdminSqlite(updated, getSqliteOccupiedSlotKeys());
    },

    async createUserAdOrder(userId, input) {
      const userIdNum = toPositiveIntOrNull(userId);
      if (!userIdNum) {
        return { ok: false, code: 'NOT_FOUND', error: 'Kullanıcı bulunamadı.' };
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        expireEndedSqliteAds();

        const product = db
          .prepare('SELECT * FROM ad_products WHERE product_key = ?')
          .get(input.product_key) as Record<string, unknown> | undefined;
        if (!product) {
          db.exec('ROLLBACK;');
          return { ok: false, code: 'NOT_FOUND', error: 'Seçilen reklam ürünü bulunamadı.' };
        }
        if (!Boolean(product.is_active)) {
          db.exec('ROLLBACK;');
          return { ok: false, code: 'INACTIVE', error: 'Bu reklam ürünü şu anda satışa kapalıdır.' };
        }

        const occupied = getSqliteOccupiedSlotKeys();
        let allocatedSlots: AdPlacementSlotKey[] = [];

        if (input.product_key === 'wide_package') {
          if (!WIDE_PACKAGE_SLOTS.every((s) => !occupied.has(s))) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'CONFLICT',
              error: 'Geniş Reklam Alanı Paketi (Sol + Sağ + Üst) için alanlardan en az biri şu anda dolu veya rezerve edilmiş durumda.',
            };
          }
          allocatedSlots = [...WIDE_PACKAGE_SLOTS];
        } else if (input.product_key === 'popup_ad') {
          if (!POPUP_AD_SLOTS.every((s) => !occupied.has(s))) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'CONFLICT',
              error: 'Giriş Pop-up Reklamı alanı şu anda dolu veya rezerve edilmiş durumda.',
            };
          }
          allocatedSlots = [...POPUP_AD_SLOTS];
        } else {
          const freeSliders = SLIDER_AD_SLOTS.filter((s) => !occupied.has(s));
          if (freeSliders.length === 0) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'CONFLICT',
              error: 'Orta alan slider reklamlarının tamamı şu anda dolu veya rezerve edilmiş durumda.',
            };
          }
          allocatedSlots = [freeSliders[0]];
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const reservationExpiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
        const orderCode = `SR-AD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        const insOrder = db
          .prepare(`
            INSERT INTO ad_orders (
              order_code, user_id, product_id, product_key, product_name_snapshot,
              allocated_slots, server_name, contact_name, contact_info,
              ad_title, ad_description, image_url, image_asset_id, target_url,
              price_tl, duration_days, payment_method, sender_name,
              payment_status, order_status, reservation_expires_at,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 7, ?, ?, 'pending', 'pending_payment', ?, ?, ?)
          `)
          .run(
            orderCode,
            userIdNum,
            Number(product.id),
            input.product_key,
            String(product.name),
            JSON.stringify(allocatedSlots),
            input.server_name,
            input.contact_name,
            input.contact_info,
            input.ad_title,
            input.ad_description,
            input.image_url,
            input.image_asset_id,
            input.target_url,
            Number(product.price_tl),
            input.payment_method,
            input.sender_name,
            reservationExpiresAt,
            nowIso,
            nowIso
          );

        const orderId = Number(insOrder.lastInsertRowid);
        const insRes = db.prepare(`
          INSERT INTO ad_slot_reservations (order_id, slot_key, status, expires_at, created_at, updated_at)
          VALUES (?, ?, 'reserved', ?, ?, ?)
        `);

        for (const slotKey of allocatedSlots) {
          insRes.run(orderId, slotKey, reservationExpiresAt, nowIso, nowIso);
        }

        const createdRow = db
          .prepare('SELECT * FROM ad_orders WHERE id = ?')
          .get(orderId) as Record<string, unknown>;
        db.exec('COMMIT;');
        return { ok: true, order: formatUserAdOrderSqlite(createdRow) };
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore rollback error
        }
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('UNIQUE') || msg.includes('constraint')) {
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Seçilen reklam alanı eş zamanlı başka bir sipariş tarafından ayrıldı.',
          };
        }
        throw err;
      }
    },

    async listUserAdOrders(userId) {
      expireEndedSqliteAds();
      const userIdNum = toPositiveIntOrNull(userId);
      if (!userIdNum) return [];
      const rows = db
        .prepare('SELECT * FROM ad_orders WHERE user_id = ? ORDER BY created_at DESC, id DESC')
        .all(userIdNum) as Array<Record<string, unknown>>;
      return rows.map((r) => formatUserAdOrderSqlite(r));
    },

    async cancelUserAdOrder(userId, orderId) {
      expireEndedSqliteAds();
      const userIdNum = toPositiveIntOrNull(userId);
      const orderIdNum = toPositiveIntOrNull(orderId);
      if (!userIdNum || !orderIdNum) return false;

      const existing = db
        .prepare('SELECT * FROM ad_orders WHERE id = ? AND user_id = ?')
        .get(orderIdNum, userIdNum) as Record<string, unknown> | undefined;
      if (!existing) return false;

      const orderStatus = String(existing.order_status);
      const paymentStatus = String(existing.payment_status);
      if (
        paymentStatus !== 'pending' ||
        (orderStatus !== 'pending_payment' && orderStatus !== 'awaiting_approval')
      ) {
        return false;
      }

      const nowIso = new Date().toISOString();
      db.prepare(`
        UPDATE ad_orders
        SET order_status = 'cancelled',
            payment_status = 'cancelled',
            rejection_reason = 'Sipariş kullanıcı tarafından iptal edildi.',
            updated_at = ?
        WHERE id = ?
      `).run(nowIso, orderIdNum);

      db.prepare(`
        UPDATE ad_slot_reservations
        SET status = 'released', updated_at = ?
        WHERE order_id = ? AND status IN ('reserved', 'active')
      `).run(nowIso, orderIdNum);

      return true;
    },

    async listAdminAdOrders() {
      expireEndedSqliteAds();
      const rows = db
        .prepare(`
          SELECT o.*, u.username as user_username, u.email as user_email
          FROM ad_orders o
          LEFT JOIN users u ON u.id = o.user_id
          ORDER BY
            CASE o.order_status
              WHEN 'awaiting_approval' THEN 0
              WHEN 'pending_payment' THEN 1
              WHEN 'active' THEN 2
              WHEN 'paused' THEN 3
              ELSE 4
            END ASC,
            o.created_at DESC,
            o.id DESC
        `)
        .all() as Array<Record<string, unknown>>;
      return rows.map((r) => formatAdminAdOrderSqlite(r));
    },

    async reviewAdminAdOrder(orderId, adminId, action, opts) {
      expireEndedSqliteAds();
      const idNum = toPositiveIntOrNull(orderId);
      const adminIdNum = toPositiveIntOrNull(adminId);
      if (!idNum || !adminIdNum) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const existing = db
        .prepare('SELECT * FROM ad_orders WHERE id = ?')
        .get(idNum) as Record<string, unknown> | undefined;
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const allocatedSlots = parseJsonSafe<AdPlacementSlotKey[]>(existing.allocated_slots, []);

      if (action === 'confirm_payment') {
        const nextOrderStatus =
          String(existing.order_status) === 'pending_payment'
            ? 'awaiting_approval'
            : String(existing.order_status);
        db.prepare(`
          UPDATE ad_orders
          SET payment_status = 'paid',
              order_status = ?,
              payment_verified_by = ?,
              payment_verified_at = ?,
              admin_note = COALESCE(?, admin_note),
              updated_at = ?
          WHERE id = ?
        `).run(nextOrderStatus, adminIdNum, nowIso, opts?.admin_note ?? null, nowIso, idNum);

        const updated = db
          .prepare(
            'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
          )
          .get(idNum) as Record<string, unknown>;
        return { ok: true, order: formatAdminAdOrderSqlite(updated) };
      }

      if (action === 'approve_and_activate') {
        const willBePaid =
          String(existing.payment_status) === 'paid' || opts?.confirm_payment === true;
        if (!willBePaid) {
          return {
            ok: false,
            code: 'PAYMENT_REQUIRED',
            error:
              'Ödeme doğrulanmadan reklam siparişi yayına alınamaz. Önce ödemeyi onaylayın.',
          };
        }

        if (allocatedSlots.length === 0) {
          return {
            ok: false,
            code: 'INVALID',
            error: 'Bu siparişe atanmış reklam yerleşim alanı bulunamadı.',
          };
        }

        db.exec('BEGIN IMMEDIATE;');
        try {
          for (const slotKey of allocatedSlots) {
            const conflictingPlacement = db
              .prepare(
                `SELECT id, order_id FROM ad_placements
                 WHERE slot_key = ?
                   AND is_active = 1
                   AND status = 'active'
                   AND (ends_at IS NULL OR datetime(ends_at) > datetime(?))
                   AND (order_id IS NULL OR order_id != ?)`
              )
              .get(slotKey, nowIso, idNum) as { id: number; order_id: number | null } | undefined;

            const conflictingReservation = db
              .prepare(
                `SELECT id FROM ad_slot_reservations
                 WHERE slot_key = ?
                   AND order_id != ?
                   AND status IN ('reserved', 'active')
                   AND (expires_at IS NULL OR datetime(expires_at) > datetime(?))`
              )
              .get(slotKey, idNum, nowIso) as { id: number } | undefined;

            if (conflictingPlacement || conflictingReservation) {
              db.exec('ROLLBACK;');
              return {
                ok: false,
                code: 'CONFLICT',
                error: `Reklam alanı (${slotKey}) şu anda başka bir aktif reklam veya sipariş tarafından kullanılıyor.`,
              };
            }
          }

          const startsAt = nowIso;
          const endsAt = new Date(nowMs + FIXED_AD_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();

          db.prepare(`
            UPDATE ad_orders
            SET payment_status = 'paid',
                order_status = 'active',
                starts_at = ?,
                ends_at = ?,
                payment_verified_by = COALESCE(payment_verified_by, ?),
                payment_verified_at = COALESCE(payment_verified_at, ?),
                approved_by = ?,
                approved_at = ?,
                admin_note = COALESCE(?, admin_note),
                rejection_reason = NULL,
                updated_at = ?
            WHERE id = ?
          `).run(
            startsAt,
            endsAt,
            adminIdNum,
            nowIso,
            adminIdNum,
            nowIso,
            opts?.admin_note ?? null,
            nowIso,
            idNum
          );

          // Reset any previous reservations for this order and lock all allocated slots as 'active'
          db.prepare("UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE order_id = ?").run(
            nowIso,
            idNum
          );
          const insActiveRes = db.prepare(`
            INSERT INTO ad_slot_reservations (order_id, slot_key, status, expires_at, created_at, updated_at)
            VALUES (?, ?, 'active', ?, ?, ?)
          `);

          const updateSlotStmt = db.prepare(`
            UPDATE ad_placements
            SET is_active = 1,
                status = 'active',
                order_id = ?,
                campaign_id = NULL,
                title = ?,
                subtitle = ?,
                image_url = ?,
                target_url = ?,
                starts_at = ?,
                ends_at = ?,
                updated_at = ?
            WHERE slot_key = ?
          `);

          for (const slotKey of allocatedSlots) {
            insActiveRes.run(idNum, slotKey, endsAt, nowIso, nowIso);
            updateSlotStmt.run(
              idNum,
              String(existing.ad_title || ''),
              String(existing.ad_description || ''),
              String(existing.image_url || ''),
              String(existing.target_url || ''),
              startsAt,
              endsAt,
              nowIso,
              slotKey
            );

            const pairedMobile =
              slotKey === 'desktop_top'
                ? 'mobile_top'
                : slotKey === 'desktop_popup'
                  ? 'mobile_popup'
                  : null;
            if (pairedMobile) {
              updateSlotStmt.run(
                idNum,
                String(existing.ad_title || ''),
                String(existing.ad_description || ''),
                String(existing.image_url || ''),
                String(existing.target_url || ''),
                startsAt,
                endsAt,
                nowIso,
                pairedMobile
              );
            }
          }

          if (existing.image_asset_id != null) {
            db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE id = ?").run(
              Number(existing.image_asset_id)
            );
          }

          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // ignore
          }
          throw err;
        }

        const updated = db
          .prepare(
            'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
          )
          .get(idNum) as Record<string, unknown>;
        return { ok: true, order: formatAdminAdOrderSqlite(updated) };
      }

      if (action === 'pause') {
        db.prepare(`
          UPDATE ad_orders
          SET order_status = 'paused',
              admin_note = COALESCE(?, admin_note),
              updated_at = ?
          WHERE id = ?
        `).run(opts?.admin_note ?? null, nowIso, idNum);

        db.prepare(`
          UPDATE ad_placements
          SET is_active = 0, status = 'inactive', updated_at = ?
          WHERE order_id = ?
        `).run(nowIso, idNum);

        const updated = db
          .prepare(
            'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
          )
          .get(idNum) as Record<string, unknown>;
        return { ok: true, order: formatAdminAdOrderSqlite(updated) };
      }

      // reject, cancel, or fail_payment
      const nextOrderStatus: AdOrderStatus = action === 'cancel' ? 'cancelled' : 'rejected';
      const nextPaymentStatus: AdOrderPaymentStatus =
        action === 'fail_payment'
          ? 'failed'
          : action === 'cancel'
            ? String(existing.payment_status) === 'paid'
              ? 'paid'
              : 'cancelled'
            : String(existing.payment_status) === 'paid'
              ? 'paid'
              : 'rejected';
      const reason =
        opts?.reason?.trim() ||
        (action === 'fail_payment'
          ? 'Ödeme banka hesabında doğrulanamadı.'
          : action === 'cancel'
            ? 'Sipariş yönetici tarafından iptal edildi.'
            : 'Sipariş yönetici tarafından reddedildi.');

      db.prepare(`
        UPDATE ad_orders
        SET order_status = ?,
            payment_status = ?,
            rejection_reason = ?,
            admin_note = COALESCE(?, admin_note),
            updated_at = ?
        WHERE id = ?
      `).run(nextOrderStatus, nextPaymentStatus, reason, opts?.admin_note ?? null, nowIso, idNum);

      db.prepare(`
        UPDATE ad_slot_reservations
        SET status = 'released', updated_at = ?
        WHERE order_id = ? AND status IN ('reserved', 'active')
      `).run(nowIso, idNum);

      db.prepare(`
        UPDATE ad_placements
        SET is_active = 0, status = 'inactive', order_id = NULL, updated_at = ?
        WHERE order_id = ?
      `).run(nowIso, idNum);

      const updated = db
        .prepare(
          'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
        )
        .get(idNum) as Record<string, unknown>;
      return { ok: true, order: formatAdminAdOrderSqlite(updated) };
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

    async findOpenSupportConversation(filter) {
      const uid = toPositiveIntOrNull(filter.userId);
      const guestHash = filter.guestTokenHash?.trim() || null;

      if (uid) {
        const byUser = db
          .prepare(
            `SELECT c.*, u.username AS user_username, u.email AS user_email
             FROM support_conversations c
             LEFT JOIN users u ON u.id = c.user_id
             WHERE c.user_id = ? AND c.status = 'open'
             ORDER BY c.last_message_at DESC, c.id DESC
             LIMIT 1`
          )
          .get(uid) as Record<string, unknown> | undefined;
        if (byUser) return formatSupportConversationRowSqlite(byUser);
      }

      if (guestHash) {
        const byGuest = uid
          ? (db
              .prepare(
                `SELECT c.*, u.username AS user_username, u.email AS user_email
                 FROM support_conversations c
                 LEFT JOIN users u ON u.id = c.user_id
                 WHERE c.guest_token_hash = ? AND c.status = 'open' AND (c.user_id IS NULL OR c.user_id = ?)
                 ORDER BY c.last_message_at DESC, c.id DESC
                 LIMIT 1`
              )
              .get(guestHash, uid) as Record<string, unknown> | undefined)
          : (db
              .prepare(
                `SELECT c.*, u.username AS user_username, u.email AS user_email
                 FROM support_conversations c
                 LEFT JOIN users u ON u.id = c.user_id
                 WHERE c.guest_token_hash = ? AND c.status = 'open'
                 ORDER BY c.last_message_at DESC, c.id DESC
                 LIMIT 1`
              )
              .get(guestHash) as Record<string, unknown> | undefined);
        if (byGuest) return formatSupportConversationRowSqlite(byGuest);
      }

      return null;
    },

    async getSupportConversationByUuid(publicUuid) {
      const cleanUuid = String(publicUuid || '').trim();
      if (!cleanUuid) return null;
      const row = db
        .prepare(
          `SELECT c.*, u.username AS user_username, u.email AS user_email
           FROM support_conversations c
           LEFT JOIN users u ON u.id = c.user_id
           WHERE c.public_uuid = ?
           LIMIT 1`
        )
        .get(cleanUuid) as Record<string, unknown> | undefined;
      return row ? formatSupportConversationRowSqlite(row) : null;
    },

    async getSupportConversationById(id) {
      const idNum = toPositiveIntOrNull(id);
      if (!idNum) return null;
      const row = db
        .prepare(
          `SELECT c.*, u.username AS user_username, u.email AS user_email
           FROM support_conversations c
           LEFT JOIN users u ON u.id = c.user_id
           WHERE c.id = ?
           LIMIT 1`
        )
        .get(idNum) as Record<string, unknown> | undefined;
      return row ? formatSupportConversationRowSqlite(row) : null;
    },

    async createSupportConversation(input) {
      const nowIso = new Date().toISOString();
      const publicUuid = input.publicUuid?.trim() || crypto.randomUUID();
      const userId = toPositiveIntOrNull(input.userId);
      const guestTokenHash = input.guestTokenHash?.trim() || null;
      const visitorName = (input.visitorName || 'Ziyaretçi').trim() || 'Ziyaretçi';
      const visitorEmail = input.visitorEmail?.trim() || null;
      const visitorHash = input.visitorHash || '';
      const mode: SupportConversationMode = input.mode || 'ai';
      const status: SupportConversationStatus = mode === 'closed' ? 'closed' : 'open';

      const info = db
        .prepare(
          `INSERT INTO support_conversations (
            public_uuid, user_id, guest_token_hash, visitor_name, visitor_email, visitor_hash,
            mode, status, unread_for_admin, unread_for_user, last_message_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
        )
        .run(
          publicUuid,
          userId,
          guestTokenHash,
          visitorName,
          visitorEmail,
          visitorHash,
          mode,
          status,
          nowIso,
          nowIso,
          nowIso
        );

      const created = await this.getSupportConversationById(Number(info.lastInsertRowid));
      if (!created) {
        throw new Error('Destek görüşmesi oluşturulamadı.');
      }
      return created;
    },

    async listSupportMessages(conversationId, opts) {
      const convId = toPositiveIntOrNull(conversationId);
      if (!convId) return [];
      const limit = Math.min(Math.max(Number(opts?.limit ?? 200), 1), 500);
      const afterId = Number(opts?.afterId ?? 0);

      const rows =
        Number.isInteger(afterId) && afterId > 0
          ? (db
              .prepare(
                `SELECT * FROM support_messages
                 WHERE conversation_id = ? AND id > ?
                 ORDER BY id ASC
                 LIMIT ?`
              )
              .all(convId, afterId, limit) as Array<Record<string, unknown>>)
          : (db
              .prepare(
                `SELECT * FROM support_messages
                 WHERE conversation_id = ?
                 ORDER BY id ASC
                 LIMIT ?`
              )
              .all(convId, limit) as Array<Record<string, unknown>>);

      return rows.map(formatSupportMessageRowSqlite);
    },

    async addSupportMessage(input) {
      const convId = toPositiveIntOrNull(input.conversationId);
      if (!convId) throw new Error('Geçersiz destek görüşmesi.');

      const existing = await this.getSupportConversationById(convId);
      if (!existing) throw new Error('Destek görüşmesi bulunamadı.');

      const nowIso = new Date().toISOString();
      const senderUserId = toPositiveIntOrNull(input.senderUserId);
      const metadataJson = JSON.stringify(input.metadata ?? {});

      const msgInfo = db
        .prepare(
          `INSERT INTO support_messages (
            conversation_id, sender_type, sender_user_id, sender_label, content, metadata, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          convId,
          input.senderType,
          senderUserId,
          input.senderLabel,
          input.content,
          metadataJson,
          nowIso
        );

      const adminInc = input.senderType === 'user' ? 1 : 0;
      const userInc = input.senderType === 'ai' || input.senderType === 'admin' ? 1 : 0;

      db.prepare(
        `UPDATE support_conversations
         SET unread_for_admin = unread_for_admin + ?,
             unread_for_user = unread_for_user + ?,
             last_message_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(adminInc, userInc, nowIso, nowIso, convId);

      const msgRow = db
        .prepare('SELECT * FROM support_messages WHERE id = ? LIMIT 1')
        .get(Number(msgInfo.lastInsertRowid)) as Record<string, unknown> | undefined;
      const updatedConv = await this.getSupportConversationById(convId);

      if (!msgRow || !updatedConv) {
        throw new Error('Destek mesajı kaydedilemedi.');
      }

      return {
        message: formatSupportMessageRowSqlite(msgRow),
        conversation: updatedConv,
      };
    },

    async updateSupportConversation(id, patch) {
      const convId = toPositiveIntOrNull(id);
      if (!convId) return null;
      const existing = await this.getSupportConversationById(convId);
      if (!existing) return null;

      const nowIso = new Date().toISOString();
      const mode = patch.mode ?? existing.mode;
      const status = patch.status ?? existing.status;
      const assignedAdminId =
        patch.assignedAdminId !== undefined
          ? toPositiveIntOrNull(patch.assignedAdminId)
          : toPositiveIntOrNull(existing.assigned_admin_id);
      const handoffReason =
        patch.handoffReason !== undefined ? patch.handoffReason : existing.handoff_reason;
      const aiSummary = patch.aiSummary !== undefined ? patch.aiSummary : existing.ai_summary;
      const visitorName =
        patch.visitorName !== undefined ? patch.visitorName : existing.visitor_name;
      const visitorEmail =
        patch.visitorEmail !== undefined ? patch.visitorEmail : existing.visitor_email;
      const closedAt = patch.closedAt !== undefined ? patch.closedAt : existing.closed_at;
      const closedBy =
        patch.closedBy !== undefined
          ? toPositiveIntOrNull(patch.closedBy)
          : toPositiveIntOrNull(existing.closed_by);

      db.prepare(
        `UPDATE support_conversations
         SET mode = ?,
             status = ?,
             assigned_admin_id = ?,
             handoff_reason = ?,
             ai_summary = ?,
             visitor_name = ?,
             visitor_email = ?,
             closed_at = ?,
             closed_by = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        mode,
        status,
        assignedAdminId,
        handoffReason,
        aiSummary,
        visitorName,
        visitorEmail,
        closedAt,
        closedBy,
        nowIso,
        convId
      );

      return await this.getSupportConversationById(convId);
    },

    async markSupportConversationRead(id, audience) {
      const convId = toPositiveIntOrNull(id);
      if (!convId) return;
      const nowIso = new Date().toISOString();
      if (audience === 'admin') {
        db.prepare(
          'UPDATE support_conversations SET unread_for_admin = 0, updated_at = ? WHERE id = ?'
        ).run(nowIso, convId);
      } else {
        db.prepare(
          'UPDATE support_conversations SET unread_for_user = 0, updated_at = ? WHERE id = ?'
        ).run(nowIso, convId);
      }
    },

    async listAdminSupportConversations(filter) {
      const clauses: string[] = [];
      const params: Array<string | number> = [];

      if (filter?.status && filter.status !== 'all') {
        clauses.push('c.status = ?');
        params.push(filter.status);
      }
      if (filter?.mode && filter.mode !== 'all') {
        clauses.push('c.mode = ?');
        params.push(filter.mode);
      }

      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const limit = Math.min(Math.max(Number(filter?.limit ?? 100), 1), 300);

      const rows = db
        .prepare(
          `SELECT c.*,
             u.username AS user_username,
             u.email AS user_email,
             (SELECT m.content FROM support_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message_preview,
             (SELECT m.sender_type FROM support_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_message_sender,
             (SELECT COUNT(*) FROM support_messages m WHERE m.conversation_id = c.id) AS message_count
           FROM support_conversations c
           LEFT JOIN users u ON u.id = c.user_id
           ${whereSql}
           ORDER BY
             CASE
               WHEN c.mode = 'waiting_admin' THEN 0
               WHEN c.mode = 'human' THEN 1
               WHEN c.mode = 'ai' THEN 2
               ELSE 3
             END ASC,
             c.last_message_at DESC,
             c.id DESC
           LIMIT ?`
        )
        .all(...params, limit) as Array<Record<string, unknown>>;

      return rows.map(formatSupportConversationRowSqlite);
    },

    async getAdminSupportOverview(): Promise<SupportOverviewStats> {
      const row = db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN status = 'open' AND mode = 'waiting_admin' THEN 1 ELSE 0 END), 0) AS waiting_count,
             COALESCE(SUM(CASE WHEN status = 'open' AND mode = 'human' THEN 1 ELSE 0 END), 0) AS human_count,
             COALESCE(SUM(CASE WHEN status = 'open' AND mode = 'ai' THEN 1 ELSE 0 END), 0) AS ai_count,
             COALESCE(SUM(CASE WHEN status = 'closed' OR mode = 'closed' THEN 1 ELSE 0 END), 0) AS closed_count,
             COALESCE(SUM(CASE WHEN status = 'open' THEN unread_for_admin ELSE 0 END), 0) AS unread_total
           FROM support_conversations`
        )
        .get() as Record<string, unknown> | undefined;

      return {
        waitingCount: Number(row?.waiting_count || 0),
        humanCount: Number(row?.human_count || 0),
        aiCount: Number(row?.ai_count || 0),
        closedCount: Number(row?.closed_count || 0),
        unreadTotal: Number(row?.unread_total || 0),
      };
    },
  };
}
