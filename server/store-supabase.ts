import {
  formatShortDateIstanbul,
  getIstanbulDateKey,
  getIstanbulIsoWeekKey,
  getIstanbulMonthKey,
  parseTimestampUtcMs,
} from '../shared/timezone.ts';
import { slugifyTr } from './auth.ts';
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
import { getSupabaseServerClient, type SupabaseRuntimeEnv } from './supabase.ts';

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

function generateAdOrderCode(): string {
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  return (
    'SR-AD-' +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function isPgUniqueViolation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '23505') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('duplicate key') || msg.includes('unique constraint');
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toPositiveInt(id: EntityId): number | null {
  const num = Number(id);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function toUuidOrNull(id: EntityId | null | undefined): string | null {
  if (id == null) return null;
  const clean = String(id).trim();
  return clean.length > 0 ? clean : null;
}

interface PgErrorLike {
  message?: string;
  code?: string;
  details?: string;
  hint?: string;
}

function formatPgError(err: PgErrorLike, context: string, status?: number): string {
  const parts = [err.message, err.code ? `code=${err.code}` : '', err.details, err.hint, status ? `status=${status}` : '']
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
  return `Supabase (${context}): ${parts.join(' | ') || 'Bilinmeyen hata'}`;
}

function isSchemaNotMigratedError(err: PgErrorLike | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the') ||
    msg.includes('schema cache')
  );
}

function assertOk<T>(
  result: { data: T; error: PgErrorLike | null; status?: number },
  context: string
): T {
  if (result.error) {
    throw new Error(formatPgError(result.error, context, result.status));
  }
  return result.data;
}

function assertSingle(
  result: { data: unknown; error: PgErrorLike | null; status?: number },
  context: string
): Record<string, unknown> {
  if (result.error) {
    throw new Error(formatPgError(result.error, context, result.status));
  }
  if (!result.data || typeof result.data !== 'object') {
    throw new Error(`Supabase (${context}): Kayıt döndürülmedi.`);
  }
  return result.data as Record<string, unknown>;
}

function formatUserRow(row: Record<string, unknown>): AuthUserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    username: String(row.username),
    full_name: String(row.full_name),
    role: row.role === 'admin' ? 'admin' : 'user',
    discord_tag: row.discord_tag != null ? String(row.discord_tag) : null,
    status: row.status === 'suspended' ? 'suspended' : 'active',
    created_at: String(row.created_at),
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

function tierToFlags(tier: ServerPackageTier): { isFeatured: boolean; isSponsored: boolean } {
  if (tier === 'premium') return { isFeatured: true, isSponsored: true };
  if (tier === 'featured') return { isFeatured: true, isSponsored: false };
  return { isFeatured: false, isSponsored: false };
}

function formatServerRow(row: Record<string, unknown>) {
  const resolved = resolveServerPackageTier(row);
  return {
    id: Number(row.id),
    owner_id: row.owner_id != null ? String(row.owner_id) : null,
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

function formatSubmissionRow(
  row: Record<string, unknown>,
  userMeta?: { username?: string; email?: string }
) {
  return {
    id: Number(row.id),
    user_id: String(row.user_id),
    username: userMeta?.username ?? (row.username ? String(row.username) : undefined),
    user_email: userMeta?.email ?? (row.user_email ? String(row.user_email) : undefined),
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

function formatPackageRow(row: Record<string, unknown>) {
  return {
    ...row,
    id: Number(row.id),
    price_tl: Number(row.price_tl),
    duration_days: Math.max(1, Number(row.duration_days || 7)),
    features: parseJsonSafe<string[]>(row.features, []),
    is_active: Boolean(row.is_active),
    sort_order: Number(row.sort_order || 0),
  };
}

function computeSupabaseProductAvailability(
  productKey: AdProductKey,
  occupied: Set<string>
): boolean {
  if (productKey === 'wide_package') {
    return WIDE_PACKAGE_SLOTS.every((s) => !occupied.has(s));
  }
  if (productKey === 'popup_ad') {
    return POPUP_AD_SLOTS.every((s) => !occupied.has(s));
  }
  return SLIDER_AD_SLOTS.some((s) => !occupied.has(s));
}

function formatAdProductPublicSupabase(
  row: Record<string, unknown>,
  occupied: Set<string>
): PublicAdProductRecord {
  const productKey = String(row.product_key) as AdProductKey;
  const isActive = Boolean(row.is_active);
  const isAvailable = isActive && computeSupabaseProductAvailability(productKey, occupied);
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

function formatAdProductAdminSupabase(
  row: Record<string, unknown>,
  occupied: Set<string>
): AdminAdProductRecord {
  return {
    ...formatAdProductPublicSupabase(row, occupied),
    slot_keys: parseJsonSafe<AdPlacementSlotKey[]>(row.slot_keys, []),
    updated_at: String(row.updated_at || ''),
  };
}

function formatUserAdOrderSupabase(row: Record<string, unknown>): UserAdOrderRecord {
  return {
    id: Number(row.id),
    order_code: String(row.order_code || ''),
    user_id: String(row.user_id || ''),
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
    reservation_expires_at: row.reservation_expires_at != null ? String(row.reservation_expires_at) : null,
    starts_at: row.starts_at != null ? String(row.starts_at) : null,
    ends_at: row.ends_at != null ? String(row.ends_at) : null,
    admin_note: row.admin_note != null ? String(row.admin_note) : null,
    rejection_reason: row.rejection_reason != null ? String(row.rejection_reason) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatAdminAdOrderSupabase(
  row: Record<string, unknown>,
  userMeta?: { username?: string; email?: string }
): AdminAdOrderRecord {
  return {
    ...formatUserAdOrderSupabase(row),
    allocated_slots: parseJsonSafe<AdPlacementSlotKey[]>(row.allocated_slots, []),
    payment_verified_by: row.payment_verified_by != null ? String(row.payment_verified_by) : null,
    payment_verified_at: row.payment_verified_at != null ? String(row.payment_verified_at) : null,
    approved_by: row.approved_by != null ? String(row.approved_by) : null,
    approved_at: row.approved_at != null ? String(row.approved_at) : null,
    user_username: userMeta?.username,
    user_email: userMeta?.email,
  };
}

function formatPlacementRowSupabase(
  row: Record<string, unknown>,
  orderMeta?: {
    order_id?: number;
    order_code?: string;
    order_server_name?: string;
    order_username?: string;
    order_contact_info?: string;
    order_status?: AdOrderStatus;
    order_payment_status?: AdOrderPaymentStatus;
    reservation_status?: 'reserved' | 'active';
    reservation_expires_at?: string | null;
  }
): AdPlacementRecord {
  const campRel = row.advertising_campaigns as
    | {
        server_name?: string;
        banner_title?: string;
        banner_subtitle?: string;
        banner_image?: string;
        target_url?: string;
        status?: string;
        image_approval_status?: string;
      }
    | null
    | undefined;
  return {
    id: Number(row.id),
    slot_key: String(row.slot_key) as AdPlacementSlotKey,
    name: String(row.name || row.slot_key),
    device_type: row.device_type === 'mobile' ? 'mobile' : 'desktop',
    is_active: Boolean(row.is_active),
    campaign_id: row.campaign_id != null ? Number(row.campaign_id) : null,
    order_id:
      row.order_id != null
        ? Number(row.order_id)
        : orderMeta?.order_id != null
          ? orderMeta.order_id
          : null,
    title: String(row.title || ''),
    subtitle: String(row.subtitle || ''),
    image_url: String(row.image_url || ''),
    target_url: String(row.target_url || ''),
    starts_at: row.starts_at != null ? String(row.starts_at) : null,
    ends_at: row.ends_at != null ? String(row.ends_at) : null,
    popup_cooldown_hours: Number(row.popup_cooldown_hours || 12),
    status: (String(row.status || 'inactive') as AdPlacementRecord['status']),
    updated_at: String(row.updated_at || ''),
    campaign_server_name: campRel?.server_name ? String(campRel.server_name) : undefined,
    campaign_title: campRel?.banner_title ? String(campRel.banner_title) : undefined,
    campaign_subtitle: campRel?.banner_subtitle ? String(campRel.banner_subtitle) : undefined,
    campaign_image: campRel?.banner_image ? String(campRel.banner_image) : undefined,
    campaign_target_url: campRel?.target_url ? String(campRel.target_url) : undefined,
    order_code: orderMeta?.order_code,
    order_server_name: orderMeta?.order_server_name,
    order_username: orderMeta?.order_username,
    order_contact_info: orderMeta?.order_contact_info,
    order_status: orderMeta?.order_status,
    order_payment_status: orderMeta?.order_payment_status,
    reservation_status: orderMeta?.reservation_status,
    reservation_expires_at: orderMeta?.reservation_expires_at ?? null,
  };
}

function formatAdMediaAssetRow(row: Record<string, unknown>): AdMediaAssetRecord {
  return {
    id: Number(row.id),
    user_id: row.user_id != null ? String(row.user_id) : null,
    storage_key: String(row.storage_key),
    storage_provider: String(row.storage_provider) as AdMediaAssetRecord['storage_provider'],
    mime_type: String(row.mime_type) as AdMediaAssetRecord['mime_type'],
    byte_size: Number(row.byte_size),
    original_filename: String(row.original_filename || ''),
    approval_status: String(row.approval_status) as AdMediaAssetRecord['approval_status'],
    created_at: String(row.created_at),
  };
}

function formatSupportConversationRowSupabase(
  row: Record<string, unknown>,
  userMeta?: { username?: string; email?: string },
  extra?: {
    last_message_preview?: string;
    last_message_sender?: SupportMessageSenderType;
    message_count?: number;
  }
): SupportConversationRecord {
  const rawMode = String(row.mode || 'ai');
  const mode: SupportConversationMode =
    rawMode === 'waiting_admin' || rawMode === 'human' || rawMode === 'closed'
      ? rawMode
      : 'ai';
  const status: SupportConversationStatus = row.status === 'closed' ? 'closed' : 'open';

  return {
    id: Number(row.id),
    public_uuid: String(row.public_uuid),
    user_id: toUuidOrNull(row.user_id as EntityId | null | undefined),
    guest_token_hash: row.guest_token_hash != null ? String(row.guest_token_hash) : null,
    visitor_name: String(row.visitor_name || 'Ziyaretçi'),
    visitor_email: row.visitor_email != null ? String(row.visitor_email) : null,
    visitor_hash: String(row.visitor_hash || ''),
    mode,
    status,
    assigned_admin_id: toUuidOrNull(row.assigned_admin_id as EntityId | null | undefined),
    handoff_reason: row.handoff_reason != null ? String(row.handoff_reason) : null,
    ai_summary: row.ai_summary != null ? String(row.ai_summary) : null,
    unread_for_admin: Number(row.unread_for_admin || 0),
    unread_for_user: Number(row.unread_for_user || 0),
    last_message_at: String(row.last_message_at || row.created_at || ''),
    closed_at: row.closed_at != null ? String(row.closed_at) : null,
    closed_by: toUuidOrNull(row.closed_by as EntityId | null | undefined),
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    ...(userMeta?.username ? { user_username: userMeta.username } : {}),
    ...(userMeta?.email ? { user_email: userMeta.email } : {}),
    ...(extra?.last_message_preview != null
      ? { last_message_preview: extra.last_message_preview.slice(0, 180) }
      : {}),
    ...(extra?.last_message_sender ? { last_message_sender: extra.last_message_sender } : {}),
    ...(extra?.message_count != null ? { message_count: extra.message_count } : {}),
  };
}

function formatSupportMessageRowSupabase(row: Record<string, unknown>): SupportMessageRecord {
  const rawSender = String(row.sender_type || 'system');
  const sender_type: SupportMessageSenderType =
    rawSender === 'user' || rawSender === 'ai' || rawSender === 'admin'
      ? rawSender
      : 'system';
  return {
    id: Number(row.id),
    conversation_id: Number(row.conversation_id),
    sender_type,
    sender_user_id: toUuidOrNull(row.sender_user_id as EntityId | null | undefined),
    sender_label: String(row.sender_label || ''),
    content: String(row.content || ''),
    metadata: parseJsonSafe<Record<string, unknown>>(row.metadata, {}),
    created_at: String(row.created_at || ''),
  };
}

function getIsoWeekKey(date: Date): string {
  return getIstanbulIsoWeekKey(date);
}

export function createSupabaseStore(getEnv?: () => SupabaseRuntimeEnv): DataStore {
  const client = () => getSupabaseServerClient(getEnv?.());

  async function getUniqueSlug(baseName: string, table: 'servers' | 'categories'): Promise<string> {
    const supabase = client();
    const base = slugifyTr(baseName);
    let candidate = base;
    let counter = 2;
    while (true) {
      const res = await supabase
        .from(table)
        .select('id')
        .eq('slug', candidate)
        .maybeSingle();
      if (res.error) {
        throw new Error(`Supabase (slug:${table}): ${res.error.message}`);
      }
      if (!res.data) return candidate;
      candidate = `${base}-${counter}`;
      counter += 1;
    }
  }

  async function fetchUsersMap(
    userIds: string[]
  ): Promise<Map<string, { username: string; email: string }>> {
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    const map = new Map<string, { username: string; email: string }>();
    if (uniqueIds.length === 0) return map;

    const supabase = client();
    const data = assertOk(
      await supabase.from('users').select('id, username, email').in('id', uniqueIds),
      'usersMap'
    );
    for (const row of data || []) {
      map.set(String(row.id), {
        username: String(row.username),
        email: String(row.email),
      });
    }
    return map;
  }

  async function applyServerPackageFromCampaignSupabase(
    campaign: { id: number; server_id: number | null; placement: string },
    startsAt: string,
    endsAt: string
  ): Promise<void> {
    if (!campaign.server_id) return;
    const tier: ServerPackageTier =
      campaign.placement === 'premium_spotlight' || campaign.placement === 'homepage_banner'
        ? 'premium'
        : campaign.placement === 'featured_grid'
          ? 'featured'
          : 'none';
    if (tier === 'none') return;
    const flags = tierToFlags(tier);
    const supabase = client();
    const res = await supabase
      .from('servers')
      .update({
        package_tier: tier,
        is_featured: flags.isFeatured,
        is_sponsored: flags.isSponsored,
        package_starts_at: startsAt,
        package_ends_at: endsAt,
        package_campaign_id: campaign.id,
      })
      .eq('id', Number(campaign.server_id));
    if (isSchemaNotMigratedError(res.error)) {
      await supabase
        .from('servers')
        .update({
          is_featured: flags.isFeatured,
          is_sponsored: flags.isSponsored,
        })
        .eq('id', Number(campaign.server_id));
    }
  }

  async function clearServerPackageForCampaignSupabase(campaignId: number): Promise<void> {
    const supabase = client();
    const res = await supabase
      .from('servers')
      .update({
        package_tier: 'none',
        is_featured: false,
        is_sponsored: false,
        package_starts_at: null,
        package_ends_at: null,
        package_campaign_id: null,
      })
      .eq('package_campaign_id', campaignId);
    if (isSchemaNotMigratedError(res.error)) {
      return;
    }
  }

  async function expireEndedSupabaseAds(): Promise<{
    expiredCampaigns: number;
    expiredPlacements: number;
  }> {
    const supabase = client();
    const nowIso = new Date().toISOString();
    let campRes = await supabase
      .from('advertising_campaigns')
      .update({ status: 'expired', updated_at: nowIso })
      .eq('status', 'active')
      .not('ends_at', 'is', null)
      .lte('ends_at', nowIso)
      .select('id');
    if (isSchemaNotMigratedError(campRes.error)) {
      campRes = await supabase
        .from('advertising_campaigns')
        .update({ status: 'expired' })
        .eq('status', 'active')
        .not('ends_at', 'is', null)
        .lte('ends_at', nowIso)
        .select('id');
    }

    // Auto-downgrade servers whose package duration ended
    const srvExpRes = await supabase
      .from('servers')
      .update({
        package_tier: 'none',
        is_featured: false,
        is_sponsored: false,
        package_starts_at: null,
        package_ends_at: null,
        package_campaign_id: null,
      })
      .neq('package_tier', 'none')
      .not('package_ends_at', 'is', null)
      .lte('package_ends_at', nowIso);
    if (isSchemaNotMigratedError(srvExpRes.error)) {
      // Schema not migrated yet; formatServerRow still handles timestamps safely
    }

    let placeRes = await supabase
      .from('ad_placements')
      .update({ status: 'expired', is_active: false, order_id: null, updated_at: nowIso })
      .or('is_active.eq.true,status.eq.active')
      .not('ends_at', 'is', null)
      .lte('ends_at', nowIso)
      .select('id');
    if (isSchemaNotMigratedError(placeRes.error)) {
      placeRes = await supabase
        .from('ad_placements')
        .update({ status: 'expired', is_active: false, updated_at: nowIso })
        .or('is_active.eq.true,status.eq.active')
        .not('ends_at', 'is', null)
        .lte('ends_at', nowIso)
        .select('id');
    }

    // Expire active 7-day ad_orders and unpaid 24-hour reservation holds (graceful if not migrated)
    const expActiveOrders = await supabase
      .from('ad_orders')
      .update({ order_status: 'expired', updated_at: nowIso })
      .eq('order_status', 'active')
      .not('ends_at', 'is', null)
      .lte('ends_at', nowIso)
      .select('id');

    if (!isSchemaNotMigratedError(expActiveOrders.error)) {
      const expUnpaidRes = await supabase
        .from('ad_orders')
        .update({
          order_status: 'expired',
          payment_status: 'failed',
          rejection_reason:
            '24 saat içinde ödeme doğrulaması tamamlanmadığı için rezervasyon süresi doldu.',
          updated_at: nowIso,
        })
        .eq('payment_status', 'pending')
        .in('order_status', ['pending_payment', 'awaiting_approval'])
        .not('reservation_expires_at', 'is', null)
        .lte('reservation_expires_at', nowIso)
        .select('id');

      const expiredOrderIds = [
        ...((expActiveOrders.data || []) as Array<{ id: number }>).map((r) => Number(r.id)),
        ...((expUnpaidRes.data || []) as Array<{ id: number }>).map((r) => Number(r.id)),
      ];

      await supabase
        .from('ad_slot_reservations')
        .update({ status: 'expired', updated_at: nowIso })
        .in('status', ['reserved', 'active'])
        .not('expires_at', 'is', null)
        .lte('expires_at', nowIso);

      if (expiredOrderIds.length > 0) {
        await supabase
          .from('ad_slot_reservations')
          .update({ status: 'expired', updated_at: nowIso })
          .in('order_id', expiredOrderIds)
          .in('status', ['reserved', 'active']);
      }
    }

    return {
      expiredCampaigns: Array.isArray(campRes.data) ? campRes.data.length : 0,
      expiredPlacements: Array.isArray(placeRes.data) ? placeRes.data.length : 0,
    };
  }

  async function getSupabaseOccupiedSlotKeys(): Promise<Set<string>> {
    await expireEndedSupabaseAds();
    const supabase = client();
    const nowMs = Date.now();
    const occupied = new Set<string>();

    const placeRes = await supabase
      .from('ad_placements')
      .select('slot_key, ends_at')
      .eq('is_active', true)
      .eq('status', 'active');
    if (!placeRes.error && placeRes.data) {
      for (const r of placeRes.data as Array<Record<string, unknown>>) {
        const endsMs = parseTimestampUtcMs(r.ends_at != null ? String(r.ends_at) : null);
        if (endsMs === null || endsMs > nowMs) {
          occupied.add(String(r.slot_key));
        }
      }
    }

    const resvRes = await supabase
      .from('ad_slot_reservations')
      .select('slot_key, expires_at')
      .in('status', ['reserved', 'active']);
    if (!isSchemaNotMigratedError(resvRes.error) && !resvRes.error && resvRes.data) {
      for (const r of resvRes.data as Array<Record<string, unknown>>) {
        const expMs = parseTimestampUtcMs(r.expires_at != null ? String(r.expires_at) : null);
        if (expMs === null || expMs > nowMs) {
          occupied.add(String(r.slot_key));
        }
      }
    }

    return occupied;
  }

  async function enrichPlacementsWithOrdersSupabase(rows: Array<Record<string, unknown>>): Promise<AdPlacementRecord[]> {
    const supabase = client();
    const resvRes = await supabase
      .from('ad_slot_reservations')
      .select('slot_key, order_id, status, expires_at')
      .in('status', ['reserved', 'active']);

    if (isSchemaNotMigratedError(resvRes.error)) {
      return rows.map((r) => formatPlacementRowSupabase(r));
    }

    const resvBySlot = new Map<
      string,
      { order_id: number; status: 'reserved' | 'active'; expires_at: string | null }
    >();
    for (const rv of (resvRes.data || []) as Array<Record<string, unknown>>) {
      resvBySlot.set(String(rv.slot_key), {
        order_id: Number(rv.order_id),
        status: rv.status === 'active' ? 'active' : 'reserved',
        expires_at: rv.expires_at != null ? String(rv.expires_at) : null,
      });
    }

    const orderIds = new Set<number>();
    for (const r of rows) {
      if (r.order_id != null) orderIds.add(Number(r.order_id));
      const rv = resvBySlot.get(String(r.slot_key));
      if (rv) orderIds.add(rv.order_id);
    }

    const ordersById = new Map<number, Record<string, unknown>>();
    let usersMap = new Map<string, { username: string; email: string }>();
    if (orderIds.size > 0) {
      const ordRes = await supabase
        .from('ad_orders')
        .select('id, order_code, server_name, contact_info, order_status, payment_status, user_id')
        .in('id', [...orderIds]);
      if (!ordRes.error && ordRes.data) {
        const userIds: string[] = [];
        for (const o of ordRes.data as Array<Record<string, unknown>>) {
          ordersById.set(Number(o.id), o);
          if (o.user_id) userIds.push(String(o.user_id));
        }
        usersMap = await fetchUsersMap(userIds);
      }
    }

    return rows.map((r) => {
      const slotKey = String(r.slot_key);
      const rv = resvBySlot.get(slotKey);
      const oid = r.order_id != null ? Number(r.order_id) : rv?.order_id;
      const ord = oid != null ? ordersById.get(oid) : undefined;
      const uMeta = ord?.user_id ? usersMap.get(String(ord.user_id)) : undefined;
      return formatPlacementRowSupabase(r, {
        order_id: oid,
        order_code: ord?.order_code ? String(ord.order_code) : undefined,
        order_server_name: ord?.server_name ? String(ord.server_name) : undefined,
        order_username: uMeta?.username,
        order_contact_info: ord?.contact_info ? String(ord.contact_info) : undefined,
        order_status: ord?.order_status ? (String(ord.order_status) as AdOrderStatus) : undefined,
        order_payment_status: ord?.payment_status
          ? (String(ord.payment_status) as AdOrderPaymentStatus)
          : undefined,
        reservation_status: rv?.status,
        reservation_expires_at: rv?.expires_at ?? null,
      });
    });
  }

  return {
    mode: 'supabase',

    async getAdminCount() {
      const supabase = client();
      const res = await supabase
        .from('users')
        .select('id', { count: 'exact' })
        .eq('role', 'admin')
        .limit(1);
      if (res.error) throw new Error(formatPgError(res.error, 'getAdminCount', res.status));
      return res.count ?? 0;
    },

    async findUserById(id: EntityId) {
      const cleanId = String(id).trim();
      if (!cleanId) return null;
      const supabase = client();
      const data = assertOk(
        await supabase
          .from('users')
          .select('id, email, username, full_name, role, discord_tag, status, created_at')
          .eq('id', cleanId)
          .maybeSingle(),
        'findUserById'
      );
      return data ? formatUserRow(data as Record<string, unknown>) : null;
    },

    async findUserByEmailWithHash(email: string) {
      const supabase = client();
      const data = assertOk(
        await supabase
          .from('users')
          .select('id, email, username, full_name, password_hash, role, discord_tag, status, created_at')
          .eq('email', email)
          .maybeSingle(),
        'findUserByEmailWithHash'
      );
      if (!data) return null;
      const row = data as Record<string, unknown>;
      return {
        ...formatUserRow(row),
        password_hash: String(row.password_hash || ''),
      } satisfies AuthUserWithHash;
    },

    async findUserConflict(email: string, username: string) {
      const supabase = client();
      const [byEmail, byUsername] = await Promise.all([
        supabase.from('users').select('id').eq('email', email).limit(1).maybeSingle(),
        supabase.from('users').select('id').eq('username', username).limit(1).maybeSingle(),
      ]);
      if (byEmail.error) throw new Error(`Supabase (findUserConflict:email): ${byEmail.error.message}`);
      if (byUsername.error) {
        throw new Error(`Supabase (findUserConflict:username): ${byUsername.error.message}`);
      }
      return Boolean(byEmail.data || byUsername.data);
    },

    async createUser(input) {
      const supabase = client();
      const data = assertOk(
        await supabase
          .from('users')
          .insert({
            email: input.email,
            username: input.username,
            full_name: input.full_name,
            password_hash: input.password_hash,
            role: input.role,
            discord_tag: input.discord_tag ?? null,
            status: 'active',
          })
          .select('id, email, username, full_name, role, discord_tag, status, created_at')
          .single(),
        'createUser'
      );
      return formatUserRow(data as Record<string, unknown>);
    },

    async updateUserProfile(userId, input) {
      const supabase = client();
      const patch: Record<string, unknown> = {
        full_name: input.full_name,
        discord_tag: input.discord_tag,
      };
      if (input.password_hash) {
        patch.password_hash = input.password_hash;
      }
      const data = assertOk(
        await supabase
          .from('users')
          .update(patch)
          .eq('id', String(userId))
          .select('id, email, username, full_name, role, discord_tag, status, created_at')
          .single(),
        'updateUserProfile'
      );
      return formatUserRow(data as Record<string, unknown>);
    },

    async getUserPasswordHash(userId) {
      const supabase = client();
      const data = assertOk(
        await supabase.from('users').select('password_hash').eq('id', String(userId)).maybeSingle(),
        'getUserPasswordHash'
      );
      return data ? String(data.password_hash || '') : null;
    },

    async createPasswordReset(userId, tokenHash, expiresAt) {
      const supabase = client();
      assertOk(
        await supabase.from('password_resets').insert({
          user_id: String(userId),
          token_hash: tokenHash,
          expires_at: expiresAt,
          used: false,
        }),
        'createPasswordReset'
      );
    },

    async findLatestPasswordReset(userId, tokenHash) {
      const supabase = client();
      const data = assertOk(
        await supabase
          .from('password_resets')
          .select('id, expires_at, used')
          .eq('user_id', String(userId))
          .eq('token_hash', tokenHash)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle(),
        'findLatestPasswordReset'
      );
      if (!data) return null;
      return {
        id: Number(data.id),
        expires_at: String(data.expires_at),
        used: Boolean(data.used),
      };
    },

    async completePasswordReset(resetId, userId, passwordHash) {
      const supabase = client();
      assertOk(
        await supabase
          .from('users')
          .update({ password_hash: passwordHash })
          .eq('id', String(userId)),
        'completePasswordReset:user'
      );
      assertOk(
        await supabase
          .from('password_resets')
          .update({ used: true })
          .eq('id', Number(resetId)),
        'completePasswordReset:reset'
      );
    },

    async getHomeData() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const nowIso = new Date().toISOString();

      let allServersRes = await supabase
        .from('servers')
        .select('*')
        .order('votes', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true });
      if (allServersRes.error) {
        throw new Error(formatPgError(allServersRes.error, 'home:servers', allServersRes.status));
      }

      const [categoriesRows, bannersRows, announcementsRows, standartCampsRows] = await Promise.all([
        supabase
          .from('categories')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true }),
        supabase
          .from('advertising_campaigns')
          .select('*, advertising_packages(name)')
          .eq('status', 'active')
          .eq('placement', 'homepage_banner')
          .eq('image_approval_status', 'approved')
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
          .order('created_at', { ascending: false }),
        supabase
          .from('announcements')
          .select('*')
          .eq('is_active', true)
          .order('published_at', { ascending: false })
          .limit(4),
        supabase
          .from('advertising_campaigns')
          .select('server_id')
          .eq('status', 'active')
          .eq('placement', 'listing_highlight')
          .not('server_id', 'is', null)
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`),
      ]);

      let resolvedBannersRows = bannersRows;
      if (isSchemaNotMigratedError(resolvedBannersRows.error)) {
        resolvedBannersRows = await supabase
          .from('advertising_campaigns')
          .select('*, advertising_packages(name)')
          .eq('status', 'active')
          .eq('placement', 'homepage_banner')
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
          .order('created_at', { ascending: false });
      }

      const standartServerIds = new Set(
        (standartCampsRows.data || [])
          .map((r) => Number((r as Record<string, unknown>).server_id))
          .filter((id) => Number.isFinite(id) && id > 0)
      );

      const allServers = (allServersRes.data || []).map((r) => {
        const srv = formatServerRow(r as Record<string, unknown>);
        return {
          ...srv,
          has_standard_package: srv.package_tier === 'none' && standartServerIds.has(Number(srv.id)),
        };
      });

      const premium = allServers.filter((s) => s.package_tier === 'premium').slice(0, 24);
      const featured = allServers.filter((s) => s.package_tier === 'featured').slice(0, 24);
      const normalPool = allServers.filter((s) => s.package_tier === 'none');
      const normal = [...normalPool]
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
      const recent = [...normalPool]
        .sort((a, b) => {
          const dt = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          return dt !== 0 ? dt : Number(b.id) - Number(a.id);
        })
        .slice(0, 6);
      const upcoming = [...normalPool]
        .filter((s) => s.status === 'upcoming')
        .sort((a, b) => {
          const dt = new Date(a.opening_date).getTime() - new Date(b.opening_date).getTime();
          return dt !== 0 ? dt : Number(a.id) - Number(b.id);
        })
        .slice(0, 6);
      const popular = [...normalPool]
        .sort((a, b) => {
          const scoreA = a.detail_views + a.votes * 3;
          const scoreB = b.detail_views + b.votes * 3;
          if (scoreB !== scoreA) return scoreB - scoreA;
          if (b.votes !== a.votes) return b.votes - a.votes;
          return Number(a.id) - Number(b.id);
        })
        .slice(0, 6);

      const rawCategories = assertOk(categoriesRows, 'home:categories') || [];
      const rawBanners = assertOk(resolvedBannersRows, 'home:banners') || [];
      const rawAnnouncements = assertOk(announcementsRows, 'home:announcements') || [];

      const typeCountMap = new Map<string, number>();
      let activeServers = 0;
      let upcomingServers = 0;
      let demoCount = 0;
      let realCount = 0;

      for (const s of allServers) {
        typeCountMap.set(s.server_type, (typeCountMap.get(s.server_type) || 0) + 1);
        if (s.status === 'online') activeServers += 1;
        if (s.status === 'upcoming') upcomingServers += 1;
        if (s.is_demo) demoCount += 1;
        else realCount += 1;
      }

      const categories = rawCategories.map((c) => ({
        ...c,
        id: Number(c.id),
        sort_order: Number(c.sort_order || 0),
        server_count: typeCountMap.get(String(c.name)) || 0,
      }));

      const banners = rawBanners.map((b) => {
        const row = b as Record<string, unknown>;
        const pkgRel = row.advertising_packages as { name?: string } | null | undefined;
        const { advertising_packages: _omit, ...rest } = row;
        return {
          ...rest,
          id: Number(rest.id),
          package_id: Number(rest.package_id),
          server_id: rest.server_id != null ? Number(rest.server_id) : null,
          user_id: rest.user_id != null ? String(rest.user_id) : null,
          package_name: rest.package_name_snapshot
            ? String(rest.package_name_snapshot)
            : pkgRel?.name
              ? String(pkgRel.name)
              : undefined,
          is_demo: Boolean(rest.is_demo),
        };
      });

      const announcements = rawAnnouncements.map((a) => ({
        ...a,
        id: Number(a.id),
        is_active: Boolean(a.is_active),
      }));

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
          totalServers: allServers.length,
          activeServers,
          upcomingServers,
          totalCategories: categories.length,
          demoCount,
          realCount,
          backendMode: 'supabase',
          supabaseConfigured: true,
        },
      };
    },

    async listCategories() {
      const supabase = client();
      const [catRes, srvRes] = await Promise.all([
        supabase
          .from('categories')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true }),
        supabase.from('servers').select('server_type'),
      ]);
      const cats = assertOk(catRes, 'listCategories:categories') || [];
      const srvs = assertOk(srvRes, 'listCategories:servers') || [];
      const counts = new Map<string, number>();
      for (const s of srvs) {
        const key = String(s.server_type);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      return cats.map((c) => ({
        ...c,
        id: Number(c.id),
        sort_order: Number(c.sort_order || 0),
        server_count: counts.get(String(c.name)) || 0,
      }));
    },

    async listServers({ q, type, status, dateFilter, sort, page, limit }) {
      await expireEndedSupabaseAds();
      const supabase = client();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const applyFilters = (builder: any): any => {
        let query = builder;
        if (q) {
          const safeQ = q.replace(/[,().*%]/g, ' ').trim();
          if (safeQ) {
            const pattern = `%${safeQ}%`;
            query = query.or(
              `name.ilike.${pattern},short_description.ilike.${pattern},server_type.ilike.${pattern}`
            );
          }
        }
        if (type && type !== 'Tümü') {
          query = query.eq('server_type', type);
        }
        if (status && status !== 'all') {
          query = query.eq('status', status);
        }
        const now = Date.now();
        const minus1d = new Date(now - 86400000).toISOString();
        const nowIso = new Date(now).toISOString();
        if (dateFilter === 'this_week') {
          const plus7d = new Date(now + 7 * 86400000).toISOString();
          query = query.gte('opening_date', minus1d).lte('opening_date', plus7d);
        } else if (dateFilter === 'this_month') {
          const plus30d = new Date(now + 30 * 86400000).toISOString();
          query = query.gte('opening_date', minus1d).lte('opening_date', plus30d);
        } else if (dateFilter === 'opened') {
          query = query.lte('opening_date', nowIso);
        } else if (dateFilter === 'upcoming_only') {
          query = query.gt('opening_date', nowIso);
        }
        return query;
      };

      if (sort === 'popular') {
        const lightRows = (assertOk(
          await applyFilters(
            supabase.from('servers').select('id, detail_views, votes, is_featured, is_sponsored')
          ),
          'listServers:popular'
        ) || []) as Array<Record<string, unknown>>;

        const sorted = [...lightRows].sort((a, b) => {
          const scoreA = Number(a.detail_views || 0) + Number(a.votes || 0) * 3;
          const scoreB = Number(b.detail_views || 0) + Number(b.votes || 0) * 3;
          if (scoreB !== scoreA) return scoreB - scoreA;
          const rankA = a.is_sponsored ? 2 : a.is_featured ? 1 : 0;
          const rankB = b.is_sponsored ? 2 : b.is_featured ? 1 : 0;
          return rankB - rankA;
        });

        const total = sorted.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const safePage = Math.min(page, totalPages);
        const offset = (safePage - 1) * limit;
        const pageIds = sorted.slice(offset, offset + limit).map((r) => Number(r.id));

        if (pageIds.length === 0) {
          return {
            servers: [],
            pagination: { page: safePage, limit, total, totalPages },
          };
        }

        const fullRows =
          assertOk(
            await supabase.from('servers').select('*').in('id', pageIds),
            'listServers:popularRows'
          ) || [];
        const byId = new Map(
          fullRows.map((r) => [Number(r.id), formatServerRow(r as Record<string, unknown>)])
        );
        return {
          servers: pageIds
            .map((id) => byId.get(id))
            .filter((s): s is ReturnType<typeof formatServerRow> => Boolean(s)),
          pagination: { page: safePage, limit, total, totalPages },
        };
      }

      const countRes = await applyFilters(
        supabase.from('servers').select('id', { count: 'exact', head: true })
      );
      if (countRes.error) {
        throw new Error(`Supabase (listServers:count): ${countRes.error.message}`);
      }
      const total = countRes.count ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      let dataQuery = applyFilters(supabase.from('servers').select('*'));
      if (sort === 'newest') {
        dataQuery = dataQuery
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
      } else if (sort === 'opening_soon') {
        dataQuery = dataQuery.order('opening_date', { ascending: true });
      } else {
        dataQuery = dataQuery
          .order('is_sponsored', { ascending: false })
          .order('is_featured', { ascending: false })
          .order('votes', { ascending: false })
          .order('created_at', { ascending: false });
      }

      const rows = (assertOk(
        await dataQuery.range(offset, offset + limit - 1),
        'listServers:rows'
      ) || []) as Array<Record<string, unknown>>;

      return {
        servers: rows.map((r) => formatServerRow(r)),
        pagination: { page: safePage, limit, total, totalPages },
      };
    },

    async getServerBySlug(slug) {
      await expireEndedSupabaseAds();
      const supabase = client();
      const row = assertOk(
        await supabase.from('servers').select('*').eq('slug', slug).maybeSingle(),
        'getServerBySlug'
      );
      if (!row) return null;

      const server = formatServerRow(row as Record<string, unknown>);
      const relatedRows =
        assertOk(
          await supabase
            .from('servers')
            .select('*')
            .neq('id', Number(server.id))
            .eq('server_type', server.server_type)
            .order('is_sponsored', { ascending: false })
            .order('is_featured', { ascending: false })
            .order('votes', { ascending: false })
            .limit(3),
          'getServerBySlug:related'
        ) || [];

      return {
        server,
        related: relatedRows.map((r) => formatServerRow(r as Record<string, unknown>)),
      };
    },

    async getServerById(id) {
      await expireEndedSupabaseAds();
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const row = assertOk(
        await supabase.from('servers').select('*').eq('id', idNum).maybeSingle(),
        'getServerById'
      );
      return row ? formatServerRow(row as Record<string, unknown>) : null;
    },

    async voteServer(serverId) {
      const idNum = toPositiveInt(serverId);
      if (!idNum) return null;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('servers').select('id, votes').eq('id', idNum).maybeSingle(),
        'voteServer:get'
      );
      if (!existing) return null;

      const nextVotes = Number(existing.votes || 0) + 1;
      const updated = assertSingle(
        await supabase
          .from('servers')
          .update({ votes: nextVotes })
          .eq('id', idNum)
          .select('votes')
          .single(),
        'voteServer:update'
      );
      return { votes: Number(updated.votes) };
    },

    async listActivePackages() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('advertising_packages')
            .select('*')
            .eq('is_active', true)
            .in('slug', ['one-cikan', 'premium'])
            .order('sort_order', { ascending: true })
            .order('id', { ascending: true }),
          'listActivePackages'
        ) || [];
      return rows.map((r) => formatPackageRow(r as Record<string, unknown>));
    },

    async createContactMessage(input) {
      const supabase = client();
      assertOk(
        await supabase.from('contact_messages').insert({
          name: input.name,
          email: input.email,
          subject: input.subject,
          message: input.message,
        }),
        'createContactMessage'
      );
    },

    async recordPageView({ path, page_type, server_id, visitor_hash }) {
      const supabase = client();
      let srvId: number | null = null;
      if (server_id != null) {
        srvId = toPositiveInt(server_id);
        if (!srvId) return false;
        const existing = assertOk(
          await supabase.from('servers').select('id, detail_views').eq('id', srvId).maybeSingle(),
          'recordPageView:server'
        );
        if (!existing) return false;
        assertOk(
          await supabase
            .from('servers')
            .update({ detail_views: Number(existing.detail_views || 0) + 1 })
            .eq('id', srvId),
          'recordPageView:increment'
        );
      }

      assertOk(
        await supabase.from('page_views').insert({
          path,
          page_type,
          server_id: srvId,
          visitor_hash,
        }),
        'recordPageView:insert'
      );
      return true;
    },

    async recordAdEvent({ campaign_id, event_type, visitor_hash, device_type, placement_slot }) {
      const campId = toPositiveInt(campaign_id);
      if (!campId) return false;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('advertising_campaigns').select('id').eq('id', campId).maybeSingle(),
        'recordAdEvent:campaign'
      );
      if (!existing) return false;

      const safeDevice = device_type === 'mobile' ? 'mobile' : 'desktop';
      let insertRes = await supabase.from('advertisement_events').insert({
        campaign_id: campId,
        event_type,
        visitor_hash,
        device_type: safeDevice,
        placement_slot: placement_slot ?? null,
      });
      if (isSchemaNotMigratedError(insertRes.error)) {
        insertRes = await supabase.from('advertisement_events').insert({
          campaign_id: campId,
          event_type,
          visitor_hash,
        });
      }
      assertOk(insertRes, 'recordAdEvent:insert');
      return true;
    },

    async listUserSubmissions(userId) {
      await expireEndedSupabaseAds();
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('server_submissions')
            .select('*')
            .eq('user_id', String(userId))
            .order('created_at', { ascending: false }),
          'listUserSubmissions'
        ) || [];

      const approvedIds = rows
        .map((r) => (r.approved_server_id != null ? Number(r.approved_server_id) : null))
        .filter((id): id is number => id !== null && id > 0);
      const serversMap = new Map<number, ReturnType<typeof formatServerRow>>();
      if (approvedIds.length > 0) {
        const srvRows =
          assertOk(
            await supabase.from('servers').select('*').in('id', [...new Set(approvedIds)]),
            'listUserSubmissions:servers'
          ) || [];
        for (const srv of srvRows) {
          const formatted = formatServerRow(srv as Record<string, unknown>);
          serversMap.set(Number(formatted.id), formatted);
        }
      }

      return rows.map((r) => {
        const base = formatSubmissionRow(r as Record<string, unknown>);
        const srv = base.approved_server_id ? serversMap.get(Number(base.approved_server_id)) : undefined;
        return {
          ...base,
          server_slug: srv?.slug ?? null,
          server_package_tier: srv?.package_tier ?? 'none',
          server_package_ends_at: srv?.package_ends_at ?? null,
        };
      });
    },

    async createUserSubmission(userId, input: ServerSubmissionInput) {
      const supabase = client();
      const catRow = assertOk(
        await supabase.from('categories').select('id').eq('name', input.server_type).maybeSingle(),
        'createUserSubmission:cat'
      );
      const slug = await getUniqueSlug(input.name, 'servers');

      const created = assertOk(
        await supabase
          .from('server_submissions')
          .insert({
            user_id: String(userId),
            name: input.name,
            slug,
            category_id: catRow ? Number(catRow.id) : null,
            server_type: input.server_type,
            level_range: input.level_range,
            rates: input.rates,
            opening_date: input.opening_date,
            status: input.status,
            short_description: input.short_description,
            description: input.description,
            cover_image: input.cover_image,
            logo_variant: input.logo_variant,
            screenshots: input.screenshots,
            website_url: input.website_url,
            discord_url: input.discord_url,
            social_links: input.social_links,
            approval_status: 'pending',
          })
          .select('*')
          .single(),
        'createUserSubmission:insert'
      );
      return formatSubmissionRow(created as Record<string, unknown>);
    },

    async updateUserSubmission(subId, userId, input) {
      const idNum = toPositiveInt(subId);
      if (!idNum) return null;
      const supabase = client();
      const existing = assertOk(
        await supabase
          .from('server_submissions')
          .select('*')
          .eq('id', idNum)
          .eq('user_id', String(userId))
          .maybeSingle(),
        'updateUserSubmission:get'
      );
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
      const rates = input.rates ?? parseJsonSafe(existing.rates, { exp: '%100', drop: '%100', yang: '%100' });
      const nextApprovalStatus =
        existing.approval_status === 'rejected' ? 'pending' : String(existing.approval_status);
      const nowIso = new Date().toISOString();

      const updated = assertOk(
        await supabase
          .from('server_submissions')
          .update({
            name,
            server_type: serverType,
            level_range: levelRange,
            rates,
            opening_date: openingDate,
            status,
            short_description: shortDesc,
            description: desc,
            cover_image: coverImage,
            website_url: websiteUrl,
            discord_url: discordUrl,
            approval_status: nextApprovalStatus,
            updated_at: nowIso,
          })
          .eq('id', idNum)
          .eq('user_id', String(userId))
          .select('*')
          .single(),
        'updateUserSubmission:update'
      );

      if (existing.approved_server_id && nextApprovalStatus === 'approved') {
        assertOk(
          await supabase
            .from('servers')
            .update({
              name,
              server_type: serverType,
              level_range: levelRange,
              rates,
              opening_date: openingDate,
              status,
              short_description: shortDesc,
              description: desc,
              cover_image: coverImage,
              website_url: websiteUrl,
              discord_url: discordUrl,
            })
            .eq('id', Number(existing.approved_server_id))
            .eq('owner_id', String(userId)),
          'updateUserSubmission:syncServer'
        );
      }

      return formatSubmissionRow(updated as Record<string, unknown>);
    },

    async listUserCampaignsAndPayments(userId) {
      await expireEndedSupabaseAds();
      const supabase = client();
      const uid = String(userId);
      const [campRes, payRes] = await Promise.all([
        supabase
          .from('advertising_campaigns')
          .select('*, advertising_packages(name, price_tl)')
          .eq('user_id', uid)
          .order('created_at', { ascending: false }),
        supabase
          .from('payments')
          .select('*, advertising_packages(name), advertising_campaigns(server_name)')
          .eq('user_id', uid)
          .order('created_at', { ascending: false }),
      ]);

      const rawCampaigns = assertOk(campRes, 'listUserCampaigns:camps') || [];
      const rawPayments = assertOk(payRes, 'listUserCampaigns:payments') || [];

      const campIds = rawCampaigns.map((c) => Number(c.id));
      const eventsMap = new Map<
        number,
        Array<{ event_type: string; device_type: string; created_at: string }>
      >();
      if (campIds.length > 0) {
        let evRes: {
          data: Array<Record<string, unknown>> | null;
          error: PgErrorLike | null;
        } = await supabase
          .from('advertisement_events')
          .select('campaign_id, event_type, device_type, created_at')
          .in('campaign_id', campIds);
        if (isSchemaNotMigratedError(evRes.error)) {
          evRes = await supabase
            .from('advertisement_events')
            .select('campaign_id, event_type, created_at')
            .in('campaign_id', campIds);
        }
        const events = assertOk(evRes, 'listUserCampaigns:events') || [];
        for (const ev of events) {
          const cid = Number(ev.campaign_id);
          const list = eventsMap.get(cid) || [];
          list.push({
            event_type: String(ev.event_type),
            device_type: ev.device_type === 'mobile' ? 'mobile' : 'desktop',
            created_at: String(ev.created_at),
          });
          eventsMap.set(cid, list);
        }
      }

      const now = Date.now();
      const campaigns = rawCampaigns.map((c) => {
        const row = c as Record<string, unknown>;
        const pkgRel = row.advertising_packages as { name?: string; price_tl?: number } | null | undefined;
        const { advertising_packages: _omit, ...rest } = row;
        const cid = Number(rest.id);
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
          ...rest,
          id: cid,
          user_id: rest.user_id != null ? String(rest.user_id) : null,
          package_id: Number(rest.package_id),
          server_id: rest.server_id != null ? Number(rest.server_id) : null,
          package_name: rest.package_name_snapshot
            ? String(rest.package_name_snapshot)
            : pkgRel?.name
              ? String(pkgRel.name)
              : undefined,
          price_tl:
            rest.price_tl_snapshot != null
              ? Number(rest.price_tl_snapshot)
              : pkgRel?.price_tl != null
                ? Number(pkgRel.price_tl)
                : undefined,
          duration_days:
            rest.duration_days_snapshot != null ? Number(rest.duration_days_snapshot) : undefined,
          impressions,
          clicks,
          ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
          desktop_impressions: desktopImpressions,
          mobile_impressions: mobileImpressions,
          desktop_clicks: desktopClicks,
          mobile_clicks: mobileClicks,
          daily_series,
          weekly_series,
          is_demo: Boolean(rest.is_demo),
        };
      });

      const payments = rawPayments.map((p) => {
        const row = p as Record<string, unknown>;
        const pkgRel = row.advertising_packages as { name?: string } | null | undefined;
        const cmpRel = row.advertising_campaigns as
          | { server_name?: string; package_name_snapshot?: string; duration_days_snapshot?: number }
          | null
          | undefined;
        const { advertising_packages: _p, advertising_campaigns: _c, ...rest } = row;
        return {
          ...rest,
          id: Number(rest.id),
          campaign_id: Number(rest.campaign_id),
          user_id: String(rest.user_id),
          package_id: Number(rest.package_id),
          amount_tl: Number(rest.amount_tl),
          package_name: cmpRel?.package_name_snapshot
            ? String(cmpRel.package_name_snapshot)
            : pkgRel?.name
              ? String(pkgRel.name)
              : undefined,
          duration_days:
            cmpRel?.duration_days_snapshot != null ? Number(cmpRel.duration_days_snapshot) : undefined,
          server_name: cmpRel?.server_name ? String(cmpRel.server_name) : undefined,
        };
      });

      return { campaigns, payments };
    },

    async createUserCampaignAndPayment(userId, input) {
      const pkgId = toPositiveInt(input.package_id);
      if (!pkgId) return null;
      const supabase = client();
      const pkg = assertOk(
        await supabase
          .from('advertising_packages')
          .select('*')
          .eq('id', pkgId)
          .eq('is_active', true)
          .in('slug', ['one-cikan', 'premium'])
          .maybeSingle(),
        'createUserCampaign:pkg'
      );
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
      const srvId = input.server_id != null ? toPositiveInt(input.server_id) : null;

      const insertPayload: Record<string, unknown> = {
        user_id: String(userId),
        package_id: pkgId,
        server_id: srvId,
        server_name: input.server_name,
        placement: String(pkg.placement),
        banner_title: input.banner_title,
        banner_subtitle: input.banner_subtitle,
        banner_image: input.banner_image,
        target_url: input.target_url,
        status: 'pending_payment',
        is_demo: false,
        image_asset_id: hasUploadedAsset ? Number(input.image_asset_id) : null,
        image_approval_status: imageApprovalStatus,
        device_target: safeDeviceTarget,
        placement_slot: input.placement_slot ?? null,
        package_name_snapshot: String(pkg.name),
        price_tl_snapshot: Number(pkg.price_tl),
        duration_days_snapshot: durationDays,
      };

      let campRes = await supabase
        .from('advertising_campaigns')
        .insert(insertPayload)
        .select('id')
        .single();
      if (isSchemaNotMigratedError(campRes.error)) {
        const {
          package_name_snapshot: _pn,
          price_tl_snapshot: _pt,
          duration_days_snapshot: _dd,
          ...fallbackPayload
        } = insertPayload;
        campRes = await supabase
          .from('advertising_campaigns')
          .insert(fallbackPayload)
          .select('id')
          .single();
      }
      const camp = assertSingle(campRes, 'createUserCampaign:camp');

      const campaignId = Number(camp.id);
      assertOk(
        await supabase.from('payments').insert({
          campaign_id: campaignId,
          user_id: String(userId),
          package_id: pkgId,
          amount_tl: Number(pkg.price_tl),
          currency: 'TRY',
          payment_method: input.payment_method,
          reference_code: String(input.reference_code || ''),
          sender_name: input.sender_name,
          status: 'pending',
        }),
        'createUserCampaign:payment'
      );

      return { campaignId };
    },

    async cancelUserCampaign(userId, campaignId) {
      const cid = toPositiveInt(campaignId);
      if (!cid) return false;
      const supabase = client();
      const camp = assertOk(
        await supabase
          .from('advertising_campaigns')
          .select('id, status')
          .eq('id', cid)
          .eq('user_id', String(userId))
          .maybeSingle(),
        'cancelUserCampaign:get'
      );
      if (!camp || camp.status !== 'pending_payment') return false;

      const nowIso = new Date().toISOString();
      assertOk(
        await supabase
          .from('advertising_campaigns')
          .update({
            status: 'rejected',
            rejection_reason: 'Kullanıcı tarafından iptal edildi.',
            updated_at: nowIso,
          })
          .eq('id', cid),
        'cancelUserCampaign:camp'
      );
      assertOk(
        await supabase
          .from('payments')
          .update({
            status: 'cancelled',
            admin_note: 'Kullanıcı tarafından iptal edildi.',
          })
          .eq('campaign_id', cid)
          .eq('status', 'pending'),
        'cancelUserCampaign:payment'
      );
      return true;
    },

    async createAdMediaAsset(input) {
      const supabase = client();
      const created = assertSingle(
        await supabase
          .from('ad_media_assets')
          .insert({
            user_id: input.user_id != null ? String(input.user_id) : null,
            storage_key: input.storage_key,
            storage_provider: input.storage_provider,
            mime_type: input.mime_type,
            byte_size: input.byte_size,
            original_filename: input.original_filename,
            approval_status: input.approval_status || 'pending',
          })
          .select('*')
          .single(),
        'createAdMediaAsset'
      );
      return formatAdMediaAssetRow(created);
    },

    async getAdMediaAssetByKey(storageKey) {
      const supabase = client();
      const row = assertOk(
        await supabase
          .from('ad_media_assets')
          .select('*')
          .eq('storage_key', storageKey)
          .maybeSingle(),
        'getAdMediaAssetByKey'
      );
      return row ? formatAdMediaAssetRow(row as Record<string, unknown>) : null;
    },

    async getAdMediaAssetById(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const row = assertOk(
        await supabase.from('ad_media_assets').select('*').eq('id', idNum).maybeSingle(),
        'getAdMediaAssetById'
      );
      return row ? formatAdMediaAssetRow(row as Record<string, unknown>) : null;
    },

    async getBankSettings(): Promise<BankSettingsRecord> {
      const supabase = client();
      const res = await supabase.from('bank_settings').select('*').eq('id', 1).maybeSingle();
      if (isSchemaNotMigratedError(res.error)) {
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
      const row = assertOk(res, 'getBankSettings');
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
        updated_by: row.updated_by != null ? String(row.updated_by) : null,
      };
    },

    async updateBankSettings(adminId, input): Promise<BankSettingsRecord> {
      const supabase = client();
      const nowIso = new Date().toISOString();
      const row = assertSingle(
        await supabase
          .from('bank_settings')
          .upsert({
            id: 1,
            bank_name: input.bank_name,
            account_holder: input.account_holder,
            iban: input.iban,
            payment_description: input.payment_description,
            instructions: input.instructions,
            updated_at: nowIso,
            updated_by: String(adminId),
          })
          .select('*')
          .single(),
        'updateBankSettings'
      );
      return {
        id: Number(row.id),
        bank_name: String(row.bank_name || ''),
        account_holder: String(row.account_holder || ''),
        iban: String(row.iban || ''),
        payment_description: String(row.payment_description || ''),
        instructions: String(row.instructions || ''),
        updated_at: String(row.updated_at || ''),
        updated_by: row.updated_by != null ? String(row.updated_by) : null,
      };
    },

    async expireEndedAds() {
      return expireEndedSupabaseAds();
    },

    async listPublicPlacements(deviceType = 'all') {
      await expireEndedSupabaseAds();
      const supabase = client();
      const nowMs = Date.now();
      let query = supabase
        .from('ad_placements')
        .select(
          '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url, status, image_approval_status)'
        )
        .eq('is_active', true)
        .eq('status', 'active')
        .order('id', { ascending: true });

      if (deviceType === 'desktop' || deviceType === 'mobile') {
        query = query.eq('device_type', deviceType);
      }

      const res = await query;
      if (isSchemaNotMigratedError(res.error)) {
        return [];
      }
      const rows = assertOk(res, 'listPublicPlacements') || [];
      return rows
        .filter((raw) => {
          const r = raw as Record<string, unknown>;
          const startsAtMs = parseTimestampUtcMs(
            r.starts_at != null ? String(r.starts_at) : null
          );
          if (startsAtMs !== null && startsAtMs > nowMs) return false;
          const endsAtMs = parseTimestampUtcMs(r.ends_at != null ? String(r.ends_at) : null);
          if (endsAtMs !== null && endsAtMs <= nowMs) return false;

          if (r.campaign_id != null) {
            const cmp = r.advertising_campaigns as
              | { status?: string; image_approval_status?: string }
              | null
              | undefined;
            if (!cmp || cmp.status !== 'active') return false;
            if (cmp.image_approval_status && cmp.image_approval_status !== 'approved') return false;
          }
          return true;
        })
        .map((r) => formatPlacementRowSupabase(r as Record<string, unknown>));
    },

    async listAdminPlacements() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const selectCols =
        '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url)';
      const res = await supabase
        .from('ad_placements')
        .select(selectCols)
        .order('id', { ascending: true });
      if (isSchemaNotMigratedError(res.error)) {
        return [];
      }
      let rows = assertOk(res, 'listAdminPlacements') || [];
      const existingKeys = new Set(rows.map((r) => String((r as Record<string, unknown>).slot_key)));
      const sliderDefaults = [
        { slot_key: 'home_slider_1', name: 'Ana Sayfa Slider – 1. Görsel' },
        { slot_key: 'home_slider_2', name: 'Ana Sayfa Slider – 2. Görsel' },
        { slot_key: 'home_slider_3', name: 'Ana Sayfa Slider – 3. Görsel' },
        { slot_key: 'home_slider_4', name: 'Ana Sayfa Slider – 4. Görsel' },
        { slot_key: 'home_slider_5', name: 'Ana Sayfa Slider – 5. Görsel' },
      ];
      const missingSliders = sliderDefaults.filter((s) => !existingKeys.has(s.slot_key));
      if (missingSliders.length > 0) {
        const upRes = await supabase.from('ad_placements').upsert(
          missingSliders.map((s) => ({
            slot_key: s.slot_key,
            name: s.name,
            device_type: 'desktop',
            is_active: false,
            status: 'inactive',
            popup_cooldown_hours: 12,
          })),
          { onConflict: 'slot_key', ignoreDuplicates: true }
        );
        if (!upRes.error) {
          const refreshed = await supabase
            .from('ad_placements')
            .select(selectCols)
            .order('id', { ascending: true });
          rows = assertOk(refreshed, 'listAdminPlacements:refresh') || rows;
        }
      }
      return await enrichPlacementsWithOrdersSupabase(rows as Array<Record<string, unknown>>);
    },

    async updateAdPlacement(slotOrId, input) {
      const supabase = client();
      const idNum = toPositiveInt(slotOrId);
      let existing = assertOk(
        idNum
          ? await supabase.from('ad_placements').select('*').eq('id', idNum).maybeSingle()
          : await supabase
              .from('ad_placements')
              .select('*')
              .eq('slot_key', String(slotOrId))
              .maybeSingle(),
        'updateAdPlacement:get'
      );
      if (!existing && !idNum && /^home_slider_[1-5]$/.test(String(slotOrId))) {
        const idx = String(slotOrId).slice(-1);
        const ins = await supabase
          .from('ad_placements')
          .upsert(
            {
              slot_key: String(slotOrId),
              name: `Ana Sayfa Slider – ${idx}. Görsel`,
              device_type: 'desktop',
              is_active: false,
              status: 'inactive',
              popup_cooldown_hours: 12,
            },
            { onConflict: 'slot_key', ignoreDuplicates: true }
          )
          .select('*')
          .maybeSingle();
        if (!ins.error && ins.data) {
          existing = ins.data;
        } else {
          existing = assertOk(
            await supabase
              .from('ad_placements')
              .select('*')
              .eq('slot_key', String(slotOrId))
              .maybeSingle(),
            'updateAdPlacement:getAfterEnsure'
          );
        }
      }
      if (!existing) return null;

      const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const isActive =
        input.is_active !== undefined
          ? Boolean(input.is_active)
          : input.status === 'active'
            ? true
            : input.status === 'inactive' || input.status === 'expired'
              ? false
              : Boolean(existing.is_active);
      const status: 'active' | 'inactive' | 'expired' = isActive
        ? 'active'
        : input.status === 'expired' ||
            (input.is_active === undefined && String(existing.status) === 'expired')
          ? 'expired'
          : 'inactive';
      const nextCampaignId =
        input.campaign_id !== undefined ? input.campaign_id : (existing.campaign_id as number | null);
      const nextOrderId =
        input.order_id !== undefined
          ? input.order_id
          : isActive
            ? (existing.order_id != null ? Number(existing.order_id) : null)
            : null;
      const nextTitle = input.title !== undefined ? input.title : String(existing.title || '');
      const nextSubtitle =
        input.subtitle !== undefined ? input.subtitle : String(existing.subtitle || '');
      const nextImageUrl =
        input.image_url !== undefined ? input.image_url : String(existing.image_url || '');
      const nextTargetUrl =
        input.target_url !== undefined ? input.target_url : String(existing.target_url || '');

      const existingIsActive = Boolean(existing.is_active) && String(existing.status) === 'active';
      const existingEndsAtMs = parseTimestampUtcMs(
        existing.ends_at != null ? String(existing.ends_at) : null
      );
      const existingStillValid =
        existingIsActive && (existingEndsAtMs === null || existingEndsAtMs > nowMs);

      let nextStartsAt =
        input.starts_at !== undefined ? input.starts_at : (existing.starts_at as string | null);
      let nextEndsAt =
        input.ends_at !== undefined ? input.ends_at : (existing.ends_at as string | null);

      if (isActive && input.starts_at === undefined && input.ends_at === undefined) {
        if (!existingStillValid) {
          nextStartsAt = nowIso;
          nextEndsAt = new Date(nowMs + SEVEN_DAYS_MS).toISOString();
        } else {
          nextStartsAt = nextStartsAt || nowIso;
          nextEndsAt = nextEndsAt || new Date(nowMs + SEVEN_DAYS_MS).toISOString();
        }
      }
      const nextCooldownHours =
        input.popup_cooldown_hours !== undefined
          ? Math.max(1, Number(input.popup_cooldown_hours))
          : Number(existing.popup_cooldown_hours || 12);

      const updatePayload: Record<string, unknown> = {
        is_active: isActive,
        campaign_id: nextCampaignId,
        order_id: nextOrderId,
        title: nextTitle,
        subtitle: nextSubtitle,
        image_url: nextImageUrl,
        target_url: nextTargetUrl,
        starts_at: nextStartsAt,
        ends_at: nextEndsAt,
        popup_cooldown_hours: nextCooldownHours,
        status,
        device_type:
          input.device_type === 'desktop' || input.device_type === 'mobile'
            ? input.device_type
            : (String(existing.device_type) as 'desktop' | 'mobile'),
        updated_at: nowIso,
      };

      let updRes = await supabase
        .from('ad_placements')
        .update(updatePayload)
        .eq('id', Number(existing.id))
        .select(
          '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url)'
        )
        .single();
      if (isSchemaNotMigratedError(updRes.error)) {
        const { order_id: _omit, ...fallbackPayload } = updatePayload;
        updRes = await supabase
          .from('ad_placements')
          .update(fallbackPayload)
          .eq('id', Number(existing.id))
          .select(
            '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url)'
          )
          .single();
      }
      const updated = assertSingle(updRes, 'updateAdPlacement:update');

      if (!isActive) {
        await supabase
          .from('ad_slot_reservations')
          .update({ status: 'released', updated_at: nowIso })
          .eq('slot_key', String(existing.slot_key))
          .in('status', ['reserved', 'active']);
      }

      // Ensure referenced uploaded media asset is approved when admin activates a placement
      if (isActive && nextImageUrl.startsWith('/api/ads/media/')) {
        const mediaKey = nextImageUrl.slice('/api/ads/media/'.length).split('?')[0];
        if (isSafeStorageKey(mediaKey)) {
          await supabase
            .from('ad_media_assets')
            .update({ approval_status: 'approved' })
            .eq('storage_key', mediaKey);
        }
      }

      // Unify desktop settings to paired mobile slot automatically
      const slotKey = String(existing.slot_key || '');
      const pairedMobileSlot =
        slotKey === 'desktop_top'
          ? 'mobile_top'
          : slotKey === 'desktop_popup'
            ? 'mobile_popup'
            : null;
      if (pairedMobileSlot) {
        const pairPayload: Record<string, unknown> = {
          is_active: isActive,
          campaign_id: nextCampaignId,
          order_id: nextOrderId,
          title: nextTitle,
          subtitle: nextSubtitle,
          image_url: nextImageUrl,
          target_url: nextTargetUrl,
          starts_at: nextStartsAt,
          ends_at: nextEndsAt,
          popup_cooldown_hours: nextCooldownHours,
          status,
          updated_at: nowIso,
        };
        const pairRes = await supabase
          .from('ad_placements')
          .update(pairPayload)
          .eq('slot_key', pairedMobileSlot);
        if (isSchemaNotMigratedError(pairRes.error)) {
          const { order_id: _omitPair, ...fallbackPair } = pairPayload;
          await supabase
            .from('ad_placements')
            .update(fallbackPair)
            .eq('slot_key', pairedMobileSlot);
        }
      }

      const [enriched] = await enrichPlacementsWithOrdersSupabase([updated as Record<string, unknown>]);
      return enriched;
    },

    async getAdminAnalytics() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const now = Date.now();
      const ago1d = now - 86400000;
      const ago7d = now - 7 * 86400000;
      const ago30d = now - 30 * 86400000;
      const ago13dIso = new Date(now - 13 * 86400000).toISOString();
      const ago56d = now - 56 * 86400000;
      const ago180dIso = new Date(now - 180 * 86400000).toISOString();

      const [
        totalPvRes,
        detailPvRes,
        pvWindowRes,
        adWindowRes,
        topServersRes,
        campaignsRes,
        allAdEventsRes,
      ] = await Promise.all([
        supabase.from('page_views').select('id', { count: 'exact', head: true }),
        supabase
          .from('page_views')
          .select('id', { count: 'exact', head: true })
          .eq('page_type', 'server_detail'),
        supabase
          .from('page_views')
          .select('visitor_hash, page_type, created_at')
          .gte('created_at', ago180dIso),
        supabase
          .from('advertisement_events')
          .select('event_type, device_type, created_at')
          .gte('created_at', ago13dIso),
        supabase
          .from('servers')
          .select('id, name, slug, server_type, detail_views, votes, is_demo')
          .order('detail_views', { ascending: false })
          .order('votes', { ascending: false })
          .limit(8),
        supabase
          .from('advertising_campaigns')
          .select('id, server_name, banner_title, status')
          .order('created_at', { ascending: false }),
        supabase.from('advertisement_events').select('campaign_id, event_type, device_type'),
      ]);

      let resolvedAdWindowRes: {
        data: Array<Record<string, unknown>> | null;
        error: PgErrorLike | null;
      } = adWindowRes;
      if (isSchemaNotMigratedError(resolvedAdWindowRes.error)) {
        resolvedAdWindowRes = await supabase
          .from('advertisement_events')
          .select('event_type, created_at')
          .gte('created_at', ago13dIso);
      }

      let resolvedAllAdEventsRes: {
        data: Array<Record<string, unknown>> | null;
        error: PgErrorLike | null;
      } = allAdEventsRes;
      if (isSchemaNotMigratedError(resolvedAllAdEventsRes.error)) {
        resolvedAllAdEventsRes = await supabase
          .from('advertisement_events')
          .select('campaign_id, event_type');
      }

      if (totalPvRes.error) throw new Error(`Supabase (analytics:pvTotal): ${totalPvRes.error.message}`);
      if (detailPvRes.error) throw new Error(`Supabase (analytics:pvDetail): ${detailPvRes.error.message}`);

      const pvRows = assertOk(pvWindowRes, 'analytics:pvWindow') || [];
      const adRecentRows = assertOk(resolvedAdWindowRes, 'analytics:adWindow') || [];
      const topServers = assertOk(topServersRes, 'analytics:topServers') || [];
      const campaigns = assertOk(campaignsRes, 'analytics:campaigns') || [];
      const allAdEvents = assertOk(resolvedAllAdEventsRes, 'analytics:allAdEvents') || [];

      const dailyVisitorsSet = new Set<string>();
      const weeklyVisitorsSet = new Set<string>();
      const monthlyVisitorsSet = new Set<string>();

      const dailyViewsMap = new Map<
        string,
        { visitors: Set<string>; pageViews: number; detailViews: number }
      >();
      const weeklyMap = new Map<string, { visitors: Set<string>; pageViews: number }>();
      const monthlyMap = new Map<string, { visitors: Set<string>; pageViews: number }>();

      const ago13dTs = now - 13 * 86400000;

      for (const row of pvRows) {
        const ts = parseTimestampUtcMs(String(row.created_at));
        if (ts === null) continue;
        const hash = String(row.visitor_hash);
        const dt = new Date(ts);

        if (ts >= ago1d) dailyVisitorsSet.add(hash);
        if (ts >= ago7d) weeklyVisitorsSet.add(hash);
        if (ts >= ago30d) monthlyVisitorsSet.add(hash);

        if (ts >= ago13dTs) {
          const isoDay = getIstanbulDateKey(ts);
          const cur = dailyViewsMap.get(isoDay) || {
            visitors: new Set<string>(),
            pageViews: 0,
            detailViews: 0,
          };
          cur.visitors.add(hash);
          cur.pageViews += 1;
          if (row.page_type === 'server_detail') cur.detailViews += 1;
          dailyViewsMap.set(isoDay, cur);
        }

        if (ts >= ago56d) {
          const wk = getIsoWeekKey(dt);
          const curW = weeklyMap.get(wk) || { visitors: new Set<string>(), pageViews: 0 };
          curW.visitors.add(hash);
          curW.pageViews += 1;
          weeklyMap.set(wk, curW);
        }

        const mo = getIstanbulMonthKey(ts);
        const curM = monthlyMap.get(mo) || { visitors: new Set<string>(), pageViews: 0 };
        curM.visitors.add(hash);
        curM.pageViews += 1;
        monthlyMap.set(mo, curM);
      }

      const adDailyMap = new Map<
        string,
        { impressions: number; clicks: number; desktopImpressions: number; mobileImpressions: number }
      >();
      for (const row of adRecentRows) {
        const ts = parseTimestampUtcMs(String(row.created_at));
        if (ts === null) continue;
        const isoDay = getIstanbulDateKey(ts);
        const cur = adDailyMap.get(isoDay) || {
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
        adDailyMap.set(isoDay, cur);
      }

      const dailySeries = [];
      for (let i = 13; i >= 0; i -= 1) {
        const ts = now - i * 86400000;
        const isoDate = getIstanbulDateKey(ts);
        const label = formatShortDateIstanbul(ts);
        const pv = dailyViewsMap.get(isoDate);
        const ad = adDailyMap.get(isoDate) || {
          impressions: 0,
          clicks: 0,
          desktopImpressions: 0,
          mobileImpressions: 0,
        };
        dailySeries.push({
          date: isoDate,
          label,
          visitors: pv ? pv.visitors.size : 0,
          pageViews: pv ? pv.pageViews : 0,
          detailViews: pv ? pv.detailViews : 0,
          impressions: ad.impressions,
          clicks: ad.clicks,
          desktopImpressions: ad.desktopImpressions,
          mobileImpressions: ad.mobileImpressions,
        });
      }

      const weeklySeries = [...weeklyMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([week, val]) => ({
          week,
          visitors: val.visitors.size,
          pageViews: val.pageViews,
        }));

      const monthlySeries = [...monthlyMap.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, val]) => ({
          month,
          visitors: val.visitors.size,
          pageViews: val.pageViews,
        }));

      const mostViewedServers = topServers.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        slug: String(r.slug),
        server_type: String(r.server_type),
        views: Number(r.detail_views || 0),
        votes: Number(r.votes || 0),
        is_demo: Boolean(r.is_demo),
      }));

      let adImpressions = 0;
      let adClicks = 0;
      let desktopAdImpressions = 0;
      let mobileAdImpressions = 0;
      let desktopAdClicks = 0;
      let mobileAdClicks = 0;

      const campEventCounts = new Map<
        number,
        { impressions: number; clicks: number; desktop_impressions: number; mobile_impressions: number }
      >();
      for (const ev of allAdEvents) {
        const cid = Number(ev.campaign_id);
        const isMobile = ev.device_type === 'mobile';
        const cur = campEventCounts.get(cid) || {
          impressions: 0,
          clicks: 0,
          desktop_impressions: 0,
          mobile_impressions: 0,
        };
        if (ev.event_type === 'impression') {
          adImpressions += 1;
          cur.impressions += 1;
          if (isMobile) {
            mobileAdImpressions += 1;
            cur.mobile_impressions += 1;
          } else {
            desktopAdImpressions += 1;
            cur.desktop_impressions += 1;
          }
        } else if (ev.event_type === 'click') {
          adClicks += 1;
          cur.clicks += 1;
          if (isMobile) mobileAdClicks += 1;
          else desktopAdClicks += 1;
        }
        campEventCounts.set(cid, cur);
      }

      const campaignPerformance = campaigns.map((c) => {
        const cid = Number(c.id);
        const counts = campEventCounts.get(cid) || {
          impressions: 0,
          clicks: 0,
          desktop_impressions: 0,
          mobile_impressions: 0,
        };
        return {
          id: cid,
          server_name: String(c.server_name),
          banner_title: String(c.banner_title),
          status: String(c.status),
          impressions: counts.impressions,
          clicks: counts.clicks,
          desktop_impressions: counts.desktop_impressions,
          mobile_impressions: counts.mobile_impressions,
          ctr:
            counts.impressions > 0
              ? Number(((counts.clicks / counts.impressions) * 100).toFixed(2))
              : 0,
        };
      });

      return {
        dailyVisitors: dailyVisitorsSet.size,
        weeklyVisitors: weeklyVisitorsSet.size,
        monthlyVisitors: monthlyVisitorsSet.size,
        totalPageViews: totalPvRes.count ?? 0,
        serverDetailViews: detailPvRes.count ?? 0,
        adImpressions,
        adClicks,
        desktopAdImpressions,
        mobileAdImpressions,
        desktopAdClicks,
        mobileAdClicks,
        ctrPercent: adImpressions > 0 ? Number(((adClicks / adImpressions) * 100).toFixed(2)) : 0,
        dailySeries,
        weeklySeries,
        monthlySeries,
        mostViewedServers,
        campaignPerformance,
      };
    },

    async listAdminSubmissions() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('server_submissions')
            .select('*')
            .order('created_at', { ascending: false }),
          'listAdminSubmissions'
        ) || [];

      const userMap = await fetchUsersMap(rows.map((r) => String(r.user_id)));
      const formatted = rows.map((r) =>
        formatSubmissionRow(r as Record<string, unknown>, userMap.get(String(r.user_id)))
      );
      return formatted.sort((a, b) => {
        const aPending = a.approval_status === 'pending' ? 0 : 1;
        const bPending = b.approval_status === 'pending' ? 0 : 1;
        return aPending - bPending;
      });
    },

    async reviewSubmission(subId, adminId, action, adminNote) {
      const idNum = toPositiveInt(subId);
      if (!idNum) return { notFound: true };
      const supabase = client();
      const sub = assertOk(
        await supabase.from('server_submissions').select('*').eq('id', idNum).maybeSingle(),
        'reviewSubmission:get'
      );
      if (!sub) return { notFound: true };

      const nowIso = new Date().toISOString();

      if (action === 'approve') {
        let approvedServerId = sub.approved_server_id ? Number(sub.approved_server_id) : null;
        if (!approvedServerId) {
          const uniqueSlug = await getUniqueSlug(String(sub.name), 'servers');
          const inserted = assertSingle(
            await supabase
              .from('servers')
              .insert({
                owner_id: String(sub.user_id),
                category_id: sub.category_id != null ? Number(sub.category_id) : null,
                name: String(sub.name),
                slug: uniqueSlug,
                short_description: String(sub.short_description),
                description: String(sub.description),
                server_type: String(sub.server_type),
                level_range: String(sub.level_range),
                rates: parseJsonSafe(sub.rates, { exp: '%100', drop: '%100', yang: '%100' }),
                opening_date: String(sub.opening_date),
                status: String(sub.status),
                is_featured: false,
                is_sponsored: false,
                cover_image: String(sub.cover_image),
                logo_variant: String(sub.logo_variant || 'dragon'),
                screenshots: parseJsonSafe<string[]>(sub.screenshots, []),
                website_url: String(sub.website_url),
                discord_url: String(sub.discord_url),
                social_links: parseJsonSafe(sub.social_links, {}),
                is_demo: false,
              })
              .select('id')
              .single(),
            'reviewSubmission:insertServer'
          );
          approvedServerId = Number(inserted.id);
        }

        assertOk(
          await supabase
            .from('server_submissions')
            .update({
              approval_status: 'approved',
              approved_server_id: approvedServerId,
              admin_note: adminNote,
              reviewed_by: String(adminId),
              reviewed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', idNum),
          'reviewSubmission:approve'
        );

        return { approvedServerId };
      }

      assertOk(
        await supabase
          .from('server_submissions')
          .update({
            approval_status: 'rejected',
            admin_note: adminNote || 'Başvuru kriterleri karşılanmadı.',
            reviewed_by: String(adminId),
            reviewed_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', idNum),
        'reviewSubmission:reject'
      );

      return {};
    },

    async listAdminServers() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('servers')
            .select('*')
            .order('is_demo', { ascending: true })
            .order('created_at', { ascending: false }),
          'listAdminServers'
        ) || [];
      return rows.map((r) => formatServerRow(r as Record<string, unknown>));
    },

    async createAdminServer(adminId, input) {
      const supabase = client();
      const catRow = assertOk(
        await supabase.from('categories').select('id').eq('name', input.server_type).maybeSingle(),
        'createAdminServer:cat'
      );
      const slug = await getUniqueSlug(input.name, 'servers');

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

      const insertPayload: Record<string, unknown> = {
        owner_id: String(adminId),
        category_id: catRow ? Number(catRow.id) : null,
        name: input.name,
        slug,
        short_description: input.short_description,
        description: input.description,
        server_type: input.server_type,
        level_range: input.level_range,
        rates: input.rates,
        opening_date: input.opening_date,
        status: input.status,
        is_featured: flags.isFeatured,
        is_sponsored: flags.isSponsored,
        package_tier: tier,
        package_starts_at: packageStartsAt,
        package_ends_at: packageEndsAt,
        cover_image: input.cover_image,
        logo_variant: input.logo_variant,
        screenshots: input.screenshots,
        website_url: input.website_url,
        discord_url: input.discord_url,
        social_links: input.social_links || {},
        is_demo: false,
      };

      let insRes = await supabase.from('servers').insert(insertPayload).select('*').single();
      if (isSchemaNotMigratedError(insRes.error)) {
        const {
          package_tier: _pt,
          package_starts_at: _ps,
          package_ends_at: _pe,
          ...fallbackPayload
        } = insertPayload;
        insRes = await supabase.from('servers').insert(fallbackPayload).select('*').single();
      }
      const created = assertOk(insRes, 'createAdminServer:insert');
      return formatServerRow(created as Record<string, unknown>);
    },

    async updateAdminServer(id, input) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('servers').select('*').eq('id', idNum).maybeSingle(),
        'updateAdminServer:get'
      );
      if (!existing) return null;

      const currentTier = resolveServerPackageTier(existing as Record<string, unknown>).tier;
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
      let packageCampaignId =
        existing.package_campaign_id != null ? Number(existing.package_campaign_id) : null;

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

      const updatePayload: Record<string, unknown> = {
        name: String(input.name ?? existing.name).trim(),
        server_type: String(input.server_type ?? existing.server_type).trim(),
        level_range: String(input.level_range ?? existing.level_range).trim(),
        rates: input.rates ?? parseJsonSafe(existing.rates, { exp: '%100', drop: '%100', yang: '%100' }),
        opening_date: String(input.opening_date ?? existing.opening_date).trim(),
        status: String(input.status ?? existing.status),
        short_description: String(input.short_description ?? existing.short_description).trim(),
        description: String(input.description ?? existing.description).trim(),
        is_featured: flags.isFeatured,
        is_sponsored: flags.isSponsored,
        package_tier: nextTier,
        package_starts_at: packageStartsAt,
        package_ends_at: packageEndsAt,
        package_campaign_id: packageCampaignId,
        cover_image: String(input.cover_image ?? existing.cover_image),
        website_url: String(input.website_url ?? existing.website_url),
        discord_url: String(input.discord_url ?? existing.discord_url),
      };

      let updRes = await supabase
        .from('servers')
        .update(updatePayload)
        .eq('id', idNum)
        .select('*')
        .single();
      if (isSchemaNotMigratedError(updRes.error)) {
        const {
          package_tier: _pt,
          package_starts_at: _ps,
          package_ends_at: _pe,
          package_campaign_id: _pc,
          ...fallbackUpdate
        } = updatePayload;
        updRes = await supabase
          .from('servers')
          .update(fallbackUpdate)
          .eq('id', idNum)
          .select('*')
          .single();
      }
      const updated = assertOk(updRes, 'updateAdminServer:update');

      return formatServerRow(updated as Record<string, unknown>);
    },

    async deleteServer(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return;
      const supabase = client();
      assertOk(await supabase.from('servers').delete().eq('id', idNum), 'deleteServer');
    },

    async clearDemoData() {
      const supabase = client();
      assertOk(await supabase.from('servers').delete().eq('is_demo', true), 'clearDemoData:servers');
      assertOk(
        await supabase.from('advertising_campaigns').delete().eq('is_demo', true),
        'clearDemoData:campaigns'
      );
    },

    async createCategory({ name, description, sort_order }) {
      const supabase = client();
      const slug = await getUniqueSlug(name, 'categories');
      const created = assertOk(
        await supabase
          .from('categories')
          .insert({ name, slug, description, sort_order })
          .select('*')
          .single(),
        'createCategory'
      );
      return {
        ...created,
        id: Number(created.id),
        sort_order: Number(created.sort_order || 0),
      };
    },

    async updateCategory(id, { name, description, sort_order }) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const updated = assertOk(
        await supabase
          .from('categories')
          .update({ name, description, sort_order })
          .eq('id', idNum)
          .select('*')
          .maybeSingle(),
        'updateCategory'
      );
      if (!updated) return null;
      return {
        ...updated,
        id: Number(updated.id),
        sort_order: Number(updated.sort_order || 0),
      };
    },

    async deleteCategory(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return;
      const supabase = client();
      assertOk(await supabase.from('categories').delete().eq('id', idNum), 'deleteCategory');
    },

    async listAdminPackages() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('advertising_packages')
            .select('*')
            .in('slug', ['one-cikan', 'premium'])
            .order('sort_order', { ascending: true })
            .order('id', { ascending: true }),
          'listAdminPackages'
        ) || [];
      return rows.map((r) => formatPackageRow(r as Record<string, unknown>));
    },

    async updatePackage(id, input) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('advertising_packages').select('*').eq('id', idNum).maybeSingle(),
        'updatePackage:get'
      );
      if (!existing) return null;

      const durationDays =
        input.duration_days !== undefined
          ? Math.max(1, Math.min(3650, Math.round(Number(input.duration_days))))
          : Math.max(1, Number(existing.duration_days || 7));

      const updated = assertOk(
        await supabase
          .from('advertising_packages')
          .update({
            name: String(input.name ?? existing.name).trim(),
            price_tl: Number(input.price_tl ?? existing.price_tl),
            duration_days: durationDays,
            description: String(input.description ?? existing.description).trim(),
            features: Array.isArray(input.features)
              ? input.features
              : parseJsonSafe<string[]>(existing.features, []),
            is_active:
              input.is_active !== undefined ? Boolean(input.is_active) : Boolean(existing.is_active),
          })
          .eq('id', idNum)
          .select('*')
          .single(),
        'updatePackage:update'
      );
      return formatPackageRow(updated as Record<string, unknown>);
    },

    async listAdminCampaigns() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const [campRes, eventsRes] = await Promise.all([
        supabase
          .from('advertising_campaigns')
          .select('*, advertising_packages(name, price_tl, duration_days)')
          .order('created_at', { ascending: false }),
        supabase.from('advertisement_events').select('campaign_id, event_type, device_type'),
      ]);

      let resolvedEventsRes: {
        data: Array<Record<string, unknown>> | null;
        error: PgErrorLike | null;
      } = eventsRes;
      if (isSchemaNotMigratedError(resolvedEventsRes.error)) {
        resolvedEventsRes = await supabase
          .from('advertisement_events')
          .select('campaign_id, event_type');
      }

      const rawCampaigns = assertOk(campRes, 'listAdminCampaigns:camps') || [];
      const events = assertOk(resolvedEventsRes, 'listAdminCampaigns:events') || [];

      const userMap = await fetchUsersMap(
        rawCampaigns.map((c) => (c.user_id != null ? String(c.user_id) : ''))
      );

      const eventCounts = new Map<
        number,
        { impressions: number; clicks: number; desktop_impressions: number; mobile_impressions: number }
      >();
      for (const ev of events) {
        const cid = Number(ev.campaign_id);
        const cur = eventCounts.get(cid) || {
          impressions: 0,
          clicks: 0,
          desktop_impressions: 0,
          mobile_impressions: 0,
        };
        if (ev.event_type === 'impression') {
          cur.impressions += 1;
          if (ev.device_type === 'mobile') cur.mobile_impressions += 1;
          else cur.desktop_impressions += 1;
        } else if (ev.event_type === 'click') {
          cur.clicks += 1;
        }
        eventCounts.set(cid, cur);
      }

      return rawCampaigns.map((c) => {
        const row = c as Record<string, unknown>;
        const pkgRel = row.advertising_packages as
          | { name?: string; price_tl?: number; duration_days?: number }
          | null
          | undefined;
        const { advertising_packages: _omit, ...rest } = row;
        const cid = Number(rest.id);
        const uid = rest.user_id != null ? String(rest.user_id) : null;
        const counts = eventCounts.get(cid) || {
          impressions: 0,
          clicks: 0,
          desktop_impressions: 0,
          mobile_impressions: 0,
        };
        return {
          ...rest,
          id: cid,
          user_id: uid,
          username: uid ? userMap.get(uid)?.username : undefined,
          package_id: Number(rest.package_id),
          server_id: rest.server_id != null ? Number(rest.server_id) : null,
          package_name: rest.package_name_snapshot
            ? String(rest.package_name_snapshot)
            : pkgRel?.name
              ? String(pkgRel.name)
              : undefined,
          price_tl:
            rest.price_tl_snapshot != null
              ? Number(rest.price_tl_snapshot)
              : pkgRel?.price_tl != null
                ? Number(pkgRel.price_tl)
                : undefined,
          duration_days:
            rest.duration_days_snapshot != null
              ? Number(rest.duration_days_snapshot)
              : pkgRel?.duration_days != null
                ? Number(pkgRel.duration_days)
                : undefined,
          impressions: counts.impressions,
          clicks: counts.clicks,
          desktop_impressions: counts.desktop_impressions,
          mobile_impressions: counts.mobile_impressions,
          ctr:
            counts.impressions > 0
              ? Number(((counts.clicks / counts.impressions) * 100).toFixed(2))
              : 0,
          is_demo: Boolean(rest.is_demo),
        };
      });
    },

    async createAdminCampaign(adminId, input) {
      const pkgId = toPositiveInt(input.package_id);
      if (!pkgId) return null;
      const supabase = client();
      const pkg = assertOk(
        await supabase.from('advertising_packages').select('*').eq('id', pkgId).maybeSingle(),
        'createAdminCampaign:pkg'
      );
      if (!pkg) return null;

      const safeDeviceTarget =
        input.device_target === 'desktop' || input.device_target === 'mobile'
          ? input.device_target
          : 'all';
      const durationDays = Math.max(1, Math.round(Number(pkg.duration_days || 7)));
      const startsAt = new Date();
      const endsAt = new Date(startsAt.getTime() + durationDays * 86400000);

      const insertPayload: Record<string, unknown> = {
        user_id: String(adminId),
        package_id: pkgId,
        server_id: null,
        server_name: input.server_name,
        placement: String(pkg.placement),
        banner_title: input.banner_title,
        banner_subtitle: input.banner_subtitle,
        banner_image: input.banner_image,
        target_url: input.target_url,
        status: input.status,
        starts_at: startsAt.toISOString(),
        ends_at: endsAt.toISOString(),
        is_demo: false,
        image_asset_id: input.image_asset_id ?? null,
        image_approval_status: 'approved',
        device_target: safeDeviceTarget,
        placement_slot: input.placement_slot ?? null,
        package_name_snapshot: String(pkg.name),
        price_tl_snapshot: Number(pkg.price_tl),
        duration_days_snapshot: durationDays,
      };

      let insRes = await supabase
        .from('advertising_campaigns')
        .insert(insertPayload)
        .select('id')
        .single();
      if (isSchemaNotMigratedError(insRes.error)) {
        const {
          package_name_snapshot: _pn,
          price_tl_snapshot: _pt,
          duration_days_snapshot: _dd,
          ...fallbackPayload
        } = insertPayload;
        insRes = await supabase
          .from('advertising_campaigns')
          .insert(fallbackPayload)
          .select('id')
          .single();
      }
      const created = assertSingle(insRes, 'createAdminCampaign:insert');
      return { id: Number(created.id) };
    },

    async updateAdminCampaign(id, input) {
      const idNum = toPositiveInt(id);
      if (!idNum) return false;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('advertising_campaigns').select('*').eq('id', idNum).maybeSingle(),
        'updateAdminCampaign:get'
      );
      if (!existing) return false;

      const nextImgApproval =
        input.image_approval_status ?? String(existing.image_approval_status || 'approved');

      assertOk(
        await supabase
          .from('advertising_campaigns')
          .update({
            status: String(input.status ?? existing.status),
            banner_title: String(input.banner_title ?? existing.banner_title).trim(),
            banner_subtitle: String(input.banner_subtitle ?? existing.banner_subtitle).trim(),
            banner_image: String(input.banner_image ?? existing.banner_image),
            target_url: String(input.target_url ?? existing.target_url),
            image_approval_status: nextImgApproval,
            image_rejection_reason:
              input.image_rejection_reason !== undefined
                ? input.image_rejection_reason
                : (existing.image_rejection_reason as string | null),
            rejection_reason:
              input.rejection_reason !== undefined
                ? input.rejection_reason
                : (existing.rejection_reason as string | null),
            device_target: String(input.device_target ?? existing.device_target ?? 'all'),
            placement_slot:
              input.placement_slot !== undefined
                ? input.placement_slot
                : (existing.placement_slot as string | null),
            updated_at: new Date().toISOString(),
          })
          .eq('id', idNum),
        'updateAdminCampaign:update'
      );

      if (existing.image_asset_id != null && input.image_approval_status) {
        assertOk(
          await supabase
            .from('ad_media_assets')
            .update({ approval_status: nextImgApproval })
            .eq('id', Number(existing.image_asset_id)),
          'updateAdminCampaign:syncAsset'
        );
      }
      return true;
    },

    async reviewAdminCampaign(id, _adminId, action, reason) {
      const idNum = toPositiveInt(id);
      if (!idNum) return { ok: false, error: 'Geçersiz kampanya kimliği.' };
      const supabase = client();
      const camp = assertOk(
        await supabase.from('advertising_campaigns').select('*').eq('id', idNum).maybeSingle(),
        'reviewAdminCampaign:get'
      );
      if (!camp) return { ok: false, error: 'Kampanya bulunamadı.' };

      const pkg = assertOk(
        await supabase
          .from('advertising_packages')
          .select('duration_days')
          .eq('id', Number(camp.package_id))
          .maybeSingle(),
        'reviewAdminCampaign:pkg'
      );
      const durationDays = Math.max(
        1,
        Math.round(Number(camp.duration_days_snapshot ?? pkg?.duration_days ?? 7))
      );

      const nowIso = new Date().toISOString();
      const endsIso = new Date(Date.now() + durationDays * 86400000).toISOString();

      if (action === 'approve' || action === 'activate') {
        const payRow = assertOk(
          await supabase
            .from('payments')
            .select('status')
            .eq('campaign_id', idNum)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle(),
          'reviewAdminCampaign:payCheck'
        );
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

        assertOk(
          await supabase
            .from('advertising_campaigns')
            .update({
              status: 'active',
              image_approval_status: 'approved',
              image_rejection_reason: null,
              rejection_reason: null,
              starts_at: startsAt,
              ends_at: endsAt,
              updated_at: nowIso,
            })
            .eq('id', idNum),
          'reviewAdminCampaign:activate'
        );

        if (camp.image_asset_id != null) {
          assertOk(
            await supabase
              .from('ad_media_assets')
              .update({ approval_status: 'approved' })
              .eq('id', Number(camp.image_asset_id)),
            'reviewAdminCampaign:approveAsset'
          );
        }

        await applyServerPackageFromCampaignSupabase(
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
        assertOk(
          await supabase
            .from('advertising_campaigns')
            .update({ status: 'paused', updated_at: nowIso })
            .eq('id', idNum),
          'reviewAdminCampaign:pause'
        );
        await clearServerPackageForCampaignSupabase(idNum);
        return { ok: true };
      }

      const cleanReason = reason?.trim() || 'Kampanya veya afiş görseli onaylanmadı.';
      assertOk(
        await supabase
          .from('advertising_campaigns')
          .update({
            status: 'rejected',
            image_approval_status: 'rejected',
            image_rejection_reason: cleanReason,
            rejection_reason: cleanReason,
            updated_at: nowIso,
          })
          .eq('id', idNum),
        'reviewAdminCampaign:reject'
      );

      await clearServerPackageForCampaignSupabase(idNum);

      if (camp.image_asset_id != null) {
        assertOk(
          await supabase
            .from('ad_media_assets')
            .update({ approval_status: 'rejected' })
            .eq('id', Number(camp.image_asset_id)),
          'reviewAdminCampaign:rejectAsset'
        );
      }
      return { ok: true };
    },
    async listAdminPayments() {
      const supabase = client();
      let res: {
        data: Array<Record<string, unknown>> | null;
        error: PgErrorLike | null;
      } = await supabase
        .from('payments')
        .select(
          '*, advertising_packages(name, duration_days), advertising_campaigns(server_name, banner_image, image_approval_status, status, package_name_snapshot, duration_days_snapshot)'
        )
        .order('created_at', { ascending: false });
      if (isSchemaNotMigratedError(res.error)) {
        res = await supabase
          .from('payments')
          .select('*, advertising_packages(name, duration_days), advertising_campaigns(server_name, banner_image, status)')
          .order('created_at', { ascending: false });
      }
      const rows = assertOk(res, 'listAdminPayments') || [];

      const userMap = await fetchUsersMap(rows.map((r) => String(r.user_id)));

      const mapped = rows.map((p) => {
        const row = p as Record<string, unknown>;
        const pkgRel = row.advertising_packages as
          | { name?: string; duration_days?: number }
          | null
          | undefined;
        const cmpRel = row.advertising_campaigns as
          | {
              server_name?: string;
              banner_image?: string;
              image_approval_status?: string;
              status?: string;
              package_name_snapshot?: string;
              duration_days_snapshot?: number;
            }
          | null
          | undefined;
        const { advertising_packages: _p, advertising_campaigns: _c, ...rest } = row;
        const uid = String(rest.user_id);
        const uMeta = userMap.get(uid);
        return {
          ...rest,
          id: Number(rest.id),
          campaign_id: Number(rest.campaign_id),
          user_id: uid,
          username: uMeta?.username,
          user_email: uMeta?.email,
          package_id: Number(rest.package_id),
          amount_tl: Number(rest.amount_tl),
          status: String(rest.status || 'pending'),
          package_name: cmpRel?.package_name_snapshot
            ? String(cmpRel.package_name_snapshot)
            : pkgRel?.name
              ? String(pkgRel.name)
              : undefined,
          duration_days:
            cmpRel?.duration_days_snapshot != null
              ? Number(cmpRel.duration_days_snapshot)
              : pkgRel?.duration_days != null
                ? Number(pkgRel.duration_days)
                : undefined,
          server_name: cmpRel?.server_name ? String(cmpRel.server_name) : undefined,
          banner_image: cmpRel?.banner_image ? String(cmpRel.banner_image) : undefined,
          image_approval_status: cmpRel?.image_approval_status
            ? String(cmpRel.image_approval_status)
            : undefined,
          campaign_status: cmpRel?.status ? String(cmpRel.status) : undefined,
        };
      });

      return mapped.sort((a, b) => {
        const aPending = a.status === 'pending' ? 0 : 1;
        const bPending = b.status === 'pending' ? 0 : 1;
        return aPending - bPending;
      });
    },

    async verifyPayment(paymentId, adminId, action, adminNote) {
      const idNum = toPositiveInt(paymentId);
      if (!idNum) return { ok: false };
      const supabase = client();
      const pay = assertOk(
        await supabase.from('payments').select('*').eq('id', idNum).maybeSingle(),
        'verifyPayment:get'
      );
      if (!pay) return { ok: false };

      const nowIso = new Date().toISOString();

      if (action === 'approve') {
        const camp = assertOk(
          await supabase
            .from('advertising_campaigns')
            .select('*')
            .eq('id', Number(pay.campaign_id))
            .maybeSingle(),
          'verifyPayment:getCamp'
        );
        const pkg = assertOk(
          await supabase
            .from('advertising_packages')
            .select('duration_days')
            .eq('id', Number(camp?.package_id ?? pay.package_id))
            .maybeSingle(),
          'verifyPayment:getPkg'
        );
        const durationDays = Math.max(
          1,
          Math.round(Number(camp?.duration_days_snapshot ?? pkg?.duration_days ?? 7))
        );
        const endsIso = new Date(Date.now() + durationDays * 86400000).toISOString();

        assertOk(
          await supabase
            .from('payments')
            .update({
              status: 'approved',
              admin_note: adminNote || 'Havale/EFT onaylandı',
              rejection_reason: null,
              verified_by: String(adminId),
              verified_at: nowIso,
            })
            .eq('id', idNum),
          'verifyPayment:approvePay'
        );

        assertOk(
          await supabase
            .from('advertising_campaigns')
            .update({
              status: 'active',
              image_approval_status: 'approved',
              image_rejection_reason: null,
              rejection_reason: null,
              starts_at: nowIso,
              ends_at: endsIso,
              updated_at: nowIso,
            })
            .eq('id', Number(pay.campaign_id)),
          'verifyPayment:activateCamp'
        );

        if (camp?.image_asset_id != null) {
          assertOk(
            await supabase
              .from('ad_media_assets')
              .update({ approval_status: 'approved' })
              .eq('id', Number(camp.image_asset_id)),
            'verifyPayment:approveAsset'
          );
        }

        if (camp) {
          await applyServerPackageFromCampaignSupabase(
            {
              id: Number(camp.id),
              server_id: camp.server_id != null ? Number(camp.server_id) : null,
              placement: String(camp.placement || ''),
            },
            nowIso,
            endsIso
          );
        }

        return { ok: true };
      }

      if (action === 'cancel') {
        const cleanNote = adminNote || 'Ödeme iptal edildi.';
        assertOk(
          await supabase
            .from('payments')
            .update({
              status: 'cancelled',
              admin_note: cleanNote,
              rejection_reason: cleanNote,
              verified_by: String(adminId),
              verified_at: nowIso,
            })
            .eq('id', idNum),
          'verifyPayment:cancelPay'
        );

        assertOk(
          await supabase
            .from('advertising_campaigns')
            .update({ status: 'rejected', rejection_reason: cleanNote, updated_at: nowIso })
            .eq('id', Number(pay.campaign_id)),
          'verifyPayment:cancelCamp'
        );
        await clearServerPackageForCampaignSupabase(Number(pay.campaign_id));
        return { ok: true };
      }

      const rejectReason = adminNote || 'Banka hesabında ödeme doğrulanamadı.';
      assertOk(
        await supabase
          .from('payments')
          .update({
            status: 'rejected',
            admin_note: rejectReason,
            rejection_reason: rejectReason,
            verified_by: String(adminId),
            verified_at: nowIso,
          })
          .eq('id', idNum),
        'verifyPayment:rejectPay'
      );

      assertOk(
        await supabase
          .from('advertising_campaigns')
          .update({ status: 'rejected', rejection_reason: rejectReason, updated_at: nowIso })
          .eq('id', Number(pay.campaign_id)),
        'verifyPayment:rejectCamp'
      );
      await clearServerPackageForCampaignSupabase(Number(pay.campaign_id));

      return { ok: true };
    },

    async listUsers() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('users')
            .select('id, email, username, full_name, role, discord_tag, status, created_at')
            .order('created_at', { ascending: false }),
          'listUsers'
        ) || [];
      return rows.map((r) => formatUserRow(r as Record<string, unknown>));
    },

    async updateAdminUser(targetId, input) {
      const cleanId = String(targetId).trim();
      if (!cleanId) return null;
      const existing = await this.findUserById(cleanId);
      if (!existing) return null;

      const supabase = client();
      const updated = assertOk(
        await supabase
          .from('users')
          .update({
            role: input.role ?? existing.role,
            status: input.status ?? existing.status,
          })
          .eq('id', cleanId)
          .select('id, email, username, full_name, role, discord_tag, status, created_at')
          .single(),
        'updateAdminUser'
      );
      return formatUserRow(updated as Record<string, unknown>);
    },

    async listAnnouncements() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('announcements')
            .select('*')
            .order('published_at', { ascending: false }),
          'listAnnouncements'
        ) || [];
      return rows.map((a) => ({
        ...a,
        id: Number(a.id),
        is_active: Boolean(a.is_active),
      }));
    },

    async createAnnouncement({ title, summary, category }) {
      const supabase = client();
      const created = assertOk(
        await supabase
          .from('announcements')
          .insert({
            title,
            summary,
            category,
            is_active: true,
          })
          .select('*')
          .single(),
        'createAnnouncement'
      );
      return {
        ...created,
        id: Number(created.id),
        is_active: Boolean(created.is_active),
      };
    },

    async deleteAnnouncement(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return;
      const supabase = client();
      assertOk(
        await supabase.from('announcements').delete().eq('id', idNum),
        'deleteAnnouncement'
      );
    },

    async listContactMessages() {
      const supabase = client();
      const rows =
        assertOk(
          await supabase
            .from('contact_messages')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50),
          'listContactMessages'
        ) || [];
      return rows.map((r) => ({
        ...r,
        id: Number(r.id),
      }));
    },

    async findOpenSupportConversation(filter) {
      const supabase = client();
      const userId = toUuidOrNull(filter.userId);
      const guestHash = filter.guestTokenHash?.trim() || null;

      const enrichSingle = async (row: Record<string, unknown>) => {
        const uid = toUuidOrNull(row.user_id as EntityId | null | undefined);
        const usersMap = uid ? await fetchUsersMap([uid]) : new Map();
        return formatSupportConversationRowSupabase(row, uid ? usersMap.get(uid) : undefined);
      };

      if (userId) {
        const res = await supabase
          .from('support_conversations')
          .select('*')
          .eq('user_id', userId)
          .eq('status', 'open')
          .order('last_message_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (res.error) {
          if (isSchemaNotMigratedError(res.error)) return null;
          throw new Error(formatPgError(res.error, 'findOpenSupportConversation:user', res.status));
        }
        if (res.data) {
          return await enrichSingle(res.data as Record<string, unknown>);
        }
      }

      if (guestHash) {
        let query = supabase
          .from('support_conversations')
          .select('*')
          .eq('guest_token_hash', guestHash)
          .eq('status', 'open')
          .order('last_message_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(1);

        if (userId) {
          query = query.or(`user_id.is.null,user_id.eq.${userId}`);
        }

        const res = await query.maybeSingle();
        if (res.error) {
          if (isSchemaNotMigratedError(res.error)) return null;
          throw new Error(formatPgError(res.error, 'findOpenSupportConversation:guest', res.status));
        }
        if (res.data) {
          return await enrichSingle(res.data as Record<string, unknown>);
        }
      }

      return null;
    },

    async getSupportConversationByUuid(publicUuid) {
      const cleanUuid = String(publicUuid || '').trim();
      if (!cleanUuid) return null;
      const supabase = client();
      const res = await supabase
        .from('support_conversations')
        .select('*')
        .eq('public_uuid', cleanUuid)
        .maybeSingle();

      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return null;
        throw new Error(formatPgError(res.error, 'getSupportConversationByUuid', res.status));
      }
      if (!res.data) return null;
      const row = res.data as Record<string, unknown>;
      const uid = toUuidOrNull(row.user_id as EntityId | null | undefined);
      const usersMap = uid ? await fetchUsersMap([uid]) : new Map();
      return formatSupportConversationRowSupabase(row, uid ? usersMap.get(uid) : undefined);
    },

    async getSupportConversationById(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const res = await supabase
        .from('support_conversations')
        .select('*')
        .eq('id', idNum)
        .maybeSingle();

      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return null;
        throw new Error(formatPgError(res.error, 'getSupportConversationById', res.status));
      }
      if (!res.data) return null;
      const row = res.data as Record<string, unknown>;
      const uid = toUuidOrNull(row.user_id as EntityId | null | undefined);
      const usersMap = uid ? await fetchUsersMap([uid]) : new Map();
      return formatSupportConversationRowSupabase(row, uid ? usersMap.get(uid) : undefined);
    },

    async createSupportConversation(input) {
      const supabase = client();
      const nowIso = new Date().toISOString();
      const mode: SupportConversationMode = input.mode || 'ai';
      const status: SupportConversationStatus = mode === 'closed' ? 'closed' : 'open';
      const userId = toUuidOrNull(input.userId);
      const payload: Record<string, unknown> = {
        user_id: userId,
        guest_token_hash: input.guestTokenHash?.trim() || null,
        visitor_name: (input.visitorName || 'Ziyaretçi').trim() || 'Ziyaretçi',
        visitor_email: input.visitorEmail?.trim() || null,
        visitor_hash: input.visitorHash || '',
        mode,
        status,
        unread_for_admin: 0,
        unread_for_user: 0,
        last_message_at: nowIso,
        created_at: nowIso,
        updated_at: nowIso,
      };
      if (input.publicUuid?.trim()) {
        payload.public_uuid = input.publicUuid.trim();
      }

      const inserted = assertSingle(
        await supabase.from('support_conversations').insert(payload).select('*').single(),
        'createSupportConversation'
      );

      const uid = toUuidOrNull(inserted.user_id as EntityId | null | undefined);
      const usersMap = uid ? await fetchUsersMap([uid]) : new Map();
      return formatSupportConversationRowSupabase(inserted, uid ? usersMap.get(uid) : undefined);
    },

    async listSupportMessages(conversationId, opts) {
      const convId = toPositiveInt(conversationId);
      if (!convId) return [];
      const supabase = client();
      const limit = Math.min(Math.max(Number(opts?.limit ?? 200), 1), 500);
      const afterId = Number(opts?.afterId ?? 0);

      let query = supabase
        .from('support_messages')
        .select('*')
        .eq('conversation_id', convId);

      if (Number.isInteger(afterId) && afterId > 0) {
        query = query.gt('id', afterId);
      }

      const res = await query.order('id', { ascending: true }).limit(limit);
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listSupportMessages', res.status));
      }

      return (res.data || []).map((row) =>
        formatSupportMessageRowSupabase(row as Record<string, unknown>)
      );
    },

    async addSupportMessage(input) {
      const convId = toPositiveInt(input.conversationId);
      if (!convId) throw new Error('Geçersiz destek görüşmesi.');

      const existing = await this.getSupportConversationById(convId);
      if (!existing) throw new Error('Destek görüşmesi bulunamadı.');

      const supabase = client();
      const nowIso = new Date().toISOString();
      const senderUserId = toUuidOrNull(input.senderUserId);

      const msgRow = assertSingle(
        await supabase
          .from('support_messages')
          .insert({
            conversation_id: convId,
            sender_type: input.senderType,
            sender_user_id: senderUserId,
            sender_label: input.senderLabel,
            content: input.content,
            metadata: input.metadata ?? {},
            created_at: nowIso,
          })
          .select('*')
          .single(),
        'addSupportMessage:insertMsg'
      );

      const nextUnreadAdmin =
        existing.unread_for_admin + (input.senderType === 'user' ? 1 : 0);
      const nextUnreadUser =
        existing.unread_for_user +
        (input.senderType === 'ai' || input.senderType === 'admin' ? 1 : 0);

      const convRow = assertSingle(
        await supabase
          .from('support_conversations')
          .update({
            unread_for_admin: nextUnreadAdmin,
            unread_for_user: nextUnreadUser,
            last_message_at: nowIso,
            updated_at: nowIso,
          })
          .eq('id', convId)
          .select('*')
          .single(),
        'addSupportMessage:updateConv'
      );

      const uid = toUuidOrNull(convRow.user_id as EntityId | null | undefined);
      const usersMap = uid ? await fetchUsersMap([uid]) : new Map();

      return {
        message: formatSupportMessageRowSupabase(msgRow),
        conversation: formatSupportConversationRowSupabase(
          convRow,
          uid ? usersMap.get(uid) : undefined
        ),
      };
    },

    async updateSupportConversation(id, patch) {
      const convId = toPositiveInt(id);
      if (!convId) return null;
      const existing = await this.getSupportConversationById(convId);
      if (!existing) return null;

      const supabase = client();
      const nowIso = new Date().toISOString();
      const updates: Record<string, unknown> = {
        mode: patch.mode ?? existing.mode,
        status: patch.status ?? existing.status,
        assigned_admin_id:
          patch.assignedAdminId !== undefined
            ? toUuidOrNull(patch.assignedAdminId)
            : toUuidOrNull(existing.assigned_admin_id),
        handoff_reason:
          patch.handoffReason !== undefined ? patch.handoffReason : existing.handoff_reason,
        ai_summary: patch.aiSummary !== undefined ? patch.aiSummary : existing.ai_summary,
        visitor_name:
          patch.visitorName !== undefined ? patch.visitorName : existing.visitor_name,
        visitor_email:
          patch.visitorEmail !== undefined ? patch.visitorEmail : existing.visitor_email,
        closed_at: patch.closedAt !== undefined ? patch.closedAt : existing.closed_at,
        closed_by:
          patch.closedBy !== undefined
            ? toUuidOrNull(patch.closedBy)
            : toUuidOrNull(existing.closed_by),
        updated_at: nowIso,
      };

      const updated = assertSingle(
        await supabase
          .from('support_conversations')
          .update(updates)
          .eq('id', convId)
          .select('*')
          .single(),
        'updateSupportConversation'
      );

      const uid = toUuidOrNull(updated.user_id as EntityId | null | undefined);
      const usersMap = uid ? await fetchUsersMap([uid]) : new Map();
      return formatSupportConversationRowSupabase(
        updated,
        uid ? usersMap.get(uid) : undefined
      );
    },

    async markSupportConversationRead(id, audience) {
      const convId = toPositiveInt(id);
      if (!convId) return;
      const supabase = client();
      const nowIso = new Date().toISOString();
      const updatePayload =
        audience === 'admin'
          ? { unread_for_admin: 0, updated_at: nowIso }
          : { unread_for_user: 0, updated_at: nowIso };

      const res = await supabase
        .from('support_conversations')
        .update(updatePayload)
        .eq('id', convId);

      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return;
        throw new Error(formatPgError(res.error, 'markSupportConversationRead', res.status));
      }
    },

    async listAdminSupportConversations(filter) {
      const supabase = client();
      const limit = Math.min(Math.max(Number(filter?.limit ?? 100), 1), 300);

      let query = supabase.from('support_conversations').select('*');
      if (filter?.status && filter.status !== 'all') {
        query = query.eq('status', filter.status);
      }
      if (filter?.mode && filter.mode !== 'all') {
        query = query.eq('mode', filter.mode);
      }

      const res = await query
        .order('last_message_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);

      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listAdminSupportConversations', res.status));
      }

      const rows = (res.data || []) as Array<Record<string, unknown>>;
      if (rows.length === 0) return [];

      const userIds = rows
        .map((r) => toUuidOrNull(r.user_id as EntityId | null | undefined))
        .filter((v): v is string => Boolean(v));
      const usersMap = await fetchUsersMap(userIds);

      const convIds = rows.map((r) => Number(r.id)).filter((n) => Number.isInteger(n) && n > 0);
      const msgStats = new Map<
        number,
        {
          last_message_preview?: string;
          last_message_sender?: SupportMessageSenderType;
          message_count: number;
        }
      >();

      if (convIds.length > 0) {
        const msgRes = await supabase
          .from('support_messages')
          .select('id, conversation_id, sender_type, content')
          .in('conversation_id', convIds)
          .order('id', { ascending: false });

        if (!msgRes.error && msgRes.data) {
          for (const m of msgRes.data as Array<Record<string, unknown>>) {
            const cId = Number(m.conversation_id);
            const existing = msgStats.get(cId);
            if (!existing) {
              const rawSender = String(m.sender_type || 'system');
              const sender: SupportMessageSenderType =
                rawSender === 'user' || rawSender === 'ai' || rawSender === 'admin'
                  ? rawSender
                  : 'system';
              msgStats.set(cId, {
                last_message_preview: String(m.content || '').slice(0, 180),
                last_message_sender: sender,
                message_count: 1,
              });
            } else {
              existing.message_count += 1;
            }
          }
        }
      }

      const priority: Record<SupportConversationMode, number> = {
        waiting_admin: 0,
        human: 1,
        ai: 2,
        closed: 3,
      };

      return rows
        .map((row) => {
          const uid = toUuidOrNull(row.user_id as EntityId | null | undefined);
          const convId = Number(row.id);
          const stats = msgStats.get(convId) ?? { message_count: 0 };
          return formatSupportConversationRowSupabase(
            row,
            uid ? usersMap.get(uid) : undefined,
            stats
          );
        })
        .sort((a, b) => {
          const pDiff = priority[a.mode] - priority[b.mode];
          if (pDiff !== 0) return pDiff;
          const timeDiff =
            new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
          if (timeDiff !== 0) return timeDiff;
          return b.id - a.id;
        });
    },

    async getAdminSupportOverview(): Promise<SupportOverviewStats> {
      const supabase = client();
      const emptyStats: SupportOverviewStats = {
        waitingCount: 0,
        humanCount: 0,
        aiCount: 0,
        closedCount: 0,
        unreadTotal: 0,
      };

      const [waitingRes, humanRes, aiRes, closedRes, unreadRes] = await Promise.all([
        supabase
          .from('support_conversations')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'open')
          .eq('mode', 'waiting_admin'),
        supabase
          .from('support_conversations')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'open')
          .eq('mode', 'human'),
        supabase
          .from('support_conversations')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'open')
          .eq('mode', 'ai'),
        supabase
          .from('support_conversations')
          .select('id', { count: 'exact', head: true })
          .or('status.eq.closed,mode.eq.closed'),
        supabase
          .from('support_conversations')
          .select('unread_for_admin')
          .eq('status', 'open'),
      ]);

      const errors = [
        waitingRes.error,
        humanRes.error,
        aiRes.error,
        closedRes.error,
        unreadRes.error,
      ].filter(Boolean);

      if (errors.length > 0) {
        if (errors.some((e) => isSchemaNotMigratedError(e))) {
          return emptyStats;
        }
        throw new Error(formatPgError(errors[0]!, 'getAdminSupportOverview'));
      }

      const unreadTotal = (unreadRes.data || []).reduce(
        (sum, row) => sum + Number((row as Record<string, unknown>).unread_for_admin || 0),
        0
      );

      return {
        waitingCount: Number(waitingRes.count || 0),
        humanCount: Number(humanRes.count || 0),
        aiCount: Number(aiRes.count || 0),
        closedCount: Number(closedRes.count || 0),
        unreadTotal,
      };
    },

    async listPublicAdProducts() {
      const supabase = client();
      const res = await supabase
        .from('ad_products')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true });
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listPublicAdProducts', res.status));
      }
      const occupied = await getSupabaseOccupiedSlotKeys();
      return (res.data || []).map((r) =>
        formatAdProductPublicSupabase(r as Record<string, unknown>, occupied)
      );
    },

    async listAdminAdProducts() {
      const supabase = client();
      const res = await supabase
        .from('ad_products')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true });
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listAdminAdProducts', res.status));
      }
      const occupied = await getSupabaseOccupiedSlotKeys();
      return (res.data || []).map((r) =>
        formatAdProductAdminSupabase(r as Record<string, unknown>, occupied)
      );
    },

    async updateAdminAdProduct(keyOrId, input) {
      const supabase = client();
      const idNum = toPositiveInt(keyOrId);
      const getRes = idNum
        ? await supabase.from('ad_products').select('*').eq('id', idNum).maybeSingle()
        : await supabase.from('ad_products').select('*').eq('product_key', String(keyOrId)).maybeSingle();
      if (getRes.error) {
        if (isSchemaNotMigratedError(getRes.error)) return null;
        throw new Error(formatPgError(getRes.error, 'updateAdminAdProduct:get', getRes.status));
      }
      const existing = getRes.data as Record<string, unknown> | null;
      if (!existing) return null;

      const nowIso = new Date().toISOString();
      const updated = assertSingle(
        await supabase
          .from('ad_products')
          .update({
            name: input.name !== undefined ? input.name.trim() : String(existing.name),
            description:
              input.description !== undefined
                ? input.description.trim()
                : String(existing.description),
            price_tl:
              input.price_tl !== undefined
                ? Math.max(0, Number(input.price_tl))
                : Number(existing.price_tl),
            duration_days: FIXED_AD_DURATION_DAYS,
            is_active:
              input.is_active !== undefined ? Boolean(input.is_active) : Boolean(existing.is_active),
            updated_at: nowIso,
          })
          .eq('id', Number(existing.id))
          .select('*')
          .single(),
        'updateAdminAdProduct:update'
      );

      const occupied = await getSupabaseOccupiedSlotKeys();
      return formatAdProductAdminSupabase(updated, occupied);
    },

    async createUserAdOrder(userId, input) {
      const cleanUid = toUuidOrNull(userId);
      if (!cleanUid) {
        return { ok: false, code: 'NOT_FOUND', error: 'Kullanıcı bulunamadı.' };
      }

      const supabase = client();
      const occupied = await getSupabaseOccupiedSlotKeys();

      const prodRes = await supabase
        .from('ad_products')
        .select('*')
        .eq('product_key', input.product_key)
        .maybeSingle();
      if (prodRes.error) {
        if (isSchemaNotMigratedError(prodRes.error)) {
          return { ok: false, code: 'NOT_FOUND', error: 'Reklam sipariş tabloları henüz güncellenmedi.' };
        }
        throw new Error(formatPgError(prodRes.error, 'createUserAdOrder:product', prodRes.status));
      }
      const product = prodRes.data as Record<string, unknown> | null;
      if (!product) {
        return { ok: false, code: 'NOT_FOUND', error: 'Seçilen reklam ürünü bulunamadı.' };
      }
      if (!Boolean(product.is_active)) {
        return { ok: false, code: 'INACTIVE', error: 'Bu reklam ürünü şu anda satışa kapalıdır.' };
      }

      let candidateSliders: AdPlacementSlotKey[] = [];
      let initialSlots: AdPlacementSlotKey[] = [];
      if (input.product_key === 'wide_package') {
        if (!WIDE_PACKAGE_SLOTS.every((s) => !occupied.has(s))) {
          return {
            ok: false,
            code: 'CONFLICT',
            error:
              'Geniş Reklam Alanı Paketi (Sol + Sağ + Üst) için alanlardan en az biri şu anda dolu veya rezerve edilmiş durumda.',
          };
        }
        initialSlots = [...WIDE_PACKAGE_SLOTS];
      } else if (input.product_key === 'popup_ad') {
        if (!POPUP_AD_SLOTS.every((s) => !occupied.has(s))) {
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Giriş Pop-up Reklamı alanı şu anda dolu veya rezerve edilmiş durumda.',
          };
        }
        initialSlots = [...POPUP_AD_SLOTS];
      } else {
        candidateSliders = SLIDER_AD_SLOTS.filter((s) => !occupied.has(s));
        if (candidateSliders.length === 0) {
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Orta alan slider reklamlarının tamamı şu anda dolu veya rezerve edilmiş durumda.',
          };
        }
        initialSlots = [candidateSliders[0]];
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const reservationExpiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
      const orderCode = generateAdOrderCode();

      const insertedOrder = assertSingle(
        await supabase
          .from('ad_orders')
          .insert({
            order_code: orderCode,
            user_id: cleanUid,
            product_id: Number(product.id),
            product_key: input.product_key,
            product_name_snapshot: String(product.name),
            allocated_slots: initialSlots,
            server_name: input.server_name,
            contact_name: input.contact_name,
            contact_info: input.contact_info,
            ad_title: input.ad_title,
            ad_description: input.ad_description,
            image_url: input.image_url,
            image_asset_id: input.image_asset_id,
            target_url: input.target_url,
            price_tl: Number(product.price_tl),
            duration_days: FIXED_AD_DURATION_DAYS,
            payment_method: input.payment_method,
            sender_name: input.sender_name,
            payment_status: 'pending',
            order_status: 'pending_payment',
            reservation_expires_at: reservationExpiresAt,
            created_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single(),
        'createUserAdOrder:insertOrder'
      );

      const orderId = Number(insertedOrder.id);

      // Atomic reservation insert protected by idx_ad_slot_reservations_unique_busy
      if (input.product_key === 'slider_ad') {
        let lockedSlot: AdPlacementSlotKey | null = null;
        for (const sliderSlot of candidateSliders) {
          const resvInsert = await supabase.from('ad_slot_reservations').insert({
            order_id: orderId,
            slot_key: sliderSlot,
            status: 'reserved',
            expires_at: reservationExpiresAt,
            created_at: nowIso,
            updated_at: nowIso,
          });
          if (!resvInsert.error) {
            lockedSlot = sliderSlot;
            break;
          }
          if (!isPgUniqueViolation(resvInsert.error)) {
            await supabase.from('ad_orders').delete().eq('id', orderId);
            throw new Error(formatPgError(resvInsert.error, 'createUserAdOrder:sliderLock', resvInsert.status));
          }
        }
        if (!lockedSlot) {
          await supabase.from('ad_orders').delete().eq('id', orderId);
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Orta alan slider reklamlarının tamamı şu anda dolu veya rezerve edilmiş durumda.',
          };
        }
        if (lockedSlot !== initialSlots[0]) {
          await supabase
            .from('ad_orders')
            .update({ allocated_slots: [lockedSlot], updated_at: nowIso })
            .eq('id', orderId);
        }
      } else {
        for (const slotKey of initialSlots) {
          const resvInsert = await supabase.from('ad_slot_reservations').insert({
            order_id: orderId,
            slot_key: slotKey,
            status: 'reserved',
            expires_at: reservationExpiresAt,
            created_at: nowIso,
            updated_at: nowIso,
          });
          if (resvInsert.error) {
            await supabase.from('ad_slot_reservations').delete().eq('order_id', orderId);
            await supabase.from('ad_orders').delete().eq('id', orderId);
            if (isPgUniqueViolation(resvInsert.error)) {
              return {
                ok: false,
                code: 'CONFLICT',
                error: 'Seçilen reklam alanı eş zamanlı başka bir sipariş tarafından ayrıldı.',
              };
            }
            throw new Error(formatPgError(resvInsert.error, 'createUserAdOrder:lock', resvInsert.status));
          }
        }
      }

      return { ok: true, order: formatUserAdOrderSupabase(insertedOrder) };
    },

    async listUserAdOrders(userId) {
      await expireEndedSupabaseAds();
      const cleanUid = toUuidOrNull(userId);
      if (!cleanUid) return [];
      const supabase = client();
      const res = await supabase
        .from('ad_orders')
        .select('*')
        .eq('user_id', cleanUid)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listUserAdOrders', res.status));
      }
      return (res.data || []).map((r) => formatUserAdOrderSupabase(r as Record<string, unknown>));
    },

    async cancelUserAdOrder(userId, orderId) {
      await expireEndedSupabaseAds();
      const cleanUid = toUuidOrNull(userId);
      const idNum = toPositiveInt(orderId);
      if (!cleanUid || !idNum) return false;

      const supabase = client();
      const res = await supabase
        .from('ad_orders')
        .select('*')
        .eq('id', idNum)
        .eq('user_id', cleanUid)
        .maybeSingle();
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return false;
        throw new Error(formatPgError(res.error, 'cancelUserAdOrder:get', res.status));
      }
      const existing = res.data as Record<string, unknown> | null;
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
      assertOk(
        await supabase
          .from('ad_orders')
          .update({
            order_status: 'cancelled',
            payment_status: 'cancelled',
            rejection_reason: 'Sipariş kullanıcı tarafından iptal edildi.',
            updated_at: nowIso,
          })
          .eq('id', idNum),
        'cancelUserAdOrder:update'
      );

      await supabase
        .from('ad_slot_reservations')
        .update({ status: 'released', updated_at: nowIso })
        .eq('order_id', idNum)
        .in('status', ['reserved', 'active']);

      return true;
    },

    async listAdminAdOrders() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const res = await supabase
        .from('ad_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) return [];
        throw new Error(formatPgError(res.error, 'listAdminAdOrders', res.status));
      }
      const rows = (res.data || []) as Array<Record<string, unknown>>;
      const usersMap = await fetchUsersMap(
        rows.map((r) => String(r.user_id || '')).filter(Boolean)
      );
      const priority: Record<string, number> = {
        awaiting_approval: 0,
        pending_payment: 1,
        active: 2,
        paused: 3,
      };
      return rows
        .map((r) => formatAdminAdOrderSupabase(r, usersMap.get(String(r.user_id || ''))))
        .sort((a, b) => {
          const pA = priority[a.order_status] ?? 4;
          const pB = priority[b.order_status] ?? 4;
          if (pA !== pB) return pA - pB;
          return b.id - a.id;
        });
    },

    async reviewAdminAdOrder(orderId, adminId, action, opts) {
      await expireEndedSupabaseAds();
      const idNum = toPositiveInt(orderId);
      const cleanAdminId = toUuidOrNull(adminId);
      if (!idNum || !cleanAdminId) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const supabase = client();
      const res = await supabase.from('ad_orders').select('*').eq('id', idNum).maybeSingle();
      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) {
          return { ok: false, code: 'NOT_FOUND', error: 'Reklam sipariş tabloları henüz güncellenmedi.' };
        }
        throw new Error(formatPgError(res.error, 'reviewAdminAdOrder:get', res.status));
      }
      const existing = res.data as Record<string, unknown> | null;
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const allocatedSlots = parseJsonSafe<AdPlacementSlotKey[]>(existing.allocated_slots, []);

      const enrichOrder = async (row: Record<string, unknown>): Promise<AdminAdOrderRecord> => {
        const usersMap = await fetchUsersMap([String(row.user_id || '')].filter(Boolean));
        return formatAdminAdOrderSupabase(row, usersMap.get(String(row.user_id || '')));
      };

      if (action === 'confirm_payment') {
        const nextOrderStatus =
          String(existing.order_status) === 'pending_payment'
            ? 'awaiting_approval'
            : String(existing.order_status);
        const updated = assertSingle(
          await supabase
            .from('ad_orders')
            .update({
              payment_status: 'paid',
              order_status: nextOrderStatus,
              payment_verified_by: cleanAdminId,
              payment_verified_at: nowIso,
              admin_note: opts?.admin_note ?? existing.admin_note,
              updated_at: nowIso,
            })
            .eq('id', idNum)
            .select('*')
            .single(),
          'reviewAdminAdOrder:confirmPayment'
        );
        return { ok: true, order: await enrichOrder(updated) };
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

        // Verify no conflicting placement or reservation holds any allocated slot
        const [placeCheck, resvCheck] = await Promise.all([
          supabase
            .from('ad_placements')
            .select('slot_key, order_id, ends_at')
            .in('slot_key', allocatedSlots)
            .eq('is_active', true)
            .eq('status', 'active'),
          supabase
            .from('ad_slot_reservations')
            .select('slot_key, order_id, expires_at')
            .in('slot_key', allocatedSlots)
            .in('status', ['reserved', 'active'])
            .neq('order_id', idNum),
        ]);

        for (const p of (placeCheck.data || []) as Array<Record<string, unknown>>) {
          const endsMs = parseTimestampUtcMs(p.ends_at != null ? String(p.ends_at) : null);
          if ((endsMs === null || endsMs > nowMs) && (p.order_id == null || Number(p.order_id) !== idNum)) {
            return {
              ok: false,
              code: 'CONFLICT',
              error: `Reklam alanı (${String(p.slot_key)}) şu anda başka bir aktif reklam tarafından kullanılıyor.`,
            };
          }
        }
        for (const rv of (resvCheck.data || []) as Array<Record<string, unknown>>) {
          const expMs = parseTimestampUtcMs(rv.expires_at != null ? String(rv.expires_at) : null);
          if (expMs === null || expMs > nowMs) {
            return {
              ok: false,
              code: 'CONFLICT',
              error: `Reklam alanı (${String(rv.slot_key)}) başka bir aktif sipariş için rezerve edilmiş.`,
            };
          }
        }

        const startsAt = nowIso;
        const endsAt = new Date(nowMs + FIXED_AD_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();

        const updated = assertSingle(
          await supabase
            .from('ad_orders')
            .update({
              payment_status: 'paid',
              order_status: 'active',
              starts_at: startsAt,
              ends_at: endsAt,
              payment_verified_by: existing.payment_verified_by ?? cleanAdminId,
              payment_verified_at: existing.payment_verified_at ?? nowIso,
              approved_by: cleanAdminId,
              approved_at: nowIso,
              admin_note: opts?.admin_note ?? existing.admin_note,
              rejection_reason: null,
              updated_at: nowIso,
            })
            .eq('id', idNum)
            .select('*')
            .single(),
          'reviewAdminAdOrder:activateOrder'
        );

        await supabase
          .from('ad_slot_reservations')
          .update({ status: 'released', updated_at: nowIso })
          .eq('order_id', idNum);

        for (const slotKey of allocatedSlots) {
          await supabase.from('ad_slot_reservations').insert({
            order_id: idNum,
            slot_key: slotKey,
            status: 'active',
            expires_at: endsAt,
            created_at: nowIso,
            updated_at: nowIso,
          });

          const slotPatch = {
            is_active: true,
            status: 'active',
            order_id: idNum,
            campaign_id: null,
            title: String(existing.ad_title || ''),
            subtitle: String(existing.ad_description || ''),
            image_url: String(existing.image_url || ''),
            target_url: String(existing.target_url || ''),
            starts_at: startsAt,
            ends_at: endsAt,
            updated_at: nowIso,
          };

          await supabase.from('ad_placements').update(slotPatch).eq('slot_key', slotKey);
          const pairedMobile =
            slotKey === 'desktop_top'
              ? 'mobile_top'
              : slotKey === 'desktop_popup'
                ? 'mobile_popup'
                : null;
          if (pairedMobile) {
            await supabase.from('ad_placements').update(slotPatch).eq('slot_key', pairedMobile);
          }
        }

        if (existing.image_asset_id != null) {
          await supabase
            .from('ad_media_assets')
            .update({ approval_status: 'approved' })
            .eq('id', Number(existing.image_asset_id));
        }

        return { ok: true, order: await enrichOrder(updated) };
      }

      if (action === 'pause') {
        const updated = assertSingle(
          await supabase
            .from('ad_orders')
            .update({
              order_status: 'paused',
              admin_note: opts?.admin_note ?? existing.admin_note,
              updated_at: nowIso,
            })
            .eq('id', idNum)
            .select('*')
            .single(),
          'reviewAdminAdOrder:pause'
        );

        await supabase
          .from('ad_placements')
          .update({ is_active: false, status: 'inactive', updated_at: nowIso })
          .eq('order_id', idNum);

        return { ok: true, order: await enrichOrder(updated) };
      }

      // reject, cancel, fail_payment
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

      const updated = assertSingle(
        await supabase
          .from('ad_orders')
          .update({
            order_status: nextOrderStatus,
            payment_status: nextPaymentStatus,
            rejection_reason: reason,
            admin_note: opts?.admin_note ?? existing.admin_note,
            updated_at: nowIso,
          })
          .eq('id', idNum)
          .select('*')
          .single(),
        'reviewAdminAdOrder:reject'
      );

      await supabase
        .from('ad_slot_reservations')
        .update({ status: 'released', updated_at: nowIso })
        .eq('order_id', idNum)
        .in('status', ['reserved', 'active']);

      await supabase
        .from('ad_placements')
        .update({ is_active: false, status: 'inactive', order_id: null, updated_at: nowIso })
        .eq('order_id', idNum);

      return { ok: true, order: await enrichOrder(updated) };
    },
  };
}
