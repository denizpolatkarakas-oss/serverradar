import {
  formatShortDateIstanbul,
  getIstanbulDateKey,
  getIstanbulIsoWeekKey,
  getIstanbulMonthKey,
  parseTimestampUtcMs,
} from '../shared/timezone.ts';
import {
  computeAutoMetricsStep,
  getDueStageNumber,
  isAutoMetricsEnabled,
  MAX_AUTO_METRICS_STAGE,
} from './auto-metrics.ts';
import { slugifyTr } from './auth.ts';
import { isSafeStorageKey } from './storage-shared.ts';
import type {
  AdAreaKey,
  AdDurationType,
  AdItemApprovalStatus,
  AdMediaAssetRecord,
  AdOrderItemRecord,
  AdOrderPaymentStatus,
  AdOrderStatus,
  AdPlacementRecord,
  AdPlacementSlotKey,
  AdProductKey,
  AdSpaceActiveAdSummary,
  AdSpaceRecord,
  AdminAdOrderRecord,
  AdminAdProductRecord,
  AdminAdProductUpdateInput,
  AdminAdSpaceUpdateInput,
  AdProductAreaDetail,
  AuthUserRecord,
  AuthUserWithHash,
  BankSettingsRecord,
  CreateAdOrderInput,
  DataStore,
  EntityId,
  ExpiredServerListFilters,
  ExpiredServerSort,
  PublicAdProductRecord,
  SellableAdProductKey,
  ServerListingStatus,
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
const SERVER_LISTING_DURATION_DAYS = 14;
const SERVER_LISTING_DURATION_MS = SERVER_LISTING_DURATION_DAYS * 86400000;

function computeListingWindow(nowMs = Date.now()): { startsAt: string; endsAt: string } {
  return {
    startsAt: new Date(nowMs).toISOString(),
    endsAt: new Date(nowMs + SERVER_LISTING_DURATION_MS).toISOString(),
  };
}

function isServerListingActiveRow(row: Record<string, unknown>): boolean {
  return String(row.listing_status || 'active') !== 'expired';
}

const WIDE_BUNDLE_AREAS: AdAreaKey[] = ['top_banner', 'left_sidebar', 'right_sidebar'];
const SELLABLE_PRODUCT_ORDER: SellableAdProductKey[] = [
  'wide_package',
  'popup_ad',
  'slider_ad',
  'in_list',
  'above_footer',
];

const SELLABLE_PRODUCT_DEFINITIONS: Record<
  SellableAdProductKey,
  {
    productKey: SellableAdProductKey;
    defaultName: string;
    defaultDescription: string;
    defaultPriceTl: number;
    sortOrder: number;
    areaKeys: AdAreaKey[];
    slotKeys: AdPlacementSlotKey[];
    dimensionsText: string;
    supportedRatios: string;
  }
> = {
  wide_package: {
    productKey: 'wide_package',
    defaultName: 'Yan + Üst Reklam Paketi',
    defaultDescription:
      'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını tek siparişte birleştiren tam sayfa kapsama paketi.',
    defaultPriceTl: 4500,
    sortOrder: 1,
    areaKeys: ['top_banner', 'left_sidebar', 'right_sidebar'],
    slotKeys: ['desktop_top', 'desktop_left', 'desktop_right', 'mobile_top', 'mobile_inline'],
    dimensionsText: 'Üst: 1200×120 · Sol/Sağ: 160×600 (veya 250×600)',
    supportedRatios: 'Üst: 10:1 / 8:1 · Yan: 1:3 / 2:5',
  },
  popup_ad: {
    productKey: 'popup_ad',
    defaultName: 'Giriş Popup Reklamı',
    defaultDescription:
      'Ziyaretçi siteye ilk girdiğinde açılan yüksek görünürlüklü tam odak karşılama popup reklamı.',
    defaultPriceTl: 2200,
    sortOrder: 2,
    areaKeys: ['entry_popup'],
    slotKeys: ['desktop_popup', 'mobile_popup'],
    dimensionsText: '640×420 / 600×500 (Masaüstü & Mobil)',
    supportedRatios: '16:10 · 4:3 · 1:1',
  },
  slider_ad: {
    productKey: 'slider_ad',
    defaultName: 'Orta Alan Reklamı',
    defaultDescription:
      'Ana sayfanın orta vitrin bölümünde ve döngüsel slider alanında yer alan geniş tanıtım afişi.',
    defaultPriceTl: 1800,
    sortOrder: 3,
    areaKeys: ['center_area'],
    slotKeys: [
      'center_area',
      'home_slider_1',
      'home_slider_2',
      'home_slider_3',
      'home_slider_4',
      'home_slider_5',
    ],
    dimensionsText: '1200×320 / 970×250 (Yatay Vitrin & Slider)',
    supportedRatios: '16:5 · 4:1 · 3.75:1',
  },
  in_list: {
    productKey: 'in_list',
    defaultName: 'Liste İçi Reklam',
    defaultDescription:
      'Sunucu listelerinin arasında kart düzeniyle uyumlu şekilde konumlanan yüksek etkileşimli sponsorlu şerit.',
    defaultPriceTl: 1400,
    sortOrder: 4,
    areaKeys: ['in_list'],
    slotKeys: ['in_list'],
    dimensionsText: '1120×160 (Sunucu Listesi Kartı)',
    supportedRatios: '7:1 · 6:1 · 16:3',
  },
  above_footer: {
    productKey: 'above_footer',
    defaultName: 'Footer Üstü Reklamı',
    defaultDescription:
      'Sayfanın en alt kısmında footer bölümünün hemen üzerinde yer alan tam genişlikli kapanış bannerı.',
    defaultPriceTl: 1300,
    sortOrder: 5,
    areaKeys: ['above_footer'],
    slotKeys: ['above_footer'],
    dimensionsText: '1200×160 / 970×150 (Alt Geniş Banner)',
    supportedRatios: '8:1 · 6:1 · 16:3',
  },
};

function resolveSellableProductKeyFromAny(raw: string): SellableAdProductKey | null {
  const key = raw.trim();
  if (key === 'wide_package' || key === 'popup_ad' || key === 'slider_ad' || key === 'in_list' || key === 'above_footer') {
    return key;
  }
  if (key === 'entry_popup') return 'popup_ad';
  if (key === 'center_area') return 'slider_ad';
  return null;
}

const AD_AREA_DEFINITIONS: Record<
  AdAreaKey,
  {
    areaKey: AdAreaKey;
    canonicalSlot: AdPlacementSlotKey;
    pairedSlots: AdPlacementSlotKey[];
    defaultName: string;
    displayOrder: number;
  }
> = {
  top_banner: {
    areaKey: 'top_banner',
    canonicalSlot: 'desktop_top',
    pairedSlots: ['desktop_top', 'mobile_top'],
    defaultName: 'Üst Banner Reklamı',
    displayOrder: 1,
  },
  left_sidebar: {
    areaKey: 'left_sidebar',
    canonicalSlot: 'desktop_left',
    pairedSlots: ['desktop_left'],
    defaultName: 'Sol Sidebar Reklamı',
    displayOrder: 2,
  },
  right_sidebar: {
    areaKey: 'right_sidebar',
    canonicalSlot: 'desktop_right',
    pairedSlots: ['desktop_right', 'mobile_inline'],
    defaultName: 'Sağ Sidebar Reklamı',
    displayOrder: 3,
  },
  entry_popup: {
    areaKey: 'entry_popup',
    canonicalSlot: 'desktop_popup',
    pairedSlots: ['desktop_popup', 'mobile_popup'],
    defaultName: 'Giriş Popup Reklamı',
    displayOrder: 4,
  },
  center_area: {
    areaKey: 'center_area',
    canonicalSlot: 'center_area',
    pairedSlots: [
      'center_area',
      'home_slider_1',
      'home_slider_2',
      'home_slider_3',
      'home_slider_4',
      'home_slider_5',
    ],
    defaultName: 'Orta Alan Reklamı',
    displayOrder: 5,
  },
  in_list: {
    areaKey: 'in_list',
    canonicalSlot: 'in_list',
    pairedSlots: ['in_list'],
    defaultName: 'Liste İçi Reklam',
    displayOrder: 6,
  },
  above_footer: {
    areaKey: 'above_footer',
    canonicalSlot: 'above_footer',
    pairedSlots: ['above_footer'],
    defaultName: 'Footer Üstü Reklamı',
    displayOrder: 7,
  },
};

const AD_AREA_ORDER: AdAreaKey[] = [
  'top_banner',
  'left_sidebar',
  'right_sidebar',
  'entry_popup',
  'center_area',
  'in_list',
  'above_footer',
];

function slotKeyToAreaKey(slotKey: string): AdAreaKey {
  if (slotKey === 'desktop_top' || slotKey === 'mobile_top') return 'top_banner';
  if (slotKey === 'desktop_left') return 'left_sidebar';
  if (slotKey === 'desktop_right' || slotKey === 'mobile_inline') return 'right_sidebar';
  if (slotKey === 'desktop_popup' || slotKey === 'mobile_popup') return 'entry_popup';
  if (slotKey === 'in_list') return 'in_list';
  if (slotKey === 'above_footer') return 'above_footer';
  return 'center_area';
}

function toPublicAdProductSupabase(p: AdminAdProductRecord): PublicAdProductRecord {
  return {
    id: p.id,
    product_key: p.product_key,
    name: p.name,
    description: p.description,
    price_tl: p.price_tl,
    duration_days: FIXED_AD_DURATION_DAYS,
    is_active: p.is_active,
    is_for_sale: p.is_for_sale,
    max_concurrent_ads: p.max_concurrent_ads,
    active_ads_count: p.active_ads_count,
    reserved_ads_count: p.reserved_ads_count,
    is_available: p.is_available,
    availability_status: p.availability_status,
    area_keys: p.area_keys,
    slot_keys: p.slot_keys,
    dimensions_text: p.dimensions_text,
    supported_ratios: p.supported_ratios,
    sort_order: p.sort_order,
    area_details: p.area_details,
  };
}

function computeActiveDurationDays(startsAt: string | null, endsAt: string | null): number {
  if (!startsAt) return 0;
  const startMs = parseTimestampUtcMs(startsAt);
  if (startMs === null) return 0;
  const endMs = endsAt ? parseTimestampUtcMs(endsAt) : Date.now();
  const effectiveEnd = Math.min(Date.now(), endMs ?? Date.now());
  if (effectiveEnd <= startMs) return 0;
  return Math.max(1, Math.round((effectiveEnd - startMs) / 86400000));
}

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

function isMissingRpcFunctionError(err: PgErrorLike | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('function public.apply_server_auto_boost_stage')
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
    listing_status: (row.listing_status === 'expired' ? 'expired' : 'active') as ServerListingStatus,
    published_at: row.published_at ? String(row.published_at) : null,
    listing_starts_at: row.listing_starts_at ? String(row.listing_starts_at) : null,
    listing_ends_at: row.listing_ends_at ? String(row.listing_ends_at) : null,
    expired_at: row.expired_at ? String(row.expired_at) : null,
    created_at: String(row.created_at),
  };
}

function formatAdminServerRow(
  row: Record<string, unknown>,
  ownerMeta?: { username?: string; email?: string; full_name?: string }
) {
  const base = formatServerRow(row);
  const autoVotes = Math.max(0, Number(row.auto_votes || 0));
  const autoViews = Math.max(0, Number(row.auto_views || 0));
  return {
    ...base,
    auto_boost_stage: Number(row.auto_boost_stage ?? 0),
    auto_votes: autoVotes,
    auto_views: autoViews,
    real_votes: Math.max(0, base.votes - autoVotes),
    real_views: Math.max(0, base.detail_views - autoViews),
    ...(ownerMeta !== undefined || row.owner_username !== undefined
      ? {
          owner_username:
            ownerMeta?.username ?? (row.owner_username ? String(row.owner_username) : null),
          owner_email: ownerMeta?.email ?? (row.owner_email ? String(row.owner_email) : null),
          owner_full_name:
            ownerMeta?.full_name ?? (row.owner_full_name ? String(row.owner_full_name) : null),
        }
      : {}),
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

// (legacy product formatters superseded by buildAdProductsSupabase)

function formatUserAdOrderSupabase(
  row: Record<string, unknown>,
  items: AdOrderItemRecord[] = [],
  orderStats?: { impressions: number; clicks: number }
): UserAdOrderRecord {
  const itemImps = items.reduce((acc, it) => acc + it.impressions, 0);
  const itemClicks = items.reduce((acc, it) => acc + it.clicks, 0);
  const imps = Math.max(itemImps, orderStats?.impressions ?? 0);
  const clicks = Math.max(itemClicks, orderStats?.clicks ?? 0);
  const startsAt = row.starts_at != null ? String(row.starts_at) : null;
  const endsAt = row.ends_at != null ? String(row.ends_at) : null;
  return {
    id: Number(row.id),
    order_code: String(row.order_code || ''),
    user_id: String(row.user_id || ''),
    product_id: row.product_id != null ? Number(row.product_id) : null,
    product_key: String(row.product_key || 'multi_space'),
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
    duration_days: Math.max(1, Number(row.duration_days || 7)),
    payment_method: row.payment_method === 'eft' ? 'eft' : 'bank_transfer',
    sender_name: String(row.sender_name || ''),
    payment_status: String(row.payment_status || 'pending') as AdOrderPaymentStatus,
    order_status: String(row.order_status || 'pending_payment') as AdOrderStatus,
    reservation_expires_at: row.reservation_expires_at != null ? String(row.reservation_expires_at) : null,
    starts_at: startsAt,
    ends_at: endsAt,
    admin_note: row.admin_note != null ? String(row.admin_note) : null,
    rejection_reason: row.rejection_reason != null ? String(row.rejection_reason) : null,
    impressions: imps,
    clicks,
    ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
    active_days: computeActiveDurationDays(startsAt, endsAt),
    items,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatAdminAdOrderSupabase(
  row: Record<string, unknown>,
  userMeta?: { username?: string; email?: string },
  items: AdOrderItemRecord[] = [],
  orderStats?: { impressions: number; clicks: number }
): AdminAdOrderRecord {
  return {
    ...formatUserAdOrderSupabase(row, items, orderStats),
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
  const slotKey = String(row.slot_key) as AdPlacementSlotKey;
  return {
    id: Number(row.id),
    slot_key: slotKey,
    area_key: row.area_key ? (String(row.area_key) as AdAreaKey) : slotKeyToAreaKey(slotKey),
    name: String(row.name || row.slot_key),
    device_type: row.device_type === 'mobile' ? 'mobile' : 'desktop',
    is_active: Boolean(row.is_active),
    area_is_active: row.area_is_active !== undefined ? Boolean(row.area_is_active) : true,
    is_for_sale: row.is_for_sale !== undefined ? Boolean(row.is_for_sale) : true,
    daily_price_tl: row.daily_price_tl != null ? Number(row.daily_price_tl) : undefined,
    weekly_price_tl: row.weekly_price_tl != null ? Number(row.weekly_price_tl) : undefined,
    monthly_price_tl: row.monthly_price_tl != null ? Number(row.monthly_price_tl) : undefined,
    max_concurrent_ads: row.max_concurrent_ads != null ? Number(row.max_concurrent_ads) : undefined,
    campaign_id: row.campaign_id != null ? Number(row.campaign_id) : null,
    order_id:
      row.order_id != null
        ? Number(row.order_id)
        : orderMeta?.order_id != null
          ? orderMeta.order_id
          : null,
    order_item_id: row.order_item_id != null ? Number(row.order_item_id) : null,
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

export function createSupabaseStore(
  getEnv?: () => SupabaseRuntimeEnv,
  options?: {
    autoMetricsEnabled?: boolean;
    clientFactory?: () => ReturnType<typeof getSupabaseServerClient>;
  }
): DataStore {
  const client = () =>
    options?.clientFactory ? options.clientFactory() : getSupabaseServerClient(getEnv?.());
  const resolveAutoEnabled = () => options?.autoMetricsEnabled ?? isAutoMetricsEnabled();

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
  ): Promise<Map<string, { username: string; email: string; full_name: string }>> {
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    const map = new Map<string, { username: string; email: string; full_name: string }>();
    if (uniqueIds.length === 0) return map;

    const supabase = client();
    const data = assertOk(
      await supabase.from('users').select('id, username, email, full_name').in('id', uniqueIds),
      'usersMap'
    );
    for (const row of data || []) {
      map.set(String(row.id), {
        username: String(row.username),
        email: String(row.email),
        full_name: String(row.full_name || ''),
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

  async function advanceDueSupabaseServerAutoMetrics(
    targetServerId?: number
  ): Promise<{ processedServers: number; appliedStages: number }> {
    if (!resolveAutoEnabled()) {
      return { processedServers: 0, appliedStages: 0 };
    }

    const supabase = client();
    const nowMs = Date.now();
    const buildCandQuery = (withListingFilter: boolean) => {
      let q = supabase
        .from('servers')
        .select(
          withListingFilter
            ? 'id, created_at, auto_boost_stage, auto_votes, auto_views, votes, detail_views, listing_status, listing_ends_at'
            : 'id, created_at, auto_boost_stage, auto_votes, auto_views, votes, detail_views'
        )
        .gte('auto_boost_stage', 0)
        .lt('auto_boost_stage', MAX_AUTO_METRICS_STAGE);
      if (withListingFilter) {
        q = q.eq('listing_status', 'active');
      }
      if (targetServerId && Number.isInteger(targetServerId) && targetServerId > 0) {
        q = q.eq('id', targetServerId);
      } else {
        q = q.order('id', { ascending: true });
      }
      return q;
    };

    let hasListingSchema = true;
    let candRes = await buildCandQuery(true);
    if (isSchemaNotMigratedError(candRes.error)) {
      hasListingSchema = false;
      candRes = await buildCandQuery(false);
    }
    if (isSchemaNotMigratedError(candRes.error)) {
      return { processedServers: 0, appliedStages: 0 };
    }
    if (candRes.error) {
      throw new Error(formatPgError(candRes.error, 'autoMetrics:candidates', candRes.status));
    }

    const rawCandidates = (candRes.data || []) as unknown as Array<Record<string, unknown>>;
    const candidates = rawCandidates.filter((cand) => {
      if (!isServerListingActiveRow(cand)) return false;
      const endsAt = cand.listing_ends_at ? parseTimestampUtcMs(String(cand.listing_ends_at)) : null;
      return endsAt === null || endsAt > nowMs;
    });
    if (candidates.length === 0) {
      return { processedServers: 0, appliedStages: 0 };
    }

    const avoidVotes = new Set<number>();
    const avoidViews = new Set<number>();
    const existingAutoRes = await supabase
      .from('servers')
      .select('auto_votes, auto_views')
      .gte('auto_boost_stage', 1)
      .order('id', { ascending: false })
      .limit(200);
    if (!existingAutoRes.error && Array.isArray(existingAutoRes.data)) {
      for (const r of existingAutoRes.data as Array<Record<string, unknown>>) {
        if (Number(r.auto_votes) > 0) avoidVotes.add(Number(r.auto_votes));
        if (Number(r.auto_views) > 0) avoidViews.add(Number(r.auto_views));
      }
    }

    let processedServers = 0;
    let appliedStages = 0;

    for (const cand of candidates) {
      const serverId = Number(cand.id);
      const dueStage = getDueStageNumber(cand.created_at as string | null | undefined, nowMs);
      let curStage = Number(cand.auto_boost_stage ?? 0);
      let prevAutoVotes = Math.max(0, Number(cand.auto_votes || 0));
      let prevAutoViews = Math.max(0, Number(cand.auto_views || 0));
      let currentVotes = Math.max(0, Number(cand.votes || 0));
      let currentViews = Math.max(0, Number(cand.detail_views || 0));

      if (curStage < 0 || curStage >= MAX_AUTO_METRICS_STAGE || dueStage <= curStage) {
        continue;
      }

      let touched = false;
      while (curStage < dueStage && curStage < MAX_AUTO_METRICS_STAGE) {
        const nextStage = curStage + 1;
        const step = computeAutoMetricsStep(
          nextStage,
          prevAutoVotes,
          prevAutoViews,
          avoidVotes,
          avoidViews
        );
        if (!step) break;

        let casWonRow: Record<string, unknown> | null = null;
        const rpcRes = await supabase.rpc('apply_server_auto_boost_stage', {
          p_server_id: serverId,
          p_expected_stage: curStage,
          p_next_stage: step.stage,
          p_next_auto_votes: step.nextAutoVotes,
          p_next_auto_views: step.nextAutoViews,
        });

        if (!rpcRes.error) {
          const rows = Array.isArray(rpcRes.data)
            ? (rpcRes.data as Array<Record<string, unknown>>)
            : rpcRes.data
              ? [rpcRes.data as Record<string, unknown>]
              : [];
          casWonRow = rows[0] || null;
        } else if (isMissingRpcFunctionError(rpcRes.error)) {
          let casQuery = supabase
            .from('servers')
            .update({
              auto_boost_stage: step.stage,
              auto_votes: step.nextAutoVotes,
              auto_views: step.nextAutoViews,
              votes: currentVotes + step.voteDelta,
              detail_views: currentViews + step.viewDelta,
            })
            .eq('id', serverId)
            .eq('auto_boost_stage', curStage);
          if (hasListingSchema) {
            casQuery = casQuery.eq('listing_status', 'active');
          }
          const fallbackUpd = await casQuery.select(
            'id, auto_boost_stage, auto_votes, auto_views, votes, detail_views'
          );

          if (isSchemaNotMigratedError(fallbackUpd.error)) {
            return { processedServers, appliedStages };
          }
          if (fallbackUpd.error) {
            throw new Error(formatPgError(fallbackUpd.error, 'autoMetrics:cas', fallbackUpd.status));
          }
          const rows = (fallbackUpd.data || []) as Array<Record<string, unknown>>;
          casWonRow = rows[0] || null;
        } else if (isSchemaNotMigratedError(rpcRes.error)) {
          return { processedServers, appliedStages };
        } else {
          throw new Error(formatPgError(rpcRes.error, 'autoMetrics:rpc', rpcRes.status));
        }

        if (casWonRow) {
          curStage = Number(casWonRow.auto_boost_stage ?? step.stage);
          prevAutoVotes = Math.max(0, Number(casWonRow.auto_votes ?? step.nextAutoVotes));
          prevAutoViews = Math.max(0, Number(casWonRow.auto_views ?? step.nextAutoViews));
          currentVotes = Math.max(0, Number(casWonRow.votes ?? currentVotes + step.voteDelta));
          currentViews = Math.max(0, Number(casWonRow.detail_views ?? currentViews + step.viewDelta));
          appliedStages += 1;
          touched = true;
        } else {
          const latestRes = await supabase
            .from('servers')
            .select(
              hasListingSchema
                ? 'id, auto_boost_stage, auto_votes, auto_views, votes, detail_views, listing_status'
                : 'id, auto_boost_stage, auto_votes, auto_views, votes, detail_views'
            )
            .eq('id', serverId)
            .maybeSingle();
          const latest = latestRes.data as Record<string, unknown> | null;
          if (
            !latest ||
            Number(latest.auto_boost_stage) < 0 ||
            !isServerListingActiveRow(latest)
          ) {
            break;
          }
          curStage = Number(latest.auto_boost_stage);
          prevAutoVotes = Math.max(0, Number(latest.auto_votes || 0));
          prevAutoViews = Math.max(0, Number(latest.auto_views || 0));
          currentVotes = Math.max(0, Number(latest.votes || 0));
          currentViews = Math.max(0, Number(latest.detail_views || 0));
        }
      }

      if (touched) processedServers += 1;
    }

    return { processedServers, appliedStages };
  }

  async function expireEndedSupabaseAds(): Promise<{
    expiredCampaigns: number;
    expiredPlacements: number;
    expiredServers: number;
  }> {
    const supabase = client();
    const nowIso = new Date().toISOString();

    // Expire due 14-day server listings FIRST so auto-metrics skips them immediately
    const srvListingExpRes = await supabase
      .from('servers')
      .update({ listing_status: 'expired', expired_at: nowIso })
      .eq('listing_status', 'active')
      .not('listing_ends_at', 'is', null)
      .lte('listing_ends_at', nowIso)
      .select('id');
    const expiredServers =
      !srvListingExpRes.error && Array.isArray(srvListingExpRes.data)
        ? srvListingExpRes.data.length
        : 0;

    await advanceDueSupabaseServerAutoMetrics();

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
      .update({ status: 'expired', is_active: false, order_id: null, order_item_id: null, updated_at: nowIso })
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

    // Expire active order items whose schedule ended
    const expItemsRes = await supabase
      .from('ad_order_items')
      .update({ item_status: 'expired', updated_at: nowIso })
      .eq('item_status', 'active')
      .not('ends_at', 'is', null)
      .lte('ends_at', nowIso)
      .select('id');

    // Expire active ad_orders and unpaid 24-hour reservation holds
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

        if (!isSchemaNotMigratedError(expItemsRes.error)) {
          await supabase
            .from('ad_order_items')
            .update({ item_status: 'expired', updated_at: nowIso })
            .in('order_id', expiredOrderIds)
            .in('item_status', ['pending_payment', 'awaiting_approval', 'active']);
        }
      }
    }

    return {
      expiredCampaigns: Array.isArray(campRes.data) ? campRes.data.length : 0,
      expiredPlacements: Array.isArray(placeRes.data) ? placeRes.data.length : 0,
      expiredServers,
    };
  }

  async function fetchOrderItemsWithStatsSupabase(orderIds: number[]): Promise<Map<number, AdOrderItemRecord[]>> {
    const result = new Map<number, AdOrderItemRecord[]>();
    if (orderIds.length === 0) return result;
    const supabase = client();
    const itemRes = await supabase
      .from('ad_order_items')
      .select('*')
      .in('order_id', orderIds)
      .order('id', { ascending: true });
    if (isSchemaNotMigratedError(itemRes.error) || !itemRes.data) return result;
    const itemRows = itemRes.data as Array<Record<string, unknown>>;
    const itemIds = itemRows.map((r) => Number(r.id));
    const statMap = new Map<number, { impressions: number; clicks: number }>();

    if (itemIds.length > 0) {
      const evRes = await supabase
        .from('advertisement_events')
        .select('order_item_id, event_type')
        .in('order_item_id', itemIds);
      if (!isSchemaNotMigratedError(evRes.error) && evRes.data) {
        for (const ev of evRes.data as Array<Record<string, unknown>>) {
          const iid = Number(ev.order_item_id);
          const cur = statMap.get(iid) || { impressions: 0, clicks: 0 };
          if (ev.event_type === 'impression') cur.impressions += 1;
          else if (ev.event_type === 'click') cur.clicks += 1;
          statMap.set(iid, cur);
        }
      }
    }

    for (const r of itemRows) {
      const iid = Number(r.id);
      const oid = Number(r.order_id);
      const st = statMap.get(iid) || { impressions: 0, clicks: 0 };
      const startsAt = r.starts_at ? String(r.starts_at) : null;
      const endsAt = r.ends_at ? String(r.ends_at) : null;
      const item: AdOrderItemRecord = {
        id: iid,
        order_id: oid,
        area_key: String(r.area_key) as AdAreaKey,
        slot_key: String(r.slot_key) as AdPlacementSlotKey,
        area_name_snapshot: String(r.area_name_snapshot || ''),
        duration_type: (r.duration_type === 'daily' || r.duration_type === 'monthly'
          ? r.duration_type
          : 'weekly') as AdDurationType,
        duration_days: Math.max(1, Number(r.duration_days || 7)),
        unit_price_tl: Number(r.unit_price_tl || 0),
        ad_title: String(r.ad_title || ''),
        ad_description: String(r.ad_description || ''),
        image_url: String(r.image_url || ''),
        image_asset_id: r.image_asset_id != null ? Number(r.image_asset_id) : null,
        target_url: String(r.target_url || ''),
        approval_status: String(r.approval_status || 'pending') as AdItemApprovalStatus,
        item_status: String(r.item_status || 'pending_payment') as AdOrderStatus,
        starts_at: startsAt,
        ends_at: endsAt,
        impressions_served: Number(r.impressions_served || 0),
        last_served_at: r.last_served_at ? String(r.last_served_at) : null,
        impressions: st.impressions,
        clicks: st.clicks,
        ctr: st.impressions > 0 ? Number(((st.clicks / st.impressions) * 100).toFixed(2)) : 0,
        active_days: computeActiveDurationDays(startsAt, endsAt),
        created_at: String(r.created_at || ''),
        updated_at: String(r.updated_at || ''),
      };
      const arr = result.get(oid) || [];
      arr.push(item);
      result.set(oid, arr);
    }
    return result;
  }

  async function fetchOrderDirectStatsMapSupabase(
    orderIds: number[]
  ): Promise<Map<number, { impressions: number; clicks: number }>> {
    const map = new Map<number, { impressions: number; clicks: number }>();
    if (orderIds.length === 0) return map;
    const supabase = client();
    const res = await supabase
      .from('advertisement_events')
      .select('order_id, event_type')
      .in('order_id', orderIds);
    if (isSchemaNotMigratedError(res.error) || !res.data) return map;
    for (const r of res.data as Array<Record<string, unknown>>) {
      const oid = Number(r.order_id);
      const cur = map.get(oid) || { impressions: 0, clicks: 0 };
      if (r.event_type === 'impression') cur.impressions += 1;
      else if (r.event_type === 'click') cur.clicks += 1;
      map.set(oid, cur);
    }
    return map;
  }

  async function buildAdSpacesSupabase(): Promise<AdSpaceRecord[]> {
    await expireEndedSupabaseAds();
    const supabase = client();
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();

    const allPlaceRes = await supabase
      .from('ad_placements')
      .select('*')
      .order('id', { ascending: true });
    const allPlacements = isSchemaNotMigratedError(allPlaceRes.error)
      ? []
      : ((allPlaceRes.data || []) as Array<Record<string, unknown>>);
    const bySlot = new Map<string, Record<string, unknown>>();
    for (const r of allPlacements) {
      bySlot.set(String(r.slot_key), r);
    }

    const itemsRes = await supabase
      .from('ad_order_items')
      .select('*, ad_orders(order_code, server_name, order_status, payment_status, reservation_expires_at)')
      .in('item_status', ['pending_payment', 'awaiting_approval', 'active', 'paused'])
      .order('id', { ascending: true });
    const itemRows = isSchemaNotMigratedError(itemsRes.error)
      ? []
      : ((itemsRes.data || []) as Array<Record<string, unknown>>);

    const evRes = await supabase
      .from('advertisement_events')
      .select('area_key, placement_slot, order_item_id, event_type');
    const evRows = isSchemaNotMigratedError(evRes.error)
      ? []
      : ((evRes.data || []) as Array<Record<string, unknown>>);

    const statsByArea = new Map<AdAreaKey, { impressions: number; clicks: number }>();
    const statsByItemId = new Map<number, { impressions: number; clicks: number }>();
    const statsBySlot = new Map<string, { impressions: number; clicks: number }>();

    for (const s of evRows) {
      const isImp = s.event_type === 'impression';
      const isClick = s.event_type === 'click';
      if (!isImp && !isClick) continue;
      const areaKey: AdAreaKey =
        s.area_key && String(s.area_key) in AD_AREA_DEFINITIONS
          ? (String(s.area_key) as AdAreaKey)
          : slotKeyToAreaKey(String(s.placement_slot || ''));
      const curArea = statsByArea.get(areaKey) || { impressions: 0, clicks: 0 };
      if (isImp) curArea.impressions += 1;
      else curArea.clicks += 1;
      statsByArea.set(areaKey, curArea);

      if (s.order_item_id != null) {
        const iid = Number(s.order_item_id);
        const curIt = statsByItemId.get(iid) || { impressions: 0, clicks: 0 };
        if (isImp) curIt.impressions += 1;
        else curIt.clicks += 1;
        statsByItemId.set(iid, curIt);
      } else if (s.placement_slot) {
        const sk = String(s.placement_slot);
        const curSl = statsBySlot.get(sk) || { impressions: 0, clicks: 0 };
        if (isImp) curSl.impressions += 1;
        else curSl.clicks += 1;
        statsBySlot.set(sk, curSl);
      }
    }

    return AD_AREA_ORDER.map((areaKey) => {
      const def = AD_AREA_DEFINITIONS[areaKey];
      const row = bySlot.get(def.canonicalSlot) || {};
      const areaIsActive = row.area_is_active !== undefined ? Boolean(row.area_is_active) : true;
      const isForSale = row.is_for_sale !== undefined ? Boolean(row.is_for_sale) : true;
      const maxConcurrent = Math.max(1, Number(row.max_concurrent_ads || 3));

      const areaItems = itemRows.filter((i) => String(i.area_key) === areaKey);
      const activeItems = areaItems.filter((i) => {
        const ord = (i.ad_orders || {}) as Record<string, unknown>;
        if (String(i.item_status) !== 'active' || String(i.approval_status) !== 'approved') return false;
        if (String(ord.order_status) !== 'active' || String(ord.payment_status) !== 'paid') return false;
        const endsMs = i.ends_at ? parseTimestampUtcMs(String(i.ends_at)) : null;
        return endsMs === null || endsMs > nowMs;
      });
      const reservedItems = areaItems.filter((i) => {
        const ord = (i.ad_orders || {}) as Record<string, unknown>;
        if (i.item_status !== 'pending_payment' && i.item_status !== 'awaiting_approval') return false;
        const expMs = ord.reservation_expires_at
          ? parseTimestampUtcMs(String(ord.reservation_expires_at))
          : null;
        return expMs === null || expMs > nowMs;
      });

      const activeDirectSlots = allPlacements.filter((p) => {
        if (!def.pairedSlots.includes(String(p.slot_key) as AdPlacementSlotKey)) return false;
        if (!Boolean(p.is_active) || String(p.status) !== 'active') return false;
        if (p.order_id != null) return false;
        if (!String(p.image_url || '').trim()) return false;
        const endsMs = p.ends_at ? parseTimestampUtcMs(String(p.ends_at)) : null;
        return endsMs === null || endsMs > nowMs;
      });

      const uniqueDirectSlots =
        areaKey === 'center_area'
          ? activeDirectSlots
          : (() => {
              const canonical = activeDirectSlots.filter((p) => String(p.slot_key) === def.canonicalSlot);
              if (canonical.length > 0) return canonical;
              return activeDirectSlots.length > 0 ? [activeDirectSlots[0]] : [];
            })();

      const activeAdsCount = activeItems.length + uniqueDirectSlots.length;
      const reservedAdsCount = reservedItems.length;
      const isAvailable = areaIsActive && isForSale && activeAdsCount + reservedAdsCount < maxConcurrent;
      const availabilityStatus: 'Müsait' | 'Dolu' | 'Pasif' =
        !areaIsActive || !isForSale ? 'Pasif' : isAvailable ? 'Müsait' : 'Dolu';

      const activeAds: AdSpaceActiveAdSummary[] = [
        ...activeItems.map((i) => {
          const iid = Number(i.id);
          const ord = (i.ad_orders || {}) as Record<string, unknown>;
          const st = statsByItemId.get(iid) || { impressions: 0, clicks: 0 };
          const startsMs = i.starts_at ? parseTimestampUtcMs(String(i.starts_at)) : null;
          return {
            source: 'order_item' as const,
            id: iid,
            order_id: Number(i.order_id),
            order_code: String(ord.order_code || ''),
            server_name: String(ord.server_name || ''),
            title: String(i.ad_title || ''),
            image_url: String(i.image_url || ''),
            target_url: String(i.target_url || ''),
            starts_at: i.starts_at ? String(i.starts_at) : null,
            ends_at: i.ends_at ? String(i.ends_at) : null,
            status: startsMs !== null && startsMs > nowMs ? 'Planlandı (Başlangıç Bekliyor)' : 'Yayında',
            impressions: st.impressions,
            clicks: st.clicks,
            ctr: st.impressions > 0 ? Number(((st.clicks / st.impressions) * 100).toFixed(2)) : 0,
          };
        }),
        ...uniqueDirectSlots.map((p) => {
          const sk = String(p.slot_key);
          const st = statsBySlot.get(sk) || { impressions: 0, clicks: 0 };
          return {
            source: 'direct' as const,
            id: Number(p.id),
            title: String(p.title || p.name || ''),
            image_url: String(p.image_url || ''),
            target_url: String(p.target_url || ''),
            starts_at: p.starts_at ? String(p.starts_at) : null,
            ends_at: p.ends_at ? String(p.ends_at) : null,
            status: 'Yönetici Bannerı',
            impressions: st.impressions,
            clicks: st.clicks,
            ctr: st.impressions > 0 ? Number(((st.clicks / st.impressions) * 100).toFixed(2)) : 0,
          };
        }),
      ];

      const areaStats = statsByArea.get(areaKey) || { impressions: 0, clicks: 0 };
      return {
        id: Number(row.id || def.displayOrder),
        area_key: areaKey,
        slot_key: def.canonicalSlot,
        name: String(row.name || def.defaultName),
        description: String(row.description || ''),
        dimensions_text: String(row.dimensions_text || ''),
        supported_ratios: String(row.supported_ratios || ''),
        daily_price_tl: Number(row.daily_price_tl || 250),
        weekly_price_tl: Number(row.weekly_price_tl || 1200),
        monthly_price_tl: Number(row.monthly_price_tl || 4000),
        area_is_active: areaIsActive,
        is_for_sale: isForSale,
        max_concurrent_ads: maxConcurrent,
        active_ads_count: activeAdsCount,
        reserved_ads_count: reservedAdsCount,
        is_available: isAvailable,
        availability_status: availabilityStatus,
        display_order: Number(row.display_order || def.displayOrder),
        updated_at: String(row.updated_at || nowIso),
        direct_placement: row.id ? formatPlacementRowSupabase(row) : null,
        stats: {
          impressions: areaStats.impressions,
          clicks: areaStats.clicks,
          ctr:
            areaStats.impressions > 0
              ? Number(((areaStats.clicks / areaStats.impressions) * 100).toFixed(2))
              : 0,
        },
        active_ads: activeAds,
      };
    });
  }

  async function approveMediaAssetsForValuesSupabase(
    assetIds: Array<number | null | undefined>,
    imageUrls: Array<string | null | undefined>
  ): Promise<void> {
    const supabase = client();
    const cleanIds = Array.from(
      new Set(assetIds.map((id) => toPositiveInt(id as EntityId)).filter((id): id is number => id !== null))
    );
    if (cleanIds.length > 0) {
      await supabase
        .from('ad_media_assets')
        .update({ approval_status: 'approved' })
        .in('id', cleanIds);
    }
    const mediaKeys: string[] = [];
    for (const rawUrl of imageUrls) {
      const url = String(rawUrl || '').trim();
      if (url.startsWith('/api/ads/media/')) {
        const key = url.slice('/api/ads/media/'.length).split('?')[0];
        if (isSafeStorageKey(key)) mediaKeys.push(key);
      }
    }
    if (mediaKeys.length > 0) {
      await supabase
        .from('ad_media_assets')
        .update({ approval_status: 'approved' })
        .in('storage_key', Array.from(new Set(mediaKeys)));
    }
  }

  async function ensureCanonicalAdProductSupabase(
    productKey: SellableAdProductKey
  ): Promise<number | null> {
    const supabase = client();
    const existingRes = await supabase
      .from('ad_products')
      .select('id')
      .eq('product_key', productKey)
      .maybeSingle();
    if (!existingRes.error && existingRes.data && (existingRes.data as Record<string, unknown>).id != null) {
      return Number((existingRes.data as Record<string, unknown>).id);
    }

    const def = SELLABLE_PRODUCT_DEFINITIONS[productKey];
    if (!def) return null;

    const fullUpsert = await supabase
      .from('ad_products')
      .upsert(
        {
          product_key: def.productKey,
          name: def.defaultName,
          description: def.defaultDescription,
          price_tl: def.defaultPriceTl,
          duration_days: FIXED_AD_DURATION_DAYS,
          area_keys: def.areaKeys,
          slot_keys: def.slotKeys,
          dimensions_text: def.dimensionsText,
          supported_ratios: def.supportedRatios,
          is_active: true,
          is_for_sale: true,
          max_concurrent_ads: productKey === 'slider_ad' ? 5 : productKey === 'popup_ad' ? 2 : 3,
          sort_order: def.sortOrder,
        },
        { onConflict: 'product_key' }
      )
      .select('id')
      .maybeSingle();

    if (!fullUpsert.error && fullUpsert.data && (fullUpsert.data as Record<string, unknown>).id != null) {
      return Number((fullUpsert.data as Record<string, unknown>).id);
    }

    if (fullUpsert.error && isSchemaNotMigratedError(fullUpsert.error)) {
      // Fallback for V3 ad_products schema without V5 columns (area_keys, dimensions_text, etc.)
      const minimalUpsert = await supabase
        .from('ad_products')
        .upsert(
          {
            product_key: def.productKey,
            name: def.defaultName,
            description: def.defaultDescription,
            price_tl: def.defaultPriceTl,
            duration_days: FIXED_AD_DURATION_DAYS,
            slot_keys: def.slotKeys,
            is_active: true,
            sort_order: def.sortOrder,
          },
          { onConflict: 'product_key' }
        )
        .select('id')
        .maybeSingle();
      if (!minimalUpsert.error && minimalUpsert.data && (minimalUpsert.data as Record<string, unknown>).id != null) {
        return Number((minimalUpsert.data as Record<string, unknown>).id);
      }
    }

    const retryFetch = await supabase
      .from('ad_products')
      .select('id')
      .eq('product_key', productKey)
      .maybeSingle();
    if (!retryFetch.error && retryFetch.data && (retryFetch.data as Record<string, unknown>).id != null) {
      return Number((retryFetch.data as Record<string, unknown>).id);
    }

    return null;
  }

  async function buildAdProductsSupabase(): Promise<AdminAdProductRecord[]> {
    const supabase = client();
    const [spaces, prodRes] = await Promise.all([
      buildAdSpacesSupabase(),
      supabase
        .from('ad_products')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }),
    ]);

    const spaceByArea = new Map(spaces.map((s) => [s.area_key, s]));
    const prodRows = isSchemaNotMigratedError(prodRes.error)
      ? []
      : ((prodRes.data || []) as Array<Record<string, unknown>>);
    const byKey = new Map<string, Record<string, unknown>>();
    for (const r of prodRows) {
      byKey.set(String(r.product_key), r);
    }
    const nowIso = new Date().toISOString();

    return SELLABLE_PRODUCT_ORDER.map((productKey) => {
      const def = SELLABLE_PRODUCT_DEFINITIONS[productKey];
      const row = byKey.get(productKey);
      const underlyingSpaces = def.areaKeys
        .map((ak) => spaceByArea.get(ak))
        .filter((s): s is AdSpaceRecord => Boolean(s));

      const rowIsActive = row ? Boolean(row.is_active) : true;
      const rowIsForSale = row && row.is_for_sale !== undefined ? Boolean(row.is_for_sale) : true;
      const areasActive = underlyingSpaces.length > 0 && underlyingSpaces.every((s) => s.area_is_active);
      const areasForSale = underlyingSpaces.length > 0 && underlyingSpaces.every((s) => s.is_for_sale);
      const isActive = rowIsActive && areasActive;
      const isForSale = rowIsForSale && areasForSale;

      const maxConcurrent = Math.max(
        1,
        Number(row?.max_concurrent_ads ?? underlyingSpaces[0]?.max_concurrent_ads ?? 3)
      );
      const activeAdsCount =
        underlyingSpaces.length > 0
          ? Math.max(...underlyingSpaces.map((s) => s.active_ads_count))
          : 0;
      const reservedAdsCount =
        underlyingSpaces.length > 0
          ? Math.max(...underlyingSpaces.map((s) => s.reserved_ads_count))
          : 0;

      const isAvailable =
        isActive &&
        isForSale &&
        underlyingSpaces.length > 0 &&
        underlyingSpaces.every((s) => s.active_ads_count + s.reserved_ads_count < maxConcurrent);
      const availabilityStatus: 'Müsait' | 'Dolu' | 'Pasif' =
        !isActive || !isForSale ? 'Pasif' : isAvailable ? 'Müsait' : 'Dolu';

      const totalImpressions = underlyingSpaces.reduce((acc, s) => acc + s.stats.impressions, 0);
      const totalClicks = underlyingSpaces.reduce((acc, s) => acc + s.stats.clicks, 0);

      const seenBundleOrderIds = new Set<number>();
      const activeAds: AdSpaceActiveAdSummary[] = [];
      for (const sp of underlyingSpaces) {
        for (const ad of sp.active_ads) {
          if (productKey === 'wide_package' && ad.source === 'order_item' && ad.order_id != null) {
            if (seenBundleOrderIds.has(ad.order_id)) continue;
            seenBundleOrderIds.add(ad.order_id);
            activeAds.push({
              ...ad,
              title: `${ad.title || ad.server_name || 'Paket'} (Üst + Sol + Sağ)`,
            });
          } else {
            activeAds.push({
              ...ad,
              title:
                productKey === 'wide_package'
                  ? `[${sp.name}] ${ad.title || 'Yönetici Bannerı'}`
                  : ad.title,
            });
          }
        }
      }

      const directPlacements = underlyingSpaces
        .map((s) => s.direct_placement)
        .filter((p): p is AdPlacementRecord => Boolean(p));

      const areaDetails: AdProductAreaDetail[] = def.areaKeys.map((ak) => {
        const sp = spaceByArea.get(ak);
        const areaDef = AD_AREA_DEFINITIONS[ak];
        return {
          area_key: ak,
          slot_key: sp?.slot_key || areaDef.canonicalSlot,
          name: sp?.name || areaDef.defaultName,
          description: sp?.description || '',
          dimensions_text: sp?.dimensions_text || '',
          supported_ratios: sp?.supported_ratios || '',
        };
      });

      const parsedAreas = parseJsonSafe<AdAreaKey[]>(row?.area_keys, def.areaKeys);
      const parsedSlots = parseJsonSafe<AdPlacementSlotKey[]>(row?.slot_keys, def.slotKeys);

      return {
        id: Number(row?.id || def.sortOrder),
        product_key: productKey,
        name: String(row?.name || def.defaultName),
        description: String(row?.description || def.defaultDescription),
        price_tl: Number(row?.price_tl ?? def.defaultPriceTl),
        duration_days: FIXED_AD_DURATION_DAYS,
        is_active: isActive,
        is_for_sale: isForSale,
        max_concurrent_ads: maxConcurrent,
        active_ads_count: activeAdsCount,
        reserved_ads_count: reservedAdsCount,
        is_available: isAvailable,
        availability_status: availabilityStatus,
        area_keys: parsedAreas.length > 0 ? parsedAreas : def.areaKeys,
        slot_keys: parsedSlots.length > 0 ? parsedSlots : def.slotKeys,
        dimensions_text: String(row?.dimensions_text || def.dimensionsText),
        supported_ratios: String(row?.supported_ratios || def.supportedRatios),
        sort_order: Number(row?.sort_order ?? def.sortOrder),
        area_details: areaDetails,
        updated_at: String(row?.updated_at || nowIso),
        stats: {
          impressions: totalImpressions,
          clicks: totalClicks,
          ctr:
            totalImpressions > 0
              ? Number(((totalClicks / totalImpressions) * 100).toFixed(2))
              : 0,
        },
        active_ads: activeAds,
        direct_placement: directPlacements[0] || null,
        direct_placements: directPlacements,
      };
    });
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
        .eq('listing_status', 'active')
        .order('votes', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true });
      if (isSchemaNotMigratedError(allServersRes.error)) {
        allServersRes = await supabase
          .from('servers')
          .select('*')
          .order('votes', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id', { ascending: true });
      }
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

      const allServers = (allServersRes.data || [])
        .filter((r) => isServerListingActiveRow(r as Record<string, unknown>))
        .map((r) => {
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
      await expireEndedSupabaseAds();
      const supabase = client();
      const [catRes, srvResPrimary] = await Promise.all([
        supabase
          .from('categories')
          .select('*')
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true }),
        supabase.from('servers').select('server_type').eq('listing_status', 'active'),
      ]);
      const srvRes = isSchemaNotMigratedError(srvResPrimary.error)
        ? await supabase.from('servers').select('server_type')
        : srvResPrimary;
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
      const applyFilters = (builder: any, includeListingFilter = true): any => {
        let query = builder;
        if (includeListingFilter) {
          query = query.eq('listing_status', 'active');
        }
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
        let lightQueryRes = await applyFilters(
          supabase.from('servers').select('id, detail_views, votes, is_featured, is_sponsored'),
          true
        );
        if (isSchemaNotMigratedError(lightQueryRes.error)) {
          lightQueryRes = await applyFilters(
            supabase.from('servers').select('id, detail_views, votes, is_featured, is_sponsored'),
            false
          );
        }
        const lightRows = (assertOk(lightQueryRes, 'listServers:popular') || []) as Array<
          Record<string, unknown>
        >;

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
          fullRows
            .filter((r) => isServerListingActiveRow(r as Record<string, unknown>))
            .map((r) => [Number(r.id), formatServerRow(r as Record<string, unknown>)])
        );
        return {
          servers: pageIds
            .map((id) => byId.get(id))
            .filter((s): s is ReturnType<typeof formatServerRow> => Boolean(s)),
          pagination: { page: safePage, limit, total, totalPages },
        };
      }

      let useListingFilter = true;
      let countRes = await applyFilters(
        supabase.from('servers').select('id', { count: 'exact', head: true }),
        true
      );
      if (isSchemaNotMigratedError(countRes.error)) {
        useListingFilter = false;
        countRes = await applyFilters(
          supabase.from('servers').select('id', { count: 'exact', head: true }),
          false
        );
      }
      if (countRes.error) {
        throw new Error(`Supabase (listServers:count): ${countRes.error.message}`);
      }
      const total = countRes.count ?? 0;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      let dataQuery = applyFilters(supabase.from('servers').select('*'), useListingFilter);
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
        servers: rows.filter(isServerListingActiveRow).map((r) => formatServerRow(r)),
        pagination: { page: safePage, limit, total, totalPages },
      };
    },

    async listWheelServers() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const nowMs = Date.now();

      const primaryRes = await supabase
        .from('servers')
        .select(
          'id, name, slug, short_description, server_type, level_range, status, cover_image, logo_variant, opening_date, listing_status, listing_ends_at'
        )
        .eq('listing_status', 'active')
        .order('id', { ascending: true })
        .range(0, 999);

      const rows = isSchemaNotMigratedError(primaryRes.error)
        ? ((assertOk(
            await supabase
              .from('servers')
              .select(
                'id, name, slug, short_description, server_type, level_range, status, cover_image, logo_variant, opening_date'
              )
              .order('id', { ascending: true })
              .range(0, 999),
            'listWheelServersFallback'
          ) || []) as Array<Record<string, unknown>>)
        : ((assertOk(primaryRes, 'listWheelServers') || []) as Array<Record<string, unknown>>);

      return rows
        .filter((row) => {
          if (!isServerListingActiveRow(row)) return false;
          if (row.listing_ends_at) {
            const endsMs = Date.parse(String(row.listing_ends_at));
            if (Number.isFinite(endsMs) && endsMs <= nowMs) return false;
          }
          return true;
        })
        .map((row) => ({
          id: Number(row.id),
          name: String(row.name),
          slug: String(row.slug),
          short_description: String(row.short_description || ''),
          server_type: String(row.server_type || ''),
          level_range: String(row.level_range || ''),
          status: String(row.status || 'upcoming'),
          cover_image: String(row.cover_image || ''),
          logo_variant: String(row.logo_variant || 'dragon'),
          opening_date: String(row.opening_date || ''),
        }));
    },

    async listPublicSitemapServers() {
      await expireEndedSupabaseAds();
      const supabase = client();
      const nowMs = Date.now();
      const PAGE_SIZE = 1000;
      const allRows: Array<Record<string, unknown>> = [];
      let useFallbackSchema = false;

      for (let offset = 0; offset < 50000; offset += PAGE_SIZE) {
        if (!useFallbackSchema) {
          const primaryRes = await supabase
            .from('servers')
            .select(
              'slug, listing_status, listing_ends_at, published_at, listing_starts_at, created_at'
            )
            .eq('listing_status', 'active')
            .order('id', { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);

          if (isSchemaNotMigratedError(primaryRes.error)) {
            useFallbackSchema = true;
          } else {
            const batch = (assertOk(primaryRes, 'listPublicSitemapServers') || []) as Array<
              Record<string, unknown>
            >;
            allRows.push(...batch);
            if (batch.length < PAGE_SIZE) break;
            continue;
          }
        }

        const fallbackRes = await supabase
          .from('servers')
          .select('slug, created_at')
          .order('id', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);
        const batch = (assertOk(fallbackRes, 'listPublicSitemapServersFallback') || []) as Array<
          Record<string, unknown>
        >;
        allRows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
      }

      return allRows
        .filter((row) => {
          const slug = String(row.slug || '').trim();
          if (!slug) return false;
          if (!isServerListingActiveRow(row)) return false;
          if (row.listing_ends_at) {
            const endsMs = Date.parse(String(row.listing_ends_at));
            if (Number.isFinite(endsMs) && endsMs <= nowMs) return false;
          }
          return true;
        })
        .map((row) => ({
          slug: String(row.slug).trim(),
          published_at: row.published_at ? String(row.published_at) : null,
          listing_starts_at: row.listing_starts_at ? String(row.listing_starts_at) : null,
          created_at: String(row.created_at || ''),
        }));
    },

    async getServerBySlug(slug) {
      await expireEndedSupabaseAds();
      const supabase = client();
      let useListingFilter = true;
      let rowRes = await supabase
        .from('servers')
        .select('*')
        .eq('slug', slug)
        .eq('listing_status', 'active')
        .maybeSingle();
      if (isSchemaNotMigratedError(rowRes.error)) {
        useListingFilter = false;
        rowRes = await supabase.from('servers').select('*').eq('slug', slug).maybeSingle();
      }
      const row = assertOk(rowRes, 'getServerBySlug');
      if (!row || !isServerListingActiveRow(row as Record<string, unknown>)) return null;

      const server = formatServerRow(row as Record<string, unknown>);
      let relatedQuery = supabase
        .from('servers')
        .select('*')
        .neq('id', Number(server.id))
        .eq('server_type', server.server_type);
      if (useListingFilter) {
        relatedQuery = relatedQuery.eq('listing_status', 'active');
      }
      const relatedRows =
        assertOk(
          await relatedQuery
            .order('is_sponsored', { ascending: false })
            .order('is_featured', { ascending: false })
            .order('votes', { ascending: false })
            .limit(3),
          'getServerBySlug:related'
        ) || [];

      return {
        server,
        related: relatedRows
          .filter((r) => isServerListingActiveRow(r as Record<string, unknown>))
          .map((r) => formatServerRow(r as Record<string, unknown>)),
      };
    },

    async getServerById(id) {
      await expireEndedSupabaseAds();
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      let rowRes = await supabase
        .from('servers')
        .select('*')
        .eq('id', idNum)
        .eq('listing_status', 'active')
        .maybeSingle();
      if (isSchemaNotMigratedError(rowRes.error)) {
        rowRes = await supabase.from('servers').select('*').eq('id', idNum).maybeSingle();
      }
      const row = assertOk(rowRes, 'getServerById');
      if (!row || !isServerListingActiveRow(row as Record<string, unknown>)) return null;
      return formatServerRow(row as Record<string, unknown>);
    },

    async voteServer(serverId) {
      await expireEndedSupabaseAds();
      const idNum = toPositiveInt(serverId);
      if (!idNum) return null;
      await advanceDueSupabaseServerAutoMetrics(idNum);
      const supabase = client();
      let useListingFilter = true;
      let existingRes = await supabase
        .from('servers')
        .select('id, votes, listing_status')
        .eq('id', idNum)
        .eq('listing_status', 'active')
        .maybeSingle();
      if (isSchemaNotMigratedError(existingRes.error)) {
        useListingFilter = false;
        existingRes = await supabase
          .from('servers')
          .select('id, votes')
          .eq('id', idNum)
          .maybeSingle();
      }
      const existing = assertOk(existingRes, 'voteServer:get');
      if (!existing || !isServerListingActiveRow(existing as Record<string, unknown>)) return null;

      const nextVotes = Number(existing.votes || 0) + 1;
      let updQuery = supabase
        .from('servers')
        .update({ votes: nextVotes })
        .eq('id', idNum);
      if (useListingFilter) {
        updQuery = updQuery.eq('listing_status', 'active');
      }
      const updRes = await updQuery.select('votes').maybeSingle();
      const updated = assertOk(updRes, 'voteServer:update');
      if (!updated) return null;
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
        await expireEndedSupabaseAds();
        srvId = toPositiveInt(server_id);
        if (!srvId) return { found: false, recorded: false };
        await advanceDueSupabaseServerAutoMetrics(srvId);
        let useListingFilter = true;
        let existingRes = await supabase
          .from('servers')
          .select('id, detail_views, listing_status')
          .eq('id', srvId)
          .eq('listing_status', 'active')
          .maybeSingle();
        if (isSchemaNotMigratedError(existingRes.error)) {
          useListingFilter = false;
          existingRes = await supabase
            .from('servers')
            .select('id, detail_views')
            .eq('id', srvId)
            .maybeSingle();
        }
        const existing = assertOk(existingRes, 'recordPageView:server');
        if (!existing || !isServerListingActiveRow(existing as Record<string, unknown>)) {
          return { found: false, recorded: false };
        }

        const cutoffIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
        const recent = assertOk(
          await supabase
            .from('page_views')
            .select('id')
            .eq('server_id', srvId)
            .eq('visitor_hash', visitor_hash)
            .gt('created_at', cutoffIso)
            .limit(1)
            .maybeSingle(),
          'recordPageView:dedupe'
        );
        if (recent) {
          return {
            found: true,
            recorded: false,
            deduped: true,
            detail_views: Number(existing.detail_views || 0),
          };
        }

        const nextDetailViews = Number(existing.detail_views || 0) + 1;
        let incQuery = supabase
          .from('servers')
          .update({ detail_views: nextDetailViews })
          .eq('id', srvId);
        if (useListingFilter) {
          incQuery = incQuery.eq('listing_status', 'active');
        }
        const incUpdated = assertOk(await incQuery.select('id').maybeSingle(), 'recordPageView:increment');
        if (!incUpdated) {
          return { found: false, recorded: false };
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
        return { found: true, recorded: true, detail_views: nextDetailViews };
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
      return { found: true, recorded: true };
    },

    async recordAdEvent({
      campaign_id,
      order_id,
      order_item_id,
      area_key,
      event_type,
      visitor_hash,
      device_type,
      placement_slot,
    }) {
      const supabase = client();
      const safeDevice = device_type === 'mobile' ? 'mobile' : 'desktop';
      const campId = campaign_id != null ? toPositiveInt(campaign_id) : null;
      const itemId = order_item_id != null ? toPositiveInt(order_item_id) : null;
      let resolvedOrderId = order_id != null ? toPositiveInt(order_id) : null;
      let resolvedAreaKey: string | null = area_key ? String(area_key) : null;
      let resolvedSlot = placement_slot ?? null;

      if (itemId) {
        const itemRes = await supabase
          .from('ad_order_items')
          .select('id, order_id, area_key, slot_key, impressions_served')
          .eq('id', itemId)
          .maybeSingle();
        if (itemRes.error && !isSchemaNotMigratedError(itemRes.error)) {
          throw new Error(formatPgError(itemRes.error, 'recordAdEvent:item', itemRes.status));
        }
        const item = itemRes.data as Record<string, unknown> | null;
        if (!item) return false;
        resolvedOrderId = Number(item.order_id);
        if (!resolvedAreaKey) resolvedAreaKey = String(item.area_key);
        if (!resolvedSlot) resolvedSlot = String(item.slot_key);
        if (event_type === 'impression') {
          await supabase
            .from('ad_order_items')
            .update({
              impressions_served: Number(item.impressions_served || 0) + 1,
              last_served_at: new Date().toISOString(),
            })
            .eq('id', itemId);
        }
      } else if (resolvedOrderId) {
        const ord = assertOk(
          await supabase.from('ad_orders').select('id').eq('id', resolvedOrderId).maybeSingle(),
          'recordAdEvent:order'
        );
        if (!ord) return false;
        if (!resolvedAreaKey && resolvedSlot) resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
      } else if (campId) {
        const existing = assertOk(
          await supabase.from('advertising_campaigns').select('id').eq('id', campId).maybeSingle(),
          'recordAdEvent:campaign'
        );
        if (!existing) return false;
        if (!resolvedAreaKey && resolvedSlot) resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
      } else if (resolvedSlot || resolvedAreaKey) {
        if (!resolvedAreaKey && resolvedSlot) resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
      } else {
        return false;
      }

      let insertRes = await supabase.from('advertisement_events').insert({
        campaign_id: campId,
        order_id: resolvedOrderId,
        order_item_id: itemId,
        area_key: resolvedAreaKey,
        event_type,
        visitor_hash,
        device_type: safeDevice,
        placement_slot: resolvedSlot,
      });
      if (isSchemaNotMigratedError(insertRes.error) && campId) {
        insertRes = await supabase.from('advertisement_events').insert({
          campaign_id: campId,
          event_type,
          visitor_hash,
        });
      }
      if (!isSchemaNotMigratedError(insertRes.error)) {
        assertOk(insertRes, 'recordAdEvent:insert');
      }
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
      const nowIso = new Date(nowMs).toISOString();

      // Determine active areas
      const areaRes = await supabase
        .from('ad_placements')
        .select('slot_key, area_key, area_is_active')
        .in('slot_key', [
          'desktop_top',
          'desktop_left',
          'desktop_right',
          'desktop_popup',
          'center_area',
          'in_list',
          'above_footer',
        ]);
      const activeAreaSet = new Set<AdAreaKey>(AD_AREA_ORDER);
      if (!isSchemaNotMigratedError(areaRes.error) && areaRes.data && areaRes.data.length > 0) {
        activeAreaSet.clear();
        for (const r of areaRes.data as Array<Record<string, unknown>>) {
          const ak = r.area_key ? (String(r.area_key) as AdAreaKey) : slotKeyToAreaKey(String(r.slot_key));
          if (r.area_is_active === undefined || Boolean(r.area_is_active)) {
            activeAreaSet.add(ak);
          }
        }
      }

      // Check ad_order_items (v4 fair rotation)
      const itemsRes = await supabase
        .from('ad_order_items')
        .select('*, ad_orders!inner(server_name, order_code, order_status, payment_status, ad_title, ad_description, image_url, target_url)')
        .eq('approval_status', 'approved')
        .eq('item_status', 'active')
        .eq('ad_orders.order_status', 'active')
        .eq('ad_orders.payment_status', 'paid')
        .order('impressions_served', { ascending: true })
        .order('id', { ascending: true });

      const v4Migrated = !isSchemaNotMigratedError(itemsRes.error);
      const orderItemPlacements: AdPlacementRecord[] = [];
      if (v4Migrated && itemsRes.data) {
        for (const item of itemsRes.data as Array<Record<string, unknown>>) {
          const ak = String(item.area_key) as AdAreaKey;
          if (!activeAreaSet.has(ak)) continue;
          const ord = (item.ad_orders || {}) as Record<string, unknown>;
          const effectiveImg = String(item.image_url || ord.image_url || '').trim();
          const effectiveTitle = String(item.ad_title || ord.ad_title || ord.server_name || '').trim();
          if (!effectiveImg && !effectiveTitle) continue;
          const startsAtMs = parseTimestampUtcMs(item.starts_at != null ? String(item.starts_at) : null);
          if (startsAtMs !== null && startsAtMs > nowMs) continue;
          const endsAtMs = parseTimestampUtcMs(item.ends_at != null ? String(item.ends_at) : null);
          if (endsAtMs !== null && endsAtMs <= nowMs) continue;
          const slotKey = String(item.slot_key) as AdPlacementSlotKey;
          orderItemPlacements.push({
            id: Number(item.id) + 100000,
            slot_key: slotKey,
            area_key: ak,
            name: String(item.area_name_snapshot || AD_AREA_DEFINITIONS[ak]?.defaultName || slotKey),
            device_type: deviceType === 'mobile' ? 'mobile' : 'desktop',
            is_active: true,
            area_is_active: true,
            campaign_id: null,
            order_id: Number(item.order_id),
            order_item_id: Number(item.id),
            title: effectiveTitle,
            subtitle: String(item.ad_description || ord.ad_description || ''),
            image_url: effectiveImg,
            target_url: String(item.target_url || ord.target_url || ''),
            starts_at: item.starts_at ? String(item.starts_at) : null,
            ends_at: item.ends_at ? String(item.ends_at) : null,
            popup_cooldown_hours: 12,
            status: 'active',
            updated_at: String(item.updated_at || nowIso),
            order_code: ord.order_code ? String(ord.order_code) : undefined,
            order_server_name: ord.server_name ? String(ord.server_name) : undefined,
          });
        }
      }

      let query = supabase
        .from('ad_placements')
        .select(
          '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url, status, image_approval_status)'
        )
        .eq('is_active', true)
        .eq('status', 'active')
        .order('id', { ascending: true });

      if (v4Migrated) {
        query = query.is('order_id', null);
      }
      if (deviceType === 'desktop') {
        query = query.eq('device_type', 'desktop');
      } else if (deviceType === 'mobile') {
        query = query.or(
          'device_type.eq.mobile,slot_key.in.(center_area,in_list,above_footer,home_slider_1,home_slider_2,home_slider_3,home_slider_4,home_slider_5)'
        );
      }

      const res = await query;
      if (isSchemaNotMigratedError(res.error)) {
        return orderItemPlacements;
      }
      const rows = assertOk(res, 'listPublicPlacements') || [];
      const directPlacements = rows
        .filter((raw) => {
          const r = raw as Record<string, unknown>;
          const ak = r.area_key ? (String(r.area_key) as AdAreaKey) : slotKeyToAreaKey(String(r.slot_key));
          if (!activeAreaSet.has(ak)) return false;
          if (r.area_is_active !== undefined && !Boolean(r.area_is_active)) return false;
          const startsAtMs = parseTimestampUtcMs(
            r.starts_at != null ? String(r.starts_at) : null
          );
          if (startsAtMs !== null && startsAtMs > nowMs) return false;
          const endsAtMs = parseTimestampUtcMs(r.ends_at != null ? String(r.ends_at) : null);
          if (endsAtMs !== null && endsAtMs <= nowMs) return false;

          const cmp = r.advertising_campaigns as
            | { status?: string; image_approval_status?: string; banner_image?: string; banner_title?: string; server_name?: string }
            | null
            | undefined;
          if (r.campaign_id != null) {
            if (!cmp || cmp.status !== 'active') return false;
            if (cmp.image_approval_status && cmp.image_approval_status !== 'approved') return false;
          }
          const hasImg = Boolean(String(r.image_url || cmp?.banner_image || '').trim());
          const hasTitle = Boolean(String(r.title || cmp?.banner_title || cmp?.server_name || '').trim());
          return hasImg || hasTitle;
        })
        .map((r) => formatPlacementRowSupabase(r as Record<string, unknown>));

      return [...orderItemPlacements, ...directPlacements];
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
      if (input.area_is_active !== undefined) {
        updatePayload.area_is_active = Boolean(input.area_is_active);
      }
      if (input.is_for_sale !== undefined) {
        updatePayload.is_for_sale = Boolean(input.is_for_sale);
      }

      let updRes = await supabase
        .from('ad_placements')
        .update(updatePayload)
        .eq('id', Number(existing.id))
        .select(
          '*, advertising_campaigns(server_name, banner_title, banner_subtitle, banner_image, target_url)'
        )
        .single();
      if (isSchemaNotMigratedError(updRes.error)) {
        const {
          order_id: _omit,
          area_is_active: _omitA,
          is_for_sale: _omitS,
          ...fallbackPayload
        } = updatePayload;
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
          .eq('listing_status', 'active')
          .order('detail_views', { ascending: false })
          .order('votes', { ascending: false })
          .limit(8),
        supabase
          .from('advertising_campaigns')
          .select('id, server_name, banner_title, status')
          .order('created_at', { ascending: false }),
        supabase.from('advertisement_events').select('campaign_id, event_type, device_type'),
      ]);

      let resolvedTopServersRes: {
        data: Array<Record<string, unknown>> | null;
        error: PgErrorLike | null;
      } = topServersRes;
      if (isSchemaNotMigratedError(resolvedTopServersRes.error)) {
        resolvedTopServersRes = await supabase
          .from('servers')
          .select('id, name, slug, server_type, detail_views, votes, is_demo')
          .order('detail_views', { ascending: false })
          .order('votes', { ascending: false })
          .limit(8);
      }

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
      const topServers = assertOk(resolvedTopServersRes, 'analytics:topServers') || [];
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

      const spaces = await buildAdSpacesSupabase();
      const adSpacePerformance = spaces.map((sp) => ({
        area_key: sp.area_key,
        name: sp.name,
        impressions: sp.stats.impressions,
        clicks: sp.stats.clicks,
        ctr: sp.stats.ctr,
        active_ads_count: sp.active_ads_count,
      }));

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
        adSpacePerformance,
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
          const initialStage = resolveAutoEnabled() ? 0 : -1;
          const { startsAt, endsAt } = computeListingWindow();
          const subInsertPayload: Record<string, unknown> = {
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
            auto_boost_stage: initialStage,
            auto_votes: 0,
            auto_views: 0,
            listing_status: 'active',
            published_at: startsAt,
            listing_starts_at: startsAt,
            listing_ends_at: endsAt,
            expired_at: null,
            is_demo: false,
          };
          let subInsRes = await supabase.from('servers').insert(subInsertPayload).select('id').single();
          if (isSchemaNotMigratedError(subInsRes.error)) {
            const {
              listing_status: _ls,
              published_at: _pa,
              listing_starts_at: _lsa,
              listing_ends_at: _lea,
              expired_at: _ea,
              ...withoutListingPayload
            } = subInsertPayload;
            subInsRes = await supabase.from('servers').insert(withoutListingPayload).select('id').single();
            if (isSchemaNotMigratedError(subInsRes.error)) {
              const {
                auto_boost_stage: _abs,
                auto_votes: _av,
                auto_views: _avw,
                ...fallbackPayload
              } = withoutListingPayload;
              subInsRes = await supabase.from('servers').insert(fallbackPayload).select('id').single();
            }
          }
          const inserted = assertSingle(subInsRes, 'reviewSubmission:insertServer');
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
      let rowsRes = await supabase
        .from('servers')
        .select('*')
        .eq('listing_status', 'active')
        .order('is_demo', { ascending: true })
        .order('created_at', { ascending: false });
      if (isSchemaNotMigratedError(rowsRes.error)) {
        rowsRes = await supabase
          .from('servers')
          .select('*')
          .order('is_demo', { ascending: true })
          .order('created_at', { ascending: false });
      }
      const rows = (assertOk(rowsRes, 'listAdminServers') || []).filter((r) =>
        isServerListingActiveRow(r as Record<string, unknown>)
      );
      const userMap = await fetchUsersMap(
        rows.map((r) => (r.owner_id != null ? String(r.owner_id) : ''))
      );
      return rows.map((r) =>
        formatAdminServerRow(
          r as Record<string, unknown>,
          r.owner_id != null ? userMap.get(String(r.owner_id)) : undefined
        )
      );
    },

    async listAdminExpiredServers(filters: ExpiredServerListFilters) {
      await expireEndedSupabaseAds();
      const supabase = client();
      const q = String(filters.q || '').trim().toLowerCase();
      const sort: ExpiredServerSort = filters.sort || 'expired_desc';
      const limit = Math.min(50, Math.max(1, Number(filters.limit || 12)));
      const page = Math.max(1, Number(filters.page || 1));

      const res = await supabase
        .from('servers')
        .select('*')
        .eq('listing_status', 'expired');
      if (isSchemaNotMigratedError(res.error)) {
        return {
          servers: [],
          pagination: { page: 1, limit, total: 0, totalPages: 1 },
        };
      }
      const rawRows = (assertOk(res, 'listAdminExpiredServers') || []) as Array<
        Record<string, unknown>
      >;
      const userMap = await fetchUsersMap(
        rawRows.map((r) => (r.owner_id != null ? String(r.owner_id) : ''))
      );
      const enriched = rawRows.map((r) =>
        formatAdminServerRow(
          r,
          r.owner_id != null ? userMap.get(String(r.owner_id)) : undefined
        )
      );

      const filtered = q
        ? enriched.filter((s) => {
            const hay = [
              s.name,
              s.server_type,
              s.slug,
              s.owner_username || '',
              s.owner_email || '',
              s.owner_full_name || '',
            ]
              .join(' ')
              .toLowerCase();
            return hay.includes(q);
          })
        : enriched;

      const tsOrZero = (val: string | null | undefined): number => {
        if (!val) return 0;
        const ms = parseTimestampUtcMs(val);
        return ms ?? 0;
      };

      const sorted = [...filtered].sort((a, b) => {
        if (sort === 'expired_asc') {
          const diff =
            tsOrZero(a.expired_at || a.listing_ends_at || a.created_at) -
            tsOrZero(b.expired_at || b.listing_ends_at || b.created_at);
          return diff !== 0 ? diff : Number(a.id) - Number(b.id);
        }
        if (sort === 'published_desc') {
          const diff =
            tsOrZero(b.published_at || b.listing_starts_at || b.created_at) -
            tsOrZero(a.published_at || a.listing_starts_at || a.created_at);
          return diff !== 0 ? diff : Number(b.id) - Number(a.id);
        }
        if (sort === 'votes_desc') {
          const diff = b.votes - a.votes;
          return diff !== 0 ? diff : Number(b.id) - Number(a.id);
        }
        if (sort === 'views_desc') {
          const diff = b.detail_views - a.detail_views;
          return diff !== 0 ? diff : Number(b.id) - Number(a.id);
        }
        if (sort === 'name_asc') {
          const cmp = a.name.localeCompare(b.name, 'tr');
          return cmp !== 0 ? cmp : Number(a.id) - Number(b.id);
        }
        // default: expired_desc
        const diff =
          tsOrZero(b.expired_at || b.listing_ends_at || b.created_at) -
          tsOrZero(a.expired_at || a.listing_ends_at || a.created_at);
        return diff !== 0 ? diff : Number(b.id) - Number(a.id);
      });

      const total = sorted.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      return {
        servers: sorted.slice(offset, offset + limit),
        pagination: { page: safePage, limit, total, totalPages },
      };
    },

    async republishExpiredServer(id) {
      const idNum = toPositiveInt(id);
      if (!idNum) return null;
      const supabase = client();
      const existing = assertOk(
        await supabase.from('servers').select('*').eq('id', idNum).maybeSingle(),
        'republishExpiredServer:get'
      ) as Record<string, unknown> | null;
      if (!existing) return null;

      const { startsAt, endsAt } = computeListingWindow();
      const firstPublishedAt =
        (existing.published_at ? String(existing.published_at) : null) ||
        (existing.listing_starts_at ? String(existing.listing_starts_at) : null) ||
        startsAt;

      const updRes = await supabase
        .from('servers')
        .update({
          listing_status: 'active',
          published_at: firstPublishedAt,
          listing_starts_at: startsAt,
          listing_ends_at: endsAt,
          expired_at: null,
        })
        .eq('id', idNum)
        .select('*')
        .single();
      const updated = assertSingle(updRes, 'republishExpiredServer:update') as Record<
        string,
        unknown
      >;
      const userMap = await fetchUsersMap(
        updated.owner_id != null ? [String(updated.owner_id)] : []
      );
      return formatAdminServerRow(
        updated,
        updated.owner_id != null ? userMap.get(String(updated.owner_id)) : undefined
      );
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
      const { startsAt: nowIso, endsAt: listingEndsAt } = computeListingWindow();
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

      const initialStage = resolveAutoEnabled() ? 0 : -1;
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
        auto_boost_stage: initialStage,
        auto_votes: 0,
        auto_views: 0,
        listing_status: 'active',
        published_at: nowIso,
        listing_starts_at: nowIso,
        listing_ends_at: listingEndsAt,
        expired_at: null,
        is_demo: false,
      };

      let insRes = await supabase.from('servers').insert(insertPayload).select('*').single();
      if (isSchemaNotMigratedError(insRes.error)) {
        const {
          listing_status: _ls,
          published_at: _pa,
          listing_starts_at: _lsa,
          listing_ends_at: _lea,
          expired_at: _ea,
          ...withoutListingPayload
        } = insertPayload;
        insRes = await supabase.from('servers').insert(withoutListingPayload).select('*').single();
        if (isSchemaNotMigratedError(insRes.error)) {
          const {
            package_tier: _pt,
            package_starts_at: _ps,
            package_ends_at: _pe,
            auto_boost_stage: _abs,
            auto_votes: _av,
            auto_views: _avw,
            ...fallbackPayload
          } = withoutListingPayload;
          insRes = await supabase.from('servers').insert(fallbackPayload).select('*').single();
        }
      }
      const created = assertOk(insRes, 'createAdminServer:insert');
      return formatAdminServerRow(created as Record<string, unknown>);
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

      return formatAdminServerRow(updated as Record<string, unknown>);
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

    async listPublicAdSpaces() {
      return buildAdSpacesSupabase();
    },

    async listAdminAdSpaces() {
      return buildAdSpacesSupabase();
    },

    async updateAdminAdSpace(areaOrSlot, input: AdminAdSpaceUpdateInput) {
      const supabase = client();
      const keyStr = String(areaOrSlot || '').trim();
      let areaKey: AdAreaKey | null = keyStr in AD_AREA_DEFINITIONS ? (keyStr as AdAreaKey) : null;
      if (!areaKey) {
        const found = await supabase
          .from('ad_placements')
          .select('area_key, slot_key')
          .eq('slot_key', keyStr)
          .maybeSingle();
        if (found.data) {
          areaKey = (found.data.area_key as AdAreaKey) || slotKeyToAreaKey(String(found.data.slot_key));
        }
      }
      if (!areaKey) return null;
      const def = AD_AREA_DEFINITIONS[areaKey];

      const getRes = await supabase
        .from('ad_placements')
        .select('*')
        .eq('slot_key', def.canonicalSlot)
        .maybeSingle();
      if (getRes.error) {
        if (isSchemaNotMigratedError(getRes.error)) return null;
        throw new Error(formatPgError(getRes.error, 'updateAdminAdSpace:get', getRes.status));
      }
      const existing = getRes.data as Record<string, unknown> | null;
      if (!existing) return null;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const nextName =
        input.name !== undefined ? input.name.trim() || def.defaultName : String(existing.name || def.defaultName);
      const nextDesc = input.description !== undefined ? input.description.trim() : String(existing.description || '');
      const nextDims = input.dimensions_text !== undefined ? input.dimensions_text.trim() : String(existing.dimensions_text || '');
      const nextRatios = input.supported_ratios !== undefined ? input.supported_ratios.trim() : String(existing.supported_ratios || '');
      const nextDaily = input.daily_price_tl !== undefined ? Math.max(0, Number(input.daily_price_tl)) : Number(existing.daily_price_tl || 250);
      const nextWeekly = input.weekly_price_tl !== undefined ? Math.max(0, Number(input.weekly_price_tl)) : Number(existing.weekly_price_tl || 1200);
      const nextMonthly = input.monthly_price_tl !== undefined ? Math.max(0, Number(input.monthly_price_tl)) : Number(existing.monthly_price_tl || 4000);
      const nextAreaIsActive = input.area_is_active !== undefined ? Boolean(input.area_is_active) : existing.area_is_active !== undefined ? Boolean(existing.area_is_active) : true;
      const nextIsForSale = input.is_for_sale !== undefined ? Boolean(input.is_for_sale) : existing.is_for_sale !== undefined ? Boolean(existing.is_for_sale) : true;
      const nextMaxConcurrent = input.max_concurrent_ads !== undefined ? Math.max(1, Math.min(20, Math.round(Number(input.max_concurrent_ads)))) : Math.max(1, Number(existing.max_concurrent_ads || 3));

      const nextBannerIsActive =
        input.is_active !== undefined
          ? Boolean(input.is_active)
          : input.status === 'active'
            ? true
            : input.status === 'inactive' || input.status === 'expired'
              ? false
              : Boolean(existing.is_active);
      const nextStatus: 'active' | 'inactive' | 'expired' = nextBannerIsActive
        ? 'active'
        : input.status === 'expired'
          ? 'expired'
          : 'inactive';
      const nextTitle = input.title !== undefined ? input.title : String(existing.title || '');
      const nextSubtitle = input.subtitle !== undefined ? input.subtitle : String(existing.subtitle || '');
      const nextImageUrl = input.image_url !== undefined ? input.image_url : String(existing.image_url || '');
      const nextTargetUrl = input.target_url !== undefined ? input.target_url : String(existing.target_url || '');
      let nextStartsAt = input.starts_at !== undefined ? input.starts_at : (existing.starts_at as string | null);
      let nextEndsAt = input.ends_at !== undefined ? input.ends_at : (existing.ends_at as string | null);
      if (nextBannerIsActive && !nextStartsAt) nextStartsAt = nowIso;
      if (nextBannerIsActive && !nextEndsAt) nextEndsAt = new Date(nowMs + 7 * 86400000).toISOString();
      const nextCooldown =
        input.popup_cooldown_hours !== undefined
          ? Math.max(1, Number(input.popup_cooldown_hours))
          : Number(existing.popup_cooldown_hours || 12);

      assertOk(
        await supabase
          .from('ad_placements')
          .update({
            name: nextName,
            description: nextDesc,
            dimensions_text: nextDims,
            supported_ratios: nextRatios,
            daily_price_tl: nextDaily,
            weekly_price_tl: nextWeekly,
            monthly_price_tl: nextMonthly,
            area_is_active: nextAreaIsActive,
            is_for_sale: nextIsForSale,
            max_concurrent_ads: nextMaxConcurrent,
            is_active: nextBannerIsActive,
            status: nextStatus,
            title: nextTitle,
            subtitle: nextSubtitle,
            image_url: nextImageUrl,
            target_url: nextTargetUrl,
            starts_at: nextStartsAt,
            ends_at: nextEndsAt,
            popup_cooldown_hours: nextCooldown,
            updated_at: nowIso,
          })
          .eq('slot_key', def.canonicalSlot),
        'updateAdminAdSpace:update'
      );

      await supabase
        .from('ad_placements')
        .update({
          area_is_active: nextAreaIsActive,
          is_for_sale: nextIsForSale,
          updated_at: nowIso,
        })
        .in('slot_key', def.pairedSlots);

      if (areaKey === 'top_banner' || areaKey === 'entry_popup') {
        const mobilePaired = areaKey === 'top_banner' ? 'mobile_top' : 'mobile_popup';
        await supabase
          .from('ad_placements')
          .update({
            is_active: nextBannerIsActive,
            status: nextStatus,
            title: nextTitle,
            subtitle: nextSubtitle,
            image_url: nextImageUrl,
            target_url: nextTargetUrl,
            starts_at: nextStartsAt,
            ends_at: nextEndsAt,
            popup_cooldown_hours: nextCooldown,
            updated_at: nowIso,
          })
          .eq('slot_key', mobilePaired);
      }

      if (nextBannerIsActive && nextImageUrl.startsWith('/api/ads/media/')) {
        const mediaKey = nextImageUrl.slice('/api/ads/media/'.length).split('?')[0];
        if (isSafeStorageKey(mediaKey)) {
          await supabase
            .from('ad_media_assets')
            .update({ approval_status: 'approved' })
            .eq('storage_key', mediaKey);
        }
      }

      const spaces = await buildAdSpacesSupabase();
      return spaces.find((s) => s.area_key === areaKey) || null;
    },

    async listPublicAdProducts() {
      const products = await buildAdProductsSupabase();
      return products.filter((p) => p.is_active).map((p) => toPublicAdProductSupabase(p));
    },

    async listAdminAdProducts() {
      return buildAdProductsSupabase();
    },

    async updateAdminAdProduct(keyOrId, input: AdminAdProductUpdateInput) {
      const supabase = client();
      const idNum = toPositiveInt(keyOrId);
      let getRes = idNum
        ? await supabase.from('ad_products').select('*').eq('id', idNum).maybeSingle()
        : await supabase.from('ad_products').select('*').eq('product_key', String(keyOrId)).maybeSingle();
      if (getRes.error) {
        if (isSchemaNotMigratedError(getRes.error)) return null;
        throw new Error(formatPgError(getRes.error, 'updateAdminAdProduct:get', getRes.status));
      }
      if (!getRes.data && !idNum) {
        const resolvedKey = resolveSellableProductKeyFromAny(String(keyOrId));
        if (resolvedKey) {
          await ensureCanonicalAdProductSupabase(resolvedKey);
          getRes = await supabase.from('ad_products').select('*').eq('product_key', resolvedKey).maybeSingle();
        }
      }
      const existing = getRes.data as Record<string, unknown> | null;
      if (!existing) return null;

      const productKey = String(existing.product_key) as SellableAdProductKey;
      const prodDef = SELLABLE_PRODUCT_DEFINITIONS[productKey];
      if (!prodDef) return null;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const nextName =
        input.name !== undefined ? input.name.trim() || prodDef.defaultName : String(existing.name);
      const nextDesc =
        input.description !== undefined ? input.description.trim() : String(existing.description || '');
      const nextPrice =
        input.price_tl !== undefined
          ? Math.max(0, Number(input.price_tl))
          : Number(existing.price_tl ?? prodDef.defaultPriceTl);
      const nextIsActive =
        input.is_active !== undefined ? Boolean(input.is_active) : Boolean(existing.is_active);
      const nextIsForSale =
        input.is_for_sale !== undefined
          ? Boolean(input.is_for_sale)
          : existing.is_for_sale !== undefined
            ? Boolean(existing.is_for_sale)
            : true;
      const nextMaxConcurrent =
        input.max_concurrent_ads !== undefined
          ? Math.max(1, Math.min(20, Math.round(Number(input.max_concurrent_ads))))
          : Math.max(1, Number(existing.max_concurrent_ads || 3));

      const updRes = await supabase
        .from('ad_products')
        .update({
          name: nextName,
          description: nextDesc,
          price_tl: nextPrice,
          duration_days: FIXED_AD_DURATION_DAYS,
          is_active: nextIsActive,
          is_for_sale: nextIsForSale,
          max_concurrent_ads: nextMaxConcurrent,
          updated_at: nowIso,
        })
        .eq('id', Number(existing.id));

      if (isSchemaNotMigratedError(updRes.error)) {
        assertOk(
          await supabase
            .from('ad_products')
            .update({
              name: nextName,
              description: nextDesc,
              price_tl: nextPrice,
              duration_days: FIXED_AD_DURATION_DAYS,
              is_active: nextIsActive,
              updated_at: nowIso,
            })
            .eq('id', Number(existing.id)),
          'updateAdminAdProduct:updateV4'
        );
      } else {
        assertOk(updRes, 'updateAdminAdProduct:update');
      }

      const splitPrice =
        prodDef.areaKeys.length > 1
          ? Math.round((nextPrice / prodDef.areaKeys.length) * 100) / 100
          : nextPrice;

      for (const ak of prodDef.areaKeys) {
        const areaDef = AD_AREA_DEFINITIONS[ak];
        const allSlots = Array.from(new Set([areaDef.canonicalSlot, ...areaDef.pairedSlots]));
        await supabase
          .from('ad_placements')
          .update({
            area_is_active: nextIsActive,
            is_for_sale: nextIsForSale,
            max_concurrent_ads: nextMaxConcurrent,
            weekly_price_tl: splitPrice,
            updated_at: nowIso,
          })
          .in('slot_key', allSlots);
      }

      const hasBannerPatch =
        input.banner_is_active !== undefined ||
        input.status !== undefined ||
        input.title !== undefined ||
        input.subtitle !== undefined ||
        input.image_url !== undefined ||
        input.target_url !== undefined ||
        input.starts_at !== undefined ||
        input.ends_at !== undefined ||
        input.popup_cooldown_hours !== undefined ||
        input.area_creatives !== undefined;

      if (hasBannerPatch) {
        for (const ak of prodDef.areaKeys) {
          const areaDef = AD_AREA_DEFINITIONS[ak];
          const placeRes = await supabase
            .from('ad_placements')
            .select('*')
            .eq('slot_key', areaDef.canonicalSlot)
            .maybeSingle();
          const existingPlacement = placeRes.data as Record<string, unknown> | null;
          if (!existingPlacement) continue;

          const ac = input.area_creatives?.[ak];
          const nextBannerIsActive =
            input.banner_is_active !== undefined
              ? Boolean(input.banner_is_active)
              : input.status === 'active'
                ? true
                : input.status === 'inactive' || input.status === 'expired'
                  ? false
                  : Boolean(existingPlacement.is_active);
          const nextStatus: 'active' | 'inactive' | 'expired' = nextBannerIsActive
            ? 'active'
            : input.status === 'expired'
              ? 'expired'
              : 'inactive';
          const nextTitle =
            ac?.title !== undefined
              ? ac.title
              : input.title !== undefined
                ? input.title
                : String(existingPlacement.title || '');
          const nextSubtitle =
            ac?.subtitle !== undefined
              ? ac.subtitle
              : input.subtitle !== undefined
                ? input.subtitle
                : String(existingPlacement.subtitle || '');
          const nextImageUrl =
            ac?.image_url !== undefined
              ? ac.image_url
              : input.image_url !== undefined
                ? input.image_url
                : String(existingPlacement.image_url || '');
          const nextTargetUrl =
            ac?.target_url !== undefined
              ? ac.target_url
              : input.target_url !== undefined
                ? input.target_url
                : String(existingPlacement.target_url || '');

          let nextStartsAt =
            input.starts_at !== undefined
              ? input.starts_at
              : (existingPlacement.starts_at as string | null);
          let nextEndsAt =
            input.ends_at !== undefined
              ? input.ends_at
              : (existingPlacement.ends_at as string | null);

          if (nextBannerIsActive) {
            const existingIsActive =
              Boolean(existingPlacement.is_active) && String(existingPlacement.status) === 'active';
            const existingEndsMs = parseTimestampUtcMs(
              existingPlacement.ends_at != null ? String(existingPlacement.ends_at) : null
            );
            const existingStillValid =
              existingIsActive && (existingEndsMs === null || existingEndsMs > nowMs);
            const explicitStartMs =
              input.starts_at !== undefined && input.starts_at !== null
                ? parseTimestampUtcMs(input.starts_at)
                : null;
            const existingStartMs = nextStartsAt ? parseTimestampUtcMs(nextStartsAt) : null;
            const effectiveStartMs =
              explicitStartMs ?? (existingStillValid ? (existingStartMs ?? nowMs) : nowMs);
            nextStartsAt = new Date(effectiveStartMs).toISOString();
            nextEndsAt = new Date(effectiveStartMs + FIXED_AD_DURATION_DAYS * 86400000).toISOString();
          }

          const nextCooldown =
            input.popup_cooldown_hours !== undefined
              ? Math.max(1, Number(input.popup_cooldown_hours))
              : Number(existingPlacement.popup_cooldown_hours || 12);

          await supabase
            .from('ad_placements')
            .update({
              is_active: nextBannerIsActive,
              status: nextStatus,
              title: nextTitle,
              subtitle: nextSubtitle,
              image_url: nextImageUrl,
              target_url: nextTargetUrl,
              starts_at: nextStartsAt,
              ends_at: nextEndsAt,
              popup_cooldown_hours: nextCooldown,
              updated_at: nowIso,
            })
            .eq('slot_key', areaDef.canonicalSlot);

          const mobileMirrors: AdPlacementSlotKey[] =
            ak === 'top_banner'
              ? ['mobile_top']
              : ak === 'right_sidebar'
                ? ['mobile_inline']
                : ak === 'entry_popup'
                  ? ['mobile_popup']
                  : [];
          if (mobileMirrors.length > 0) {
            await supabase
              .from('ad_placements')
              .update({
                is_active: nextBannerIsActive,
                status: nextStatus,
                title: nextTitle,
                subtitle: nextSubtitle,
                image_url: nextImageUrl,
                target_url: nextTargetUrl,
                starts_at: nextStartsAt,
                ends_at: nextEndsAt,
                popup_cooldown_hours: nextCooldown,
                updated_at: nowIso,
              })
              .in('slot_key', mobileMirrors);
          }

          if (nextBannerIsActive && nextImageUrl) {
            await approveMediaAssetsForValuesSupabase([], [nextImageUrl]);
          }
        }
      }

      const products = await buildAdProductsSupabase();
      return products.find((p) => p.product_key === productKey) || null;
    },

    async createUserAdOrder(userId, input) {
      const cleanUid = toUuidOrNull(userId);
      if (!cleanUid) {
        return { ok: false, code: 'NOT_FOUND', error: 'Kullanıcı bulunamadı.' };
      }

      const supabase = client();
      await expireEndedSupabaseAds();

      const requestedProducts: Array<{
        product_key: SellableAdProductKey;
        ad_title: string;
        ad_description: string;
        image_url: string;
        image_asset_id: number | null;
        target_url: string;
        area_creatives?: CreateAdOrderInput['area_creatives'];
      }> = [];

      if (Array.isArray(input.products) && input.products.length > 0) {
        for (const rawProd of input.products) {
          if (!rawProd || !SELLABLE_PRODUCT_DEFINITIONS[rawProd.product_key]) {
            return { ok: false, code: 'INVALID', error: 'Geçersiz reklam ürünü seçimi.' };
          }
          requestedProducts.push({
            product_key: rawProd.product_key,
            ad_title: (rawProd.ad_title ?? input.ad_title).trim(),
            ad_description: (rawProd.ad_description ?? input.ad_description ?? '').trim(),
            image_url: (rawProd.image_url ?? input.image_url).trim(),
            image_asset_id:
              rawProd.image_asset_id !== undefined ? rawProd.image_asset_id : input.image_asset_id,
            target_url: (rawProd.target_url ?? input.target_url).trim(),
            area_creatives: rawProd.area_creatives ?? input.area_creatives,
          });
        }
      } else if (Array.isArray(input.product_keys) && input.product_keys.length > 0) {
        for (const rawKey of input.product_keys) {
          const resolvedKey = resolveSellableProductKeyFromAny(String(rawKey || ''));
          if (!resolvedKey) {
            return {
              ok: false,
              code: 'INVALID',
              error:
                'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları tekil olarak satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
            };
          }
          requestedProducts.push({
            product_key: resolvedKey,
            ad_title: input.ad_title.trim(),
            ad_description: (input.ad_description || '').trim(),
            image_url: input.image_url.trim(),
            image_asset_id: input.image_asset_id,
            target_url: input.target_url.trim(),
            area_creatives: input.area_creatives,
          });
        }
      } else if (Array.isArray(input.items) && input.items.length > 0) {
        for (const raw of input.items) {
          if (!raw) {
            return { ok: false, code: 'INVALID', error: 'Geçersiz reklam alanı seçimi.' };
          }
          if (raw.duration_type && raw.duration_type !== 'weekly') {
            return {
              ok: false,
              code: 'INVALID',
              error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.',
            };
          }
          if (WIDE_BUNDLE_AREAS.includes(raw.area_key)) {
            return {
              ok: false,
              code: 'INVALID',
              error:
                'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
            };
          }
          const resolvedKey = resolveSellableProductKeyFromAny(raw.area_key);
          if (!resolvedKey) {
            return { ok: false, code: 'INVALID', error: 'Geçersiz reklam alanı seçimi.' };
          }
          requestedProducts.push({
            product_key: resolvedKey,
            ad_title: (raw.ad_title ?? input.ad_title).trim(),
            ad_description: (raw.ad_description ?? input.ad_description ?? '').trim(),
            image_url: (raw.image_url ?? input.image_url).trim(),
            image_asset_id:
              raw.image_asset_id !== undefined ? raw.image_asset_id : input.image_asset_id,
            target_url: (raw.target_url ?? input.target_url).trim(),
          });
        }
      } else if (input.product_key) {
        if (WIDE_BUNDLE_AREAS.includes(input.product_key as AdAreaKey)) {
          return {
            ok: false,
            code: 'INVALID',
            error:
              'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
          };
        }
        const resolvedKey = resolveSellableProductKeyFromAny(String(input.product_key));
        if (!resolvedKey) {
          return { ok: false, code: 'NOT_FOUND', error: 'Seçilen reklam ürünü bulunamadı.' };
        }
        requestedProducts.push({
          product_key: resolvedKey,
          ad_title: input.ad_title.trim(),
          ad_description: (input.ad_description || '').trim(),
          image_url: input.image_url.trim(),
          image_asset_id: input.image_asset_id,
          target_url: input.target_url.trim(),
          area_creatives: input.area_creatives,
        });
      }

      if (requestedProducts.length === 0) {
        return { ok: false, code: 'INVALID', error: 'En az bir reklam ürünü seçmelisiniz.' };
      }

      const seenProducts = new Set<SellableAdProductKey>();
      for (const p of requestedProducts) {
        if (seenProducts.has(p.product_key)) {
          return {
            ok: false,
            code: 'INVALID',
            error: `Aynı sipariş içinde ${SELLABLE_PRODUCT_DEFINITIONS[p.product_key].defaultName} birden fazla kez seçilemez.`,
          };
        }
        seenProducts.add(p.product_key);
      }

      const catalog = await buildAdProductsSupabase();
      const productByKey = new Map(catalog.map((p) => [p.product_key, p]));

      let totalPriceTl = 0;
      const selectedCatalogProducts: AdminAdProductRecord[] = [];
      const resolvedItems: Array<{
        area_key: AdAreaKey;
        slot_key: AdPlacementSlotKey;
        area_name: string;
        duration_type: AdDurationType;
        duration_days: number;
        unit_price_tl: number;
        ad_title: string;
        ad_description: string;
        image_url: string;
        image_asset_id: number | null;
        target_url: string;
      }> = [];

      for (const reqProd of requestedProducts) {
        const prod = productByKey.get(reqProd.product_key);
        if (!prod) {
          return { ok: false, code: 'NOT_FOUND', error: 'Seçilen reklam ürünü bulunamadı.' };
        }
        if (!prod.is_active || !prod.is_for_sale) {
          return {
            ok: false,
            code: 'INACTIVE',
            error: `${prod.name} şu anda pasif veya satışa kapalıdır.`,
          };
        }
        if (!prod.is_available) {
          return {
            ok: false,
            code: 'CONFLICT',
            error: `${prod.name} şu anda maksimum doluluk kapasitesine ulaşmıştır.`,
          };
        }

        selectedCatalogProducts.push(prod);
        const prodPrice = Number(prod.price_tl || 0);
        totalPriceTl += prodPrice;

        const def = SELLABLE_PRODUCT_DEFINITIONS[reqProd.product_key];
        const areaCount = def.areaKeys.length;
        const baseUnit =
          areaCount > 1 ? Math.round((prodPrice / areaCount) * 100) / 100 : prodPrice;

        def.areaKeys.forEach((ak, idx) => {
          const areaDef = AD_AREA_DEFINITIONS[ak];
          const areaDetail = prod.area_details.find((d) => d.area_key === ak);
          const ac = reqProd.area_creatives?.[ak];
          const unitPrice =
            idx === areaCount - 1 && areaCount > 1
              ? Math.round((prodPrice - baseUnit * (areaCount - 1)) * 100) / 100
              : baseUnit;

            resolvedItems.push({
              area_key: ak,
              slot_key: areaDef.canonicalSlot,
              area_name: areaDetail?.name || areaDef.defaultName,
              duration_type: 'weekly',
              duration_days: FIXED_AD_DURATION_DAYS,
              unit_price_tl: unitPrice,
              ad_title: (
                ac?.ad_title?.trim() ||
                reqProd.ad_title.trim() ||
                input.ad_title.trim()
              ),
              ad_description: (
                ac?.ad_description ??
                reqProd.ad_description ??
                input.ad_description ??
                ''
              ).trim(),
              image_url: (
                ac?.image_url?.trim() ||
                reqProd.image_url.trim() ||
                input.image_url.trim()
              ),
              image_asset_id:
                (ac?.image_asset_id !== undefined
                  ? ac.image_asset_id
                  : reqProd.image_asset_id !== undefined
                    ? reqProd.image_asset_id
                    : input.image_asset_id) ?? null,
              target_url: (
                ac?.target_url?.trim() ||
                reqProd.target_url.trim() ||
                input.target_url.trim()
              ),
            });
          });
        }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const reservationExpiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
      const orderCode = generateAdOrderCode();
      const allocatedSlots = resolvedItems.map((r) => r.slot_key);
      const singleProduct =
        selectedCatalogProducts.length === 1 ? selectedCatalogProducts[0] : null;
      const productKey = singleProduct ? singleProduct.product_key : 'multi_space';
      const productId = singleProduct
        ? await ensureCanonicalAdProductSupabase(singleProduct.product_key as SellableAdProductKey)
        : null;
      const productNameSnapshot = selectedCatalogProducts.map((p) => p.name).join(' + ');

      const orderPayload = {
        order_code: orderCode,
        user_id: cleanUid,
        product_id: productId,
        product_key: productKey,
        product_name_snapshot: productNameSnapshot,
        allocated_slots: allocatedSlots,
        server_name: input.server_name.trim(),
        contact_name: (input.contact_name || '').trim(),
        contact_info: input.contact_info.trim(),
        ad_title: input.ad_title.trim(),
        ad_description: (input.ad_description || '').trim(),
        image_url: input.image_url.trim(),
        image_asset_id: input.image_asset_id ?? null,
        target_url: input.target_url.trim(),
        price_tl: Number(totalPriceTl.toFixed(2)),
        duration_days: FIXED_AD_DURATION_DAYS,
        payment_method: input.payment_method,
        sender_name: input.sender_name.trim(),
        payment_status: 'pending',
        order_status: 'pending_payment',
        reservation_expires_at: reservationExpiresAt,
        created_at: nowIso,
        updated_at: nowIso,
      };

      let orderInsertRes = await supabase
        .from('ad_orders')
        .insert(orderPayload)
        .select('*')
        .single();

      // If product_id foreign key failed (e.g., stale or deleted product row), retry with nullable product_id = null
      if (orderInsertRes.error && orderInsertRes.error.code === '23503' && productId !== null) {
        const msg = String(orderInsertRes.error.message || '').toLowerCase();
        if (msg.includes('product_id')) {
          orderInsertRes = await supabase
            .from('ad_orders')
            .insert({ ...orderPayload, product_id: null })
            .select('*')
            .single();
        }
      }

      if (orderInsertRes.error) {
        console.error(
          'createUserAdOrder insertOrder hatası:',
          formatPgError(orderInsertRes.error, 'createUserAdOrder:insertOrder', orderInsertRes.status)
        );
        const pgCode = String(orderInsertRes.error.code || '');
        if (pgCode === '23502' || pgCode === '23514' || isSchemaNotMigratedError(orderInsertRes.error)) {
          return {
            ok: false,
            code: 'INVALID',
            error:
              'Veritabanı reklam sipariş tablosu güncel değil (V5 migration uygulanmamış). Lütfen supabase/migration_ad_model_v5.sql dosyasını çalıştırın.',
          };
        }
        throw new Error(
          formatPgError(orderInsertRes.error, 'createUserAdOrder:insertOrder', orderInsertRes.status)
        );
      }

      const insertedOrder = assertSingle(orderInsertRes, 'createUserAdOrder:insertOrder');
      const orderId = Number(insertedOrder.id);

      const itemsInsertRes = await supabase.from('ad_order_items').insert(
        resolvedItems.map((item) => ({
          order_id: orderId,
          area_key: item.area_key,
          slot_key: item.slot_key,
          area_name_snapshot: item.area_name,
          duration_type: item.duration_type,
          duration_days: item.duration_days,
          unit_price_tl: item.unit_price_tl,
          ad_title: item.ad_title,
          ad_description: item.ad_description,
          image_url: item.image_url,
          image_asset_id: item.image_asset_id ?? null,
          target_url: item.target_url,
          approval_status: 'pending',
          item_status: 'pending_payment',
          created_at: nowIso,
          updated_at: nowIso,
        }))
      );
      if (itemsInsertRes.error) {
        console.error(
          'createUserAdOrder items hatası:',
          formatPgError(itemsInsertRes.error, 'createUserAdOrder:items', itemsInsertRes.status)
        );
        if (!isSchemaNotMigratedError(itemsInsertRes.error)) {
          await supabase.from('ad_orders').delete().eq('id', orderId);
          if (String(itemsInsertRes.error.code || '') === '23514') {
            return {
              ok: false,
              code: 'INVALID',
              error:
                'Veritabanı reklam kalemi kısıtlaması güncel değil. Lütfen supabase/migration_ad_model_v5.sql dosyasını çalıştırın.',
            };
          }
          throw new Error(
            formatPgError(itemsInsertRes.error, 'createUserAdOrder:items', itemsInsertRes.status)
          );
        }
      }

      for (const item of resolvedItems) {
        const resvInsert = await supabase.from('ad_slot_reservations').insert({
          order_id: orderId,
          slot_key: item.slot_key,
          status: 'reserved',
          expires_at: reservationExpiresAt,
          created_at: nowIso,
          updated_at: nowIso,
        });
        if (resvInsert.error && !isPgUniqueViolation(resvInsert.error)) {
          console.error(
            'createUserAdOrder reservation hatası:',
            formatPgError(resvInsert.error, 'createUserAdOrder:reservation', resvInsert.status)
          );
        }
      }

      const itemsMap = await fetchOrderItemsWithStatsSupabase([orderId]);
      return {
        ok: true,
        order: formatUserAdOrderSupabase(insertedOrder, itemsMap.get(orderId) || []),
      };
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
      const rows = (res.data || []) as Array<Record<string, unknown>>;
      const ids = rows.map((r) => Number(r.id));
      const [itemsMap, statsMap] = await Promise.all([
        fetchOrderItemsWithStatsSupabase(ids),
        fetchOrderDirectStatsMapSupabase(ids),
      ]);
      return rows.map((r) => {
        const oid = Number(r.id);
        return formatUserAdOrderSupabase(r, itemsMap.get(oid) || [], statsMap.get(oid));
      });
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
        .from('ad_order_items')
        .update({ item_status: 'cancelled', updated_at: nowIso })
        .eq('order_id', idNum);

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
      const ids = rows.map((r) => Number(r.id));
      const [usersMap, itemsMap, statsMap] = await Promise.all([
        fetchUsersMap(rows.map((r) => String(r.user_id || '')).filter(Boolean)),
        fetchOrderItemsWithStatsSupabase(ids),
        fetchOrderDirectStatsMapSupabase(ids),
      ]);
      const priority: Record<string, number> = {
        awaiting_approval: 0,
        pending_payment: 1,
        active: 2,
        paused: 3,
      };
      return rows
        .map((r) => {
          const oid = Number(r.id);
          return formatAdminAdOrderSupabase(
            r,
            usersMap.get(String(r.user_id || '')),
            itemsMap.get(oid) || [],
            statsMap.get(oid)
          );
        })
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

      const enrichOrder = async (row: Record<string, unknown>): Promise<AdminAdOrderRecord> => {
        const oid = Number(row.id);
        const [usersMap, itemsMap, statsMap] = await Promise.all([
          fetchUsersMap([String(row.user_id || '')].filter(Boolean)),
          fetchOrderItemsWithStatsSupabase([oid]),
          fetchOrderDirectStatsMapSupabase([oid]),
        ]);
        return formatAdminAdOrderSupabase(
          row,
          usersMap.get(String(row.user_id || '')),
          itemsMap.get(oid) || [],
          statsMap.get(oid)
        );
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
        await supabase
          .from('ad_order_items')
          .update({ item_status: 'awaiting_approval', updated_at: nowIso })
          .eq('order_id', idNum)
          .eq('item_status', 'pending_payment');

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

        const itemRes = await supabase
          .from('ad_order_items')
          .select('*')
          .eq('order_id', idNum)
          .order('id', { ascending: true });
        const itemRows = (!isSchemaNotMigratedError(itemRes.error) ? itemRes.data : []) as Array<
          Record<string, unknown>
        >;
        if (itemRows.length === 0) {
          return {
            ok: false,
            code: 'INVALID',
            error: 'Bu siparişe atanmış reklam alanı bulunamadı.',
          };
        }

        const customStartMs = opts?.starts_at ? parseTimestampUtcMs(opts.starts_at) : null;
        if (opts?.starts_at && customStartMs === null) {
          return { ok: false, code: 'INVALID', error: 'Başlangıç tarihi geçersiz.' };
        }

        const baseStartsMs = customStartMs ?? nowMs;
        const baseStartsIso = new Date(baseStartsMs).toISOString();
        const fixedEndsIso = new Date(baseStartsMs + FIXED_AD_DURATION_DAYS * 86400000).toISOString();

        await supabase
          .from('ad_slot_reservations')
          .update({ status: 'released', updated_at: nowIso })
          .eq('order_id', idNum);

        const assetIdsToApprove: Array<number | null> = [
          existing.image_asset_id != null ? Number(existing.image_asset_id) : null,
        ];
        const imageUrlsToApprove: Array<string | null> = [
          existing.image_url ? String(existing.image_url) : null,
        ];

        for (const item of itemRows) {
          if (String(item.item_status) === 'rejected' || String(item.item_status) === 'cancelled') {
            continue;
          }

          await supabase
            .from('ad_order_items')
            .update({
              approval_status: 'approved',
              item_status: 'active',
              duration_type: 'weekly',
              duration_days: FIXED_AD_DURATION_DAYS,
              starts_at: baseStartsIso,
              ends_at: fixedEndsIso,
              updated_at: nowIso,
            })
            .eq('id', Number(item.id));

          await supabase.from('ad_slot_reservations').insert({
            order_id: idNum,
            slot_key: String(item.slot_key),
            status: 'active',
            expires_at: fixedEndsIso,
            created_at: nowIso,
            updated_at: nowIso,
          });

          if (item.image_asset_id != null) assetIdsToApprove.push(Number(item.image_asset_id));
          if (item.image_url) imageUrlsToApprove.push(String(item.image_url));
        }

        const updated = assertSingle(
          await supabase
            .from('ad_orders')
            .update({
              payment_status: 'paid',
              order_status: 'active',
              duration_days: FIXED_AD_DURATION_DAYS,
              starts_at: baseStartsIso,
              ends_at: fixedEndsIso,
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

        await approveMediaAssetsForValuesSupabase(assetIdsToApprove, imageUrlsToApprove);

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
          .from('ad_order_items')
          .update({ item_status: 'paused', approval_status: 'unpublished', updated_at: nowIso })
          .eq('order_id', idNum)
          .in('item_status', ['active', 'awaiting_approval']);

        await supabase
          .from('ad_slot_reservations')
          .update({ status: 'released', updated_at: nowIso })
          .eq('order_id', idNum)
          .in('status', ['reserved', 'active']);

        await supabase
          .from('ad_placements')
          .update({ is_active: false, status: 'inactive', order_id: null, order_item_id: null, updated_at: nowIso })
          .eq('order_id', idNum);

        return { ok: true, order: await enrichOrder(updated) };
      }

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
        .from('ad_order_items')
        .update({ item_status: nextOrderStatus, approval_status: 'rejected', updated_at: nowIso })
        .eq('order_id', idNum);

      await supabase
        .from('ad_slot_reservations')
        .update({ status: 'released', updated_at: nowIso })
        .eq('order_id', idNum)
        .in('status', ['reserved', 'active']);

      await supabase
        .from('ad_placements')
        .update({ is_active: false, status: 'inactive', order_id: null, order_item_id: null, updated_at: nowIso })
        .eq('order_id', idNum);

      return { ok: true, order: await enrichOrder(updated) };
    },

    async reviewAdminAdOrderItem(orderId, itemId, adminId, action, opts) {
      await expireEndedSupabaseAds();
      const oid = toPositiveInt(orderId);
      const iid = toPositiveInt(itemId);
      const cleanAdminId = toUuidOrNull(adminId);
      if (!oid || !iid || !cleanAdminId) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam kalemi bulunamadı.' };
      }
      const supabase = client();
      const [ordRes, itemRes] = await Promise.all([
        supabase.from('ad_orders').select('*').eq('id', oid).maybeSingle(),
        supabase.from('ad_order_items').select('*').eq('id', iid).eq('order_id', oid).maybeSingle(),
      ]);
      const orderRow = ordRes.data as Record<string, unknown> | null;
      const itemRow = itemRes.data as Record<string, unknown> | null;
      if (!orderRow || !itemRow) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam kalemi bulunamadı.' };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const itemArea = String(itemRow.area_key) as AdAreaKey;
      const isBundleItem =
        WIDE_BUNDLE_AREAS.includes(itemArea) || String(orderRow.product_key) === 'wide_package';

      let targetRows: Array<Record<string, unknown>> = [itemRow];
      if (isBundleItem) {
        const bundleRes = await supabase
          .from('ad_order_items')
          .select('*')
          .eq('order_id', oid)
          .in('area_key', ['top_banner', 'left_sidebar', 'right_sidebar'])
          .order('id', { ascending: true });
        if (!isSchemaNotMigratedError(bundleRes.error) && bundleRes.data && bundleRes.data.length > 0) {
          targetRows = bundleRes.data as Array<Record<string, unknown>>;
        }
      }

      if (action === 'approve_and_activate') {
        if (String(orderRow.payment_status) !== 'paid') {
          return {
            ok: false,
            code: 'PAYMENT_REQUIRED',
            error: 'Ödeme doğrulanmadan alan reklamı yayına alınamaz.',
          };
        }
        const customStartMs = opts?.starts_at ? parseTimestampUtcMs(opts.starts_at) : null;
        if (opts?.starts_at && customStartMs === null) {
          return { ok: false, code: 'INVALID', error: 'Başlangıç tarihi geçersiz.' };
        }
        const startsMs = customStartMs ?? nowMs;
        const startsIso = new Date(startsMs).toISOString();
        const endsIso = new Date(startsMs + FIXED_AD_DURATION_DAYS * 86400000).toISOString();

        const assetIds: Array<number | null> = [
          orderRow.image_asset_id != null ? Number(orderRow.image_asset_id) : null,
        ];
        const imageUrls: Array<string | null> = [
          orderRow.image_url ? String(orderRow.image_url) : null,
        ];

        for (const t of targetRows) {
          const tid = Number(t.id);
          await supabase
            .from('ad_order_items')
            .update({
              approval_status: 'approved',
              item_status: 'active',
              duration_type: 'weekly',
              duration_days: FIXED_AD_DURATION_DAYS,
              starts_at: startsIso,
              ends_at: endsIso,
              updated_at: nowIso,
            })
            .eq('id', tid);

          await supabase
            .from('ad_slot_reservations')
            .update({ status: 'released', updated_at: nowIso })
            .eq('order_id', oid)
            .eq('slot_key', String(t.slot_key))
            .in('status', ['reserved', 'active']);

          await supabase.from('ad_slot_reservations').insert({
            order_id: oid,
            slot_key: String(t.slot_key),
            status: 'active',
            expires_at: endsIso,
            created_at: nowIso,
            updated_at: nowIso,
          });

          if (t.image_asset_id != null) assetIds.push(Number(t.image_asset_id));
          if (t.image_url) imageUrls.push(String(t.image_url));
        }

        await supabase
          .from('ad_orders')
          .update({
            order_status: 'active',
            duration_days: FIXED_AD_DURATION_DAYS,
            starts_at: orderRow.starts_at ?? startsIso,
            ends_at: endsIso,
            approved_by: orderRow.approved_by ?? cleanAdminId,
            approved_at: orderRow.approved_at ?? nowIso,
            updated_at: nowIso,
          })
          .eq('id', oid);

        await approveMediaAssetsForValuesSupabase(assetIds, imageUrls);
      } else if (action === 'pause' || action === 'unpublish') {
        for (const t of targetRows) {
          await supabase
            .from('ad_order_items')
            .update({ approval_status: 'unpublished', item_status: 'paused', updated_at: nowIso })
            .eq('id', Number(t.id));
          await supabase
            .from('ad_slot_reservations')
            .update({ status: 'released', updated_at: nowIso })
            .eq('order_id', oid)
            .eq('slot_key', String(t.slot_key))
            .in('status', ['reserved', 'active']);
        }
      } else {
        for (const t of targetRows) {
          await supabase
            .from('ad_order_items')
            .update({ approval_status: 'rejected', item_status: 'rejected', updated_at: nowIso })
            .eq('id', Number(t.id));
          await supabase
            .from('ad_slot_reservations')
            .update({ status: 'released', updated_at: nowIso })
            .eq('order_id', oid)
            .eq('slot_key', String(t.slot_key))
            .in('status', ['reserved', 'active']);
        }
      }

      const remRes = await supabase
        .from('ad_order_items')
        .select('id')
        .eq('order_id', oid)
        .eq('item_status', 'active');
      if (action !== 'approve_and_activate' && (!remRes.data || remRes.data.length === 0)) {
        await supabase
          .from('ad_orders')
          .update({
            order_status: action === 'reject' ? 'rejected' : 'paused',
            updated_at: nowIso,
          })
          .eq('id', oid);
      }

      const freshOrd = assertSingle(
        await supabase.from('ad_orders').select('*').eq('id', oid).single(),
        'reviewAdminAdOrderItem:getOrder'
      );
      const [usersMap, itemsMap, statsMap] = await Promise.all([
        fetchUsersMap([String(freshOrd.user_id || '')].filter(Boolean)),
        fetchOrderItemsWithStatsSupabase([oid]),
        fetchOrderDirectStatsMapSupabase([oid]),
      ]);
      return {
        ok: true,
        order: formatAdminAdOrderSupabase(
          freshOrd,
          usersMap.get(String(freshOrd.user_id || '')),
          itemsMap.get(oid) || [],
          statsMap.get(oid)
        ),
      };
    },

    async updateAdminAdOrderTitle(orderId, input) {
      const idNum = toPositiveInt(orderId);
      if (!idNum) {
        return { ok: false, code: 'INVALID', error: 'Geçersiz sipariş kimliği.' };
      }
      const nextTitle = String(input.ad_title || '').trim();
      if (nextTitle.length < 2 || nextTitle.length > 160) {
        return {
          ok: false,
          code: 'INVALID',
          error: 'Reklam başlığı 2 ile 160 karakter arasında olmalıdır.',
        };
      }

      const supabase = client();
      const getRes = await supabase.from('ad_orders').select('*').eq('id', idNum).maybeSingle();
      if (getRes.error) {
        if (isSchemaNotMigratedError(getRes.error)) {
          return { ok: false, code: 'NOT_FOUND', error: 'Reklam sipariş tabloları henüz güncellenmedi.' };
        }
        throw new Error(formatPgError(getRes.error, 'updateAdminAdOrderTitle:get', getRes.status));
      }
      if (!getRes.data) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const nowIso = new Date().toISOString();
      const updatedOrd = assertSingle(
        await supabase
          .from('ad_orders')
          .update({ ad_title: nextTitle, updated_at: nowIso })
          .eq('id', idNum)
          .select('*')
          .single(),
        'updateAdminAdOrderTitle:order'
      );

      const itemsRes = await supabase
        .from('ad_order_items')
        .select('id, ad_title')
        .eq('order_id', idNum);
      if (!isSchemaNotMigratedError(itemsRes.error) && itemsRes.data) {
        if (input.item_titles && Object.keys(input.item_titles).length > 0) {
          for (const it of itemsRes.data as Array<{ id: number }>) {
            const override = input.item_titles[Number(it.id)];
            const resolved =
              typeof override === 'string' && override.trim().length >= 2
                ? override.trim().slice(0, 160)
                : nextTitle;
            await supabase
              .from('ad_order_items')
              .update({ ad_title: resolved, updated_at: nowIso })
              .eq('id', Number(it.id));
          }
        } else {
          await supabase
            .from('ad_order_items')
            .update({ ad_title: nextTitle, updated_at: nowIso })
            .eq('order_id', idNum);
        }
      }

      await supabase
        .from('ad_placements')
        .update({ title: nextTitle, updated_at: nowIso })
        .eq('order_id', idNum);

      const [usersMap, itemsMap, statsMap] = await Promise.all([
        fetchUsersMap([String(updatedOrd.user_id || '')].filter(Boolean)),
        fetchOrderItemsWithStatsSupabase([idNum]),
        fetchOrderDirectStatsMapSupabase([idNum]),
      ]);
      return {
        ok: true,
        order: formatAdminAdOrderSupabase(
          updatedOrd,
          usersMap.get(String(updatedOrd.user_id || '')),
          itemsMap.get(idNum) || [],
          statsMap.get(idNum)
        ),
      };
    },

    async deleteAdminRejectedAdOrder(orderId) {
      const idNum = toPositiveInt(orderId);
      if (!idNum) {
        return { ok: false, code: 'INVALID', error: 'Geçersiz sipariş kimliği.' };
      }

      const supabase = client();
      const res = await supabase
        .from('ad_orders')
        .select('id, order_status')
        .eq('id', idNum)
        .maybeSingle();

      if (res.error) {
        if (isSchemaNotMigratedError(res.error)) {
          return { ok: false, code: 'NOT_FOUND', error: 'Reklam sipariş tabloları henüz güncellenmedi.' };
        }
        throw new Error(formatPgError(res.error, 'deleteAdminRejectedAdOrder:get', res.status));
      }

      const existing = res.data as { id?: number; order_status?: string } | null;
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      if (String(existing.order_status) !== 'rejected') {
        return {
          ok: false,
          code: 'CONFLICT',
          error: 'Yalnızca reddedilmiş durumdaki reklam siparişleri silinebilir.',
        };
      }

      const itemsRes = await supabase
        .from('ad_order_items')
        .select('id, item_status')
        .eq('order_id', idNum);
      if (itemsRes.error && !isSchemaNotMigratedError(itemsRes.error)) {
        throw new Error(formatPgError(itemsRes.error, 'deleteAdminRejectedAdOrder:items', itemsRes.status));
      }
      const itemRows = (itemsRes.data || []) as Array<{ id: number; item_status?: string }>;
      if (itemRows.some((item) => String(item.item_status) === 'active')) {
        return {
          ok: false,
          code: 'CONFLICT',
          error: 'Bu siparişe bağlı aktif reklam kalemi bulunduğu için silinemez.',
        };
      }
      const itemIds = itemRows
        .map((item) => Number(item.id))
        .filter((val) => Number.isInteger(val) && val > 0);

      const activePlaceByOrder = await supabase
        .from('ad_placements')
        .select('id, is_active, status')
        .eq('order_id', idNum);
      if (activePlaceByOrder.error && !isSchemaNotMigratedError(activePlaceByOrder.error)) {
        throw new Error(
          formatPgError(activePlaceByOrder.error, 'deleteAdminRejectedAdOrder:placementsByOrder', activePlaceByOrder.status)
        );
      }
      if (
        (activePlaceByOrder.data || []).some(
          (p: { is_active?: boolean; status?: string }) =>
            Boolean(p.is_active) || String(p.status) === 'active'
        )
      ) {
        return {
          ok: false,
          code: 'CONFLICT',
          error: 'Bu siparişe bağlı aktif reklam yayını bulunduğu için silinemez.',
        };
      }

      if (itemIds.length > 0) {
        const activePlaceByItems = await supabase
          .from('ad_placements')
          .select('id, is_active, status')
          .in('order_item_id', itemIds);
        if (activePlaceByItems.error && !isSchemaNotMigratedError(activePlaceByItems.error)) {
          throw new Error(
            formatPgError(activePlaceByItems.error, 'deleteAdminRejectedAdOrder:placementsByItems', activePlaceByItems.status)
          );
        }
        if (
          (activePlaceByItems.data || []).some(
            (p: { is_active?: boolean; status?: string }) =>
              Boolean(p.is_active) || String(p.status) === 'active'
          )
        ) {
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Bu siparişe bağlı aktif reklam yayını bulunduğu için silinemez.',
          };
        }

        await supabase
          .from('ad_placements')
          .update({ order_id: null, order_item_id: null })
          .in('order_item_id', itemIds)
          .eq('is_active', false);

        await supabase
          .from('advertisement_events')
          .delete()
          .in('order_item_id', itemIds);
      }

      await supabase
        .from('ad_placements')
        .update({ order_id: null, order_item_id: null })
        .eq('order_id', idNum)
        .eq('is_active', false);

      await supabase.from('advertisement_events').delete().eq('order_id', idNum);
      await supabase.from('ad_slot_reservations').delete().eq('order_id', idNum);
      await supabase.from('ad_order_items').delete().eq('order_id', idNum);

      const delRes = await supabase
        .from('ad_orders')
        .delete()
        .eq('id', idNum)
        .eq('order_status', 'rejected')
        .select('id');

      if (delRes.error) {
        throw new Error(formatPgError(delRes.error, 'deleteAdminRejectedAdOrder:delete', delRes.status));
      }
      if (!delRes.data || delRes.data.length === 0) {
        return {
          ok: false,
          code: 'CONFLICT',
          error: 'Sipariş durumu değiştiği için silme işlemi gerçekleştirilemedi.',
        };
      }

      return { ok: true, deletedId: idNum };
    },
  };
}
