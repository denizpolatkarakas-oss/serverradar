import crypto from 'node:crypto';
import {
  formatShortDateIstanbul,
  getIstanbulDateKey,
  getIstanbulIsoWeekKey,
  parseTimestampUtcMs,
} from '../shared/timezone.ts';
import {
  computeAutoMetricsStep,
  getDueStageNumber,
  isAutoMetricsEnabled,
  MAX_AUTO_METRICS_STAGE,
} from './auto-metrics.ts';
import { slugifyTr } from './auth.ts';
import { db } from './db.ts';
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
  AdProductAreaDetail,
  AdSpaceActiveAdSummary,
  AdSpaceRecord,
  AdminAdOrderRecord,
  AdminAdProductRecord,
  AdminAdProductUpdateInput,
  AdminAdSpaceUpdateInput,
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
import { isSupabaseConfigured } from './supabase.ts';

const FIXED_AD_DURATION_DAYS = 7;
const SERVER_LISTING_DURATION_DAYS = 14;
const SERVER_LISTING_DURATION_MS = SERVER_LISTING_DURATION_DAYS * 86400000;

function computeListingWindow(nowMs = Date.now()): { startsAt: string; endsAt: string } {
  return {
    startsAt: new Date(nowMs).toISOString(),
    endsAt: new Date(nowMs + SERVER_LISTING_DURATION_MS).toISOString(),
  };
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

function approveMediaAssetsForValuesSqlite(
  assetIds: Array<number | null | undefined>,
  imageUrls: Array<string | null | undefined>
): void {
  for (const rawId of assetIds) {
    const id = toPositiveIntOrNull(rawId);
    if (id) {
      db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE id = ?").run(id);
    }
  }
  for (const rawUrl of imageUrls) {
    const url = String(rawUrl || '').trim();
    if (url.startsWith('/api/ads/media/')) {
      const mediaKey = url.slice('/api/ads/media/'.length).split('?')[0];
      if (isSafeStorageKey(mediaKey)) {
        db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE storage_key = ?").run(
          mediaKey
        );
      }
    }
  }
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

function getIsoWeekKey(date: Date): string {
  return getIstanbulIsoWeekKey(date);
}

function expireEndedSqliteAds(): {
  expiredCampaigns: number;
  expiredPlacements: number;
  expiredServers: number;
} {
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
       SET status = 'expired', is_active = 0, order_id = NULL, order_item_id = NULL, updated_at = ?
       WHERE (is_active = 1 OR status = 'active')
         AND ends_at IS NOT NULL
         AND datetime(ends_at) <= datetime(?)`
    )
    .run(nowIso, nowIso);

  // Expire individual order items whose broadcast window ended
  db.prepare(
    `UPDATE ad_order_items
     SET item_status = 'expired', updated_at = ?
     WHERE item_status = 'active'
       AND ends_at IS NOT NULL
       AND datetime(ends_at) <= datetime(?)`
  ).run(nowIso, nowIso);

  // Expire active ad_orders whose broadcast window ended or all items expired
  db.prepare(
    `UPDATE ad_orders
     SET order_status = 'expired', updated_at = ?
     WHERE order_status = 'active'
       AND (
         (ends_at IS NOT NULL AND datetime(ends_at) <= datetime(?))
         OR (
           EXISTS (SELECT 1 FROM ad_order_items i WHERE i.order_id = ad_orders.id)
           AND NOT EXISTS (
             SELECT 1 FROM ad_order_items i
             WHERE i.order_id = ad_orders.id
               AND i.item_status IN ('active', 'paused', 'awaiting_approval', 'pending_payment')
           )
         )
       )`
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

  db.prepare(
    `UPDATE ad_order_items
     SET item_status = 'expired', updated_at = ?
     WHERE item_status IN ('pending_payment', 'awaiting_approval')
       AND order_id IN (SELECT id FROM ad_orders WHERE order_status = 'expired')`
  ).run(nowIso);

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

  // Soft-expire newly published servers whose 14-day listing window has elapsed
  // (legacy servers with listing_ends_at IS NULL are never touched)
  const srvRes = db
    .prepare(
      `UPDATE servers
       SET listing_status = 'expired',
           expired_at = COALESCE(expired_at, ?)
       WHERE COALESCE(listing_status, 'active') = 'active'
         AND listing_ends_at IS NOT NULL
         AND datetime(listing_ends_at) <= datetime(?)`
    )
    .run(nowIso, nowIso);

  return {
    expiredCampaigns: Number(campRes.changes || 0),
    expiredPlacements: Number(placeRes.changes || 0),
    expiredServers: Number(srvRes.changes || 0),
  };
}

function buildAdProductsSqlite(): AdminAdProductRecord[] {
  const spaces = buildAdSpacesSqlite();
  const spaceByArea = new Map(spaces.map((s) => [s.area_key, s]));
  const productRows = db
    .prepare('SELECT * FROM ad_products ORDER BY sort_order ASC, id ASC')
    .all() as Array<Record<string, unknown>>;
  const byKey = new Map<string, Record<string, unknown>>();
  for (const r of productRows) {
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

function toPublicAdProduct(p: AdminAdProductRecord): PublicAdProductRecord {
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

function fetchOrderItemsWithStatsSqlite(orderIds: number[]): Map<number, AdOrderItemRecord[]> {
  const result = new Map<number, AdOrderItemRecord[]>();
  if (orderIds.length === 0) return result;
  const placeholders = orderIds.map(() => '?').join(',');
  const itemRows = db
    .prepare(
      `SELECT * FROM ad_order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`
    )
    .all(...orderIds) as Array<Record<string, unknown>>;

  const itemIds = itemRows.map((r) => Number(r.id));
  const statMap = new Map<number, { impressions: number; clicks: number }>();
  if (itemIds.length > 0) {
    const itemPh = itemIds.map(() => '?').join(',');
    const statRows = db
      .prepare(
        `SELECT order_item_id,
                SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as imps,
                SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicks
         FROM advertisement_events
         WHERE order_item_id IN (${itemPh})
         GROUP BY order_item_id`
      )
      .all(...itemIds) as Array<{ order_item_id: number; imps: number; clicks: number }>;
    for (const s of statRows) {
      statMap.set(Number(s.order_item_id), {
        impressions: Number(s.imps || 0),
        clicks: Number(s.clicks || 0),
      });
    }
  }

  for (const r of itemRows) {
    const iid = Number(r.id);
    const oid = Number(r.order_id);
    const st = statMap.get(iid) || { impressions: 0, clicks: 0 };
    const imps = st.impressions;
    const clicks = st.clicks;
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
      impressions: imps,
      clicks,
      ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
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

function fetchOrderDirectStatsMapSqlite(orderIds: number[]): Map<number, { impressions: number; clicks: number }> {
  const map = new Map<number, { impressions: number; clicks: number }>();
  if (orderIds.length === 0) return map;
  const ph = orderIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT order_id,
              SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as imps,
              SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicks
       FROM advertisement_events
       WHERE order_id IN (${ph})
       GROUP BY order_id`
    )
    .all(...orderIds) as Array<{ order_id: number; imps: number; clicks: number }>;
  for (const r of rows) {
    map.set(Number(r.order_id), {
      impressions: Number(r.imps || 0),
      clicks: Number(r.clicks || 0),
    });
  }
  return map;
}

function formatUserAdOrderSqlite(
  row: Record<string, unknown>,
  items: AdOrderItemRecord[] = [],
  orderStats?: { impressions: number; clicks: number }
): UserAdOrderRecord {
  const oid = Number(row.id);
  const itemImps = items.reduce((acc, it) => acc + it.impressions, 0);
  const itemClicks = items.reduce((acc, it) => acc + it.clicks, 0);
  const imps = Math.max(itemImps, orderStats?.impressions ?? 0);
  const clicks = Math.max(itemClicks, orderStats?.clicks ?? 0);
  const startsAt = row.starts_at ? String(row.starts_at) : null;
  const endsAt = row.ends_at ? String(row.ends_at) : null;
  return {
    id: oid,
    order_code: String(row.order_code || ''),
    user_id: Number(row.user_id),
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
    reservation_expires_at: row.reservation_expires_at ? String(row.reservation_expires_at) : null,
    starts_at: startsAt,
    ends_at: endsAt,
    admin_note: row.admin_note ? String(row.admin_note) : null,
    rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
    impressions: imps,
    clicks,
    ctr: imps > 0 ? Number(((clicks / imps) * 100).toFixed(2)) : 0,
    active_days: computeActiveDurationDays(startsAt, endsAt),
    items,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function formatAdminAdOrderSqlite(
  row: Record<string, unknown>,
  items: AdOrderItemRecord[] = [],
  orderStats?: { impressions: number; clicks: number }
): AdminAdOrderRecord {
  return {
    ...formatUserAdOrderSqlite(row, items, orderStats),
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
  const slotKey = String(row.slot_key) as AdPlacementSlotKey;
  return {
    id: Number(row.id),
    slot_key: slotKey,
    area_key: row.area_key ? (String(row.area_key) as AdAreaKey) : slotKeyToAreaKey(slotKey),
    name: String(row.name),
    device_type: row.device_type === 'mobile' ? 'mobile' : 'desktop',
    is_active: Boolean(row.is_active),
    area_is_active: row.area_is_active !== undefined ? Boolean(row.area_is_active) : true,
    is_for_sale: row.is_for_sale !== undefined ? Boolean(row.is_for_sale) : true,
    daily_price_tl: row.daily_price_tl != null ? Number(row.daily_price_tl) : undefined,
    weekly_price_tl: row.weekly_price_tl != null ? Number(row.weekly_price_tl) : undefined,
    monthly_price_tl: row.monthly_price_tl != null ? Number(row.monthly_price_tl) : undefined,
    max_concurrent_ads: row.max_concurrent_ads != null ? Number(row.max_concurrent_ads) : undefined,
    campaign_id: row.campaign_id != null ? Number(row.campaign_id) : null,
    order_id: effectiveOrderId,
    order_item_id: row.order_item_id != null ? Number(row.order_item_id) : null,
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

function buildAdSpacesSqlite(): AdSpaceRecord[] {
  expireEndedSqliteAds();
  const nowIso = new Date().toISOString();

  const canonicalSlots = AD_AREA_ORDER.map((k) => AD_AREA_DEFINITIONS[k].canonicalSlot);
  const ph = canonicalSlots.map(() => '?').join(',');
  const placementRows = db
    .prepare(`SELECT * FROM ad_placements WHERE slot_key IN (${ph})`)
    .all(...canonicalSlots) as Array<Record<string, unknown>>;
  const bySlot = new Map<string, Record<string, unknown>>();
  for (const r of placementRows) {
    bySlot.set(String(r.slot_key), r);
  }

  // Also grab all active direct placements (including home_slider_1..5)
  const allPlacements = db.prepare('SELECT * FROM ad_placements').all() as Array<Record<string, unknown>>;

  // Order items active or reserving
  const itemRows = db
    .prepare(
      `SELECT i.*, o.order_code, o.server_name, o.order_status, o.payment_status, o.reservation_expires_at
       FROM ad_order_items i
       JOIN ad_orders o ON o.id = i.order_id
       WHERE i.item_status IN ('pending_payment', 'awaiting_approval', 'active', 'paused')
       ORDER BY i.id ASC`
    )
    .all() as Array<Record<string, unknown>>;

  // Event stats grouped by area_key, order_item_id, and placement_slot
  const areaStatRows = db
    .prepare(
      `SELECT area_key, placement_slot, order_item_id,
              SUM(CASE WHEN event_type = 'impression' THEN 1 ELSE 0 END) as imps,
              SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) as clicks
       FROM advertisement_events
       GROUP BY area_key, placement_slot, order_item_id`
    )
    .all() as Array<{
    area_key: string | null;
    placement_slot: string | null;
    order_item_id: number | null;
    imps: number;
    clicks: number;
  }>;

  const statsByArea = new Map<AdAreaKey, { impressions: number; clicks: number }>();
  const statsByItemId = new Map<number, { impressions: number; clicks: number }>();
  const statsBySlot = new Map<string, { impressions: number; clicks: number }>();

  for (const s of areaStatRows) {
    const imps = Number(s.imps || 0);
    const clicks = Number(s.clicks || 0);
    const areaKey: AdAreaKey =
      s.area_key && s.area_key in AD_AREA_DEFINITIONS
        ? (s.area_key as AdAreaKey)
        : slotKeyToAreaKey(String(s.placement_slot || ''));

    const curArea = statsByArea.get(areaKey) || { impressions: 0, clicks: 0 };
    curArea.impressions += imps;
    curArea.clicks += clicks;
    statsByArea.set(areaKey, curArea);

    if (s.order_item_id != null) {
      const iid = Number(s.order_item_id);
      const curIt = statsByItemId.get(iid) || { impressions: 0, clicks: 0 };
      curIt.impressions += imps;
      curIt.clicks += clicks;
      statsByItemId.set(iid, curIt);
    } else if (s.placement_slot) {
      const sk = String(s.placement_slot);
      const curSl = statsBySlot.get(sk) || { impressions: 0, clicks: 0 };
      curSl.impressions += imps;
      curSl.clicks += clicks;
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
      if (String(i.item_status) !== 'active' || String(i.approval_status) !== 'approved') return false;
      if (String(i.order_status) !== 'active' || String(i.payment_status) !== 'paid') return false;
      const endsMs = i.ends_at ? parseTimestampUtcMs(String(i.ends_at)) : null;
      return endsMs === null || endsMs > Date.now();
    });

    const reservedItems = areaItems.filter((i) => {
      if (i.item_status !== 'pending_payment' && i.item_status !== 'awaiting_approval') return false;
      const expMs = i.reservation_expires_at
        ? parseTimestampUtcMs(String(i.reservation_expires_at))
        : null;
      return expMs === null || expMs > Date.now();
    });

    const activeDirectSlots = allPlacements.filter((p) => {
      if (!def.pairedSlots.includes(String(p.slot_key) as AdPlacementSlotKey)) return false;
      if (!Boolean(p.is_active) || String(p.status) !== 'active') return false;
      if (p.order_id != null) return false; // order items already counted above
      if (!String(p.image_url || '').trim()) return false;
      const endsMs = p.ends_at ? parseTimestampUtcMs(String(p.ends_at)) : null;
      return endsMs === null || endsMs > Date.now();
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
        const st = statsByItemId.get(iid) || { impressions: 0, clicks: 0 };
        const startsMs = i.starts_at ? parseTimestampUtcMs(String(i.starts_at)) : null;
        const statusLabel =
          startsMs !== null && startsMs > Date.now() ? 'Planlandı (Başlangıç Bekliyor)' : 'Yayında';
        return {
          source: 'order_item' as const,
          id: iid,
          order_id: Number(i.order_id),
          order_code: String(i.order_code || ''),
          server_name: String(i.server_name || ''),
          title: String(i.ad_title || ''),
          image_url: String(i.image_url || ''),
          target_url: String(i.target_url || ''),
          starts_at: i.starts_at ? String(i.starts_at) : null,
          ends_at: i.ends_at ? String(i.ends_at) : null,
          status: statusLabel,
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
      direct_placement: row.id ? formatPlacementRowSqlite(row) : null,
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
    listing_status: (row.listing_status === 'expired' ? 'expired' : 'active') as ServerListingStatus,
    published_at: row.published_at ? String(row.published_at) : null,
    listing_starts_at: row.listing_starts_at ? String(row.listing_starts_at) : null,
    listing_ends_at: row.listing_ends_at ? String(row.listing_ends_at) : null,
    expired_at: row.expired_at ? String(row.expired_at) : null,
    created_at: String(row.created_at),
  };
}

function formatAdminServerRow(row: Record<string, unknown>) {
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
    ...(row.owner_username !== undefined
      ? { owner_username: row.owner_username ? String(row.owner_username) : null }
      : {}),
    ...(row.owner_email !== undefined
      ? { owner_email: row.owner_email ? String(row.owner_email) : null }
      : {}),
    ...(row.owner_full_name !== undefined
      ? { owner_full_name: row.owner_full_name ? String(row.owner_full_name) : null }
      : {}),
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

export function advanceDueSqliteServerAutoMetrics(options?: {
  nowMs?: number;
  enabled?: boolean;
  serverId?: number;
}): { processedServers: number; appliedStages: number } {
  const enabled = options?.enabled ?? isAutoMetricsEnabled();
  if (!enabled) {
    return { processedServers: 0, appliedStages: 0 };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const candidates = (
    options?.serverId
      ? db
          .prepare(
            `SELECT id, created_at, auto_boost_stage, auto_votes, auto_views
             FROM servers
             WHERE id = ?
               AND auto_boost_stage >= 0
               AND auto_boost_stage < ?
               AND COALESCE(listing_status, 'active') = 'active'
               AND (listing_ends_at IS NULL OR datetime(listing_ends_at) > datetime(?))`
          )
          .all(Number(options.serverId), MAX_AUTO_METRICS_STAGE, nowIso)
      : db
          .prepare(
            `SELECT id, created_at, auto_boost_stage, auto_votes, auto_views
             FROM servers
             WHERE auto_boost_stage >= 0
               AND auto_boost_stage < ?
               AND COALESCE(listing_status, 'active') = 'active'
               AND (listing_ends_at IS NULL OR datetime(listing_ends_at) > datetime(?))
             ORDER BY id ASC`
          )
          .all(MAX_AUTO_METRICS_STAGE, nowIso)
  ) as Array<{
    id: number;
    created_at: string;
    auto_boost_stage: number;
    auto_votes: number;
    auto_views: number;
  }>;

  if (candidates.length === 0) {
    return { processedServers: 0, appliedStages: 0 };
  }

  const existingAutoRows = db
    .prepare(
      'SELECT auto_votes, auto_views FROM servers WHERE auto_boost_stage >= 1 ORDER BY id DESC LIMIT 200'
    )
    .all() as Array<{ auto_votes: number; auto_views: number }>;

  const avoidVotes = new Set<number>();
  const avoidViews = new Set<number>();
  for (const r of existingAutoRows) {
    if (Number(r.auto_votes) > 0) avoidVotes.add(Number(r.auto_votes));
    if (Number(r.auto_views) > 0) avoidViews.add(Number(r.auto_views));
  }

  const updateStageStmt = db.prepare(`
    UPDATE servers
    SET auto_boost_stage = ?,
        auto_votes = ?,
        auto_views = ?,
        votes = votes + ?,
        detail_views = detail_views + ?
    WHERE id = ?
      AND auto_boost_stage = ?
      AND COALESCE(listing_status, 'active') = 'active'
  `);

  const readCurrentStmt = db.prepare(
    'SELECT auto_boost_stage, auto_votes, auto_views FROM servers WHERE id = ?'
  );

  let processedServers = 0;
  let appliedStages = 0;

  for (const cand of candidates) {
    const serverId = Number(cand.id);
    const dueStage = getDueStageNumber(cand.created_at, nowMs);
    let curStage = Number(cand.auto_boost_stage ?? 0);
    let prevAutoVotes = Math.max(0, Number(cand.auto_votes ?? 0));
    let prevAutoViews = Math.max(0, Number(cand.auto_views ?? 0));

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

      const res = updateStageStmt.run(
        step.stage,
        step.nextAutoVotes,
        step.nextAutoViews,
        step.voteDelta,
        step.viewDelta,
        serverId,
        curStage
      );

      if (Number(res.changes || 0) === 1) {
        curStage = step.stage;
        prevAutoVotes = step.nextAutoVotes;
        prevAutoViews = step.nextAutoViews;
        appliedStages += 1;
        touched = true;
      } else {
        const latest = readCurrentStmt.get(serverId) as
          | { auto_boost_stage: number; auto_votes: number; auto_views: number }
          | undefined;
        if (!latest || Number(latest.auto_boost_stage) < 0) {
          break;
        }
        curStage = Number(latest.auto_boost_stage);
        prevAutoVotes = Math.max(0, Number(latest.auto_votes || 0));
        prevAutoViews = Math.max(0, Number(latest.auto_views || 0));
      }
    }

    if (touched) processedServers += 1;
  }

  return { processedServers, appliedStages };
}

export function createSqliteStore(options?: { autoMetricsEnabled?: boolean }): DataStore {
  const resolveAutoEnabled = () => options?.autoMetricsEnabled ?? isAutoMetricsEnabled();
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
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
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
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'premium' ORDER BY votes DESC, created_at DESC, id ASC LIMIT 24"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const featured = db
        .prepare(
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'featured' ORDER BY votes DESC, created_at DESC, id ASC LIMIT 24"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const normalAll = db
        .prepare(
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'none' ORDER BY votes DESC, created_at DESC, id ASC"
        )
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
        .prepare(
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'none' ORDER BY created_at DESC, id DESC LIMIT 6"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const upcoming = db
        .prepare(
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'none' AND status = 'upcoming' ORDER BY opening_date ASC, id ASC LIMIT 6"
        )
        .all()
        .map((r) => attachStandard(formatServerRow(r as Record<string, unknown>)));

      const popular = db
        .prepare(
          "SELECT * FROM servers WHERE COALESCE(listing_status, 'active') = 'active' AND package_tier = 'none' ORDER BY (detail_views + votes * 3) DESC, votes DESC, created_at DESC, id ASC LIMIT 6"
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
           FROM servers
           WHERE COALESCE(listing_status, 'active') = 'active'`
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
      expireEndedSqliteAds();
      return db
        .prepare(
          `SELECT c.*, COUNT(s.id) as server_count
           FROM categories c
           LEFT JOIN servers s
             ON s.server_type = c.name
            AND COALESCE(s.listing_status, 'active') = 'active'
           GROUP BY c.id
           ORDER BY c.sort_order ASC, c.id ASC`
        )
        .all() as Array<Record<string, unknown>>;
    },

    async listServers({ q, type, status, dateFilter, sort, page, limit }) {
      expireEndedSqliteAds();
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
      const where: string[] = ["COALESCE(listing_status, 'active') = 'active'"];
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

    async listWheelServers() {
      expireEndedSqliteAds();
      const nowIso = new Date().toISOString();
      const rows = db
        .prepare(
          `SELECT id, name, slug, short_description, server_type, level_range, status, cover_image, logo_variant, opening_date
           FROM servers
           WHERE COALESCE(listing_status, 'active') = 'active'
             AND (listing_ends_at IS NULL OR datetime(listing_ends_at) > datetime(?))
           ORDER BY id ASC`
        )
        .all(nowIso) as Array<Record<string, unknown>>;

      return rows.map((row) => ({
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
      expireEndedSqliteAds();
      const nowIso = new Date().toISOString();
      const rows = db
        .prepare(
          `SELECT slug, published_at, listing_starts_at, created_at
           FROM servers
           WHERE COALESCE(listing_status, 'active') = 'active'
             AND (listing_ends_at IS NULL OR datetime(listing_ends_at) > datetime(?))
             AND COALESCE(TRIM(slug), '') != ''
           ORDER BY id ASC`
        )
        .all(nowIso) as Array<Record<string, unknown>>;

      return rows.map((row) => ({
        slug: String(row.slug).trim(),
        published_at: row.published_at ? String(row.published_at) : null,
        listing_starts_at: row.listing_starts_at ? String(row.listing_starts_at) : null,
        created_at: String(row.created_at || ''),
      }));
    },

    async getServerBySlug(slug) {
      expireEndedSqliteAds();
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
      const row = db
        .prepare(
          "SELECT * FROM servers WHERE slug = ? AND COALESCE(listing_status, 'active') = 'active'"
        )
        .get(slug) as Record<string, unknown> | undefined;
      if (!row) return null;

      const server = formatServerRow(row);
      const related = db
        .prepare(
          `SELECT * FROM servers
           WHERE id != ?
             AND server_type = ?
             AND COALESCE(listing_status, 'active') = 'active'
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
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled(), serverId: idNum });
      const row = db
        .prepare(
          "SELECT * FROM servers WHERE id = ? AND COALESCE(listing_status, 'active') = 'active'"
        )
        .get(idNum) as Record<string, unknown> | undefined;
      return row ? formatServerRow(row) : null;
    },

    async voteServer(serverId) {
      expireEndedSqliteAds();
      const idNum = Number(serverId);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const existing = db
        .prepare(
          "SELECT id FROM servers WHERE id = ? AND COALESCE(listing_status, 'active') = 'active'"
        )
        .get(idNum);
      if (!existing) return null;
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled(), serverId: idNum });
      const res = db
        .prepare(
          "UPDATE servers SET votes = votes + 1 WHERE id = ? AND COALESCE(listing_status, 'active') = 'active'"
        )
        .run(idNum);
      if (Number(res.changes || 0) === 0) return null;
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
        expireEndedSqliteAds();
        advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled(), serverId: srvId });
        const existing = db
          .prepare(
            "SELECT id, detail_views FROM servers WHERE id = ? AND COALESCE(listing_status, 'active') = 'active'"
          )
          .get(srvId) as { id: number; detail_views: number } | undefined;
        if (!existing) return { found: false, recorded: false };

        const recentView = db
          .prepare(
            `SELECT id FROM page_views
             WHERE server_id = ?
               AND visitor_hash = ?
               AND datetime(created_at) > datetime('now', '-60 minutes')
             LIMIT 1`
          )
          .get(srvId, visitor_hash) as { id: number } | undefined;

        if (recentView) {
          return {
            found: true,
            recorded: false,
            deduped: true,
            detail_views: Number(existing.detail_views || 0),
          };
        }

        const incRes = db
          .prepare(
            "UPDATE servers SET detail_views = detail_views + 1 WHERE id = ? AND COALESCE(listing_status, 'active') = 'active'"
          )
          .run(srvId);
        if (Number(incRes.changes || 0) === 0) {
          return { found: false, recorded: false };
        }
        db.prepare(
          'INSERT INTO page_views (path, page_type, server_id, visitor_hash) VALUES (?, ?, ?, ?)'
        ).run(path, page_type, srvId, visitor_hash);
        const updated = db
          .prepare('SELECT detail_views FROM servers WHERE id = ?')
          .get(srvId) as { detail_views: number } | undefined;
        return {
          found: true,
          recorded: true,
          detail_views: Number(updated?.detail_views ?? Number(existing.detail_views || 0) + 1),
        };
      }
      db.prepare(
        'INSERT INTO page_views (path, page_type, server_id, visitor_hash) VALUES (?, ?, ?, ?)'
      ).run(path, page_type, srvId, visitor_hash);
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
      const safeDevice = device_type === 'mobile' ? 'mobile' : 'desktop';
      const itemIdNum = toPositiveIntOrNull(order_item_id);
      const orderIdNum = toPositiveIntOrNull(order_id);
      const campIdNum = toPositiveIntOrNull(campaign_id);

      let resolvedOrderId = orderIdNum;
      let resolvedAreaKey: string | null = area_key ? String(area_key) : null;
      let resolvedSlot = placement_slot ?? null;

      if (itemIdNum) {
        const item = db
          .prepare('SELECT id, order_id, area_key, slot_key FROM ad_order_items WHERE id = ?')
          .get(itemIdNum) as
          | { id: number; order_id: number; area_key: string; slot_key: string }
          | undefined;
        if (!item) return false;
        resolvedOrderId = Number(item.order_id);
        if (!resolvedAreaKey) resolvedAreaKey = String(item.area_key);
        if (!resolvedSlot) resolvedSlot = String(item.slot_key);
        if (event_type === 'impression') {
          db.prepare(
            "UPDATE ad_order_items SET impressions_served = impressions_served + 1, last_served_at = datetime('now') WHERE id = ?"
          ).run(itemIdNum);
        }
      } else if (resolvedOrderId) {
        const ord = db.prepare('SELECT id FROM ad_orders WHERE id = ?').get(resolvedOrderId);
        if (!ord) return false;
        if (!resolvedAreaKey && resolvedSlot) {
          resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
        }
      } else if (campIdNum) {
        const exists = db.prepare('SELECT id FROM advertising_campaigns WHERE id = ?').get(campIdNum);
        if (!exists) return false;
        if (!resolvedAreaKey && resolvedSlot) {
          resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
        }
      } else if (resolvedSlot || resolvedAreaKey) {
        if (!resolvedAreaKey && resolvedSlot) {
          resolvedAreaKey = slotKeyToAreaKey(resolvedSlot);
        }
      } else {
        return false;
      }

      db.prepare(
        `INSERT INTO advertisement_events (
           campaign_id, order_id, order_item_id, area_key, event_type, visitor_hash, device_type, placement_slot
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        campIdNum,
        resolvedOrderId,
        itemIdNum,
        resolvedAreaKey,
        event_type,
        visitor_hash,
        safeDevice,
        resolvedSlot
      );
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
      const expired = expireEndedSqliteAds();
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
      return expired;
    },

    async listPublicPlacements(deviceType = 'all') {
      expireEndedSqliteAds();
      const nowIso = new Date().toISOString();

      // Determine which areas are active
      const canonicalRows = db
        .prepare(
          `SELECT slot_key, area_key, area_is_active
           FROM ad_placements
           WHERE slot_key IN ('desktop_top','desktop_left','desktop_right','desktop_popup','center_area','in_list','above_footer')`
        )
        .all() as Array<{ slot_key: string; area_key: string | null; area_is_active: number }>;
      const activeAreaSet = new Set<AdAreaKey>();
      for (const r of canonicalRows) {
        const ak = r.area_key ? (String(r.area_key) as AdAreaKey) : slotKeyToAreaKey(String(r.slot_key));
        if (Boolean(r.area_is_active)) activeAreaSet.add(ak);
      }

      // 1. Direct admin placements (excluding order-mirrored rows so ad_order_items drives fair rotation)
      const where: string[] = [
        'p.is_active = 1',
        "p.status = 'active'",
        'p.area_is_active = 1',
        'p.order_id IS NULL',
        '(p.starts_at IS NULL OR datetime(p.starts_at) <= datetime(?))',
        '(p.ends_at IS NULL OR datetime(p.ends_at) > datetime(?))',
      ];
      const params: Array<string> = [nowIso, nowIso];
      if (deviceType === 'desktop') {
        where.push("p.device_type = 'desktop'");
      } else if (deviceType === 'mobile') {
        where.push(
          "(p.device_type = 'mobile' OR p.slot_key IN ('center_area','in_list','above_footer','home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5'))"
        );
      }
      const directRows = db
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
          ORDER BY p.display_order ASC, p.id ASC
        `)
        .all(...params) as Array<Record<string, unknown>>;

      const directPlacements = directRows
        .filter((r) => {
          const ak = r.area_key ? (String(r.area_key) as AdAreaKey) : slotKeyToAreaKey(String(r.slot_key));
          if (!activeAreaSet.has(ak)) return false;
          if (r.campaign_id != null) {
            if (r.campaign_status !== 'active') return false;
            if (r.campaign_image_approval_status && r.campaign_image_approval_status !== 'approved') {
              return false;
            }
          }
          const hasImage = Boolean(String(r.image_url || r.campaign_image || '').trim());
          const hasTitle = Boolean(String(r.title || r.campaign_title || r.campaign_server_name || '').trim());
          return hasImage || hasTitle;
        })
        .map((r) => formatPlacementRowSqlite(r));

      // 2. Approved, paid, within-schedule ad_order_items sorted by fair rotation (impressions_served ASC, last_served_at ASC)
      const activeItemRows = db
        .prepare(`
          SELECT i.*, o.server_name, o.order_code, o.ad_title as order_ad_title, o.ad_description as order_ad_description, o.image_url as order_image_url, o.target_url as order_target_url
          FROM ad_order_items i
          JOIN ad_orders o ON o.id = i.order_id
          WHERE i.approval_status = 'approved'
            AND i.item_status = 'active'
            AND o.order_status = 'active'
            AND o.payment_status = 'paid'
            AND (i.starts_at IS NULL OR datetime(i.starts_at) <= datetime(?))
            AND (i.ends_at IS NULL OR datetime(i.ends_at) > datetime(?))
          ORDER BY i.impressions_served ASC, COALESCE(i.last_served_at, '') ASC, i.id ASC
        `)
        .all(nowIso, nowIso) as Array<Record<string, unknown>>;

      const orderItemPlacements: AdPlacementRecord[] = [];
      for (const item of activeItemRows) {
        const ak = String(item.area_key) as AdAreaKey;
        if (!activeAreaSet.has(ak)) continue;
        const effectiveImg = String(item.image_url || item.order_image_url || '').trim();
        const effectiveTitle = String(item.ad_title || item.order_ad_title || item.server_name || '').trim();
        if (!effectiveImg && !effectiveTitle) continue;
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
          subtitle: String(item.ad_description || item.order_ad_description || ''),
          image_url: effectiveImg,
          target_url: String(item.target_url || item.order_target_url || ''),
          starts_at: item.starts_at ? String(item.starts_at) : null,
          ends_at: item.ends_at ? String(item.ends_at) : null,
          popup_cooldown_hours: 12,
          status: 'active',
          updated_at: String(item.updated_at || nowIso),
          order_code: item.order_code ? String(item.order_code) : undefined,
          order_server_name: item.server_name ? String(item.server_name) : undefined,
        });
      }

      // Order items first (rotated fairly), then direct placements
      return [...orderItemPlacements, ...directPlacements];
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
          ORDER BY p.display_order ASC, p.id ASC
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
      const areaIsActive =
        input.area_is_active !== undefined
          ? input.area_is_active
            ? 1
            : 0
          : existing.area_is_active !== undefined
            ? Number(existing.area_is_active)
            : 1;
      const isForSale =
        input.is_for_sale !== undefined
          ? input.is_for_sale
            ? 1
            : 0
          : existing.is_for_sale !== undefined
            ? Number(existing.is_for_sale)
            : 1;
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
        SET is_active = ?, area_is_active = ?, is_for_sale = ?, campaign_id = ?, order_id = ?,
            title = ?, subtitle = ?, image_url = ?, target_url = ?,
            starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, status = ?, device_type = ?, updated_at = ?
        WHERE id = ?
      `).run(
        isActive,
        areaIsActive,
        isForSale,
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
          SET is_active = ?, area_is_active = ?, is_for_sale = ?, campaign_id = ?, order_id = ?,
              title = ?, subtitle = ?, image_url = ?, target_url = ?,
              starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, status = ?, updated_at = ?
          WHERE slot_key = ?
        `).run(
          isActive,
          areaIsActive,
          isForSale,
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
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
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
          WHERE COALESCE(listing_status, 'active') = 'active'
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

      const spaces = buildAdSpacesSqlite();
      const adSpacePerformance = spaces.map((sp) => ({
        area_key: sp.area_key,
        name: sp.name,
        impressions: sp.stats.impressions,
        clicks: sp.stats.clicks,
        ctr: sp.stats.ctr,
        active_ads_count: sp.active_ads_count,
      }));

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
        adSpacePerformance,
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
          const initialStage = resolveAutoEnabled() ? 0 : -1;
          const { startsAt, endsAt } = computeListingWindow();
          const info = db
            .prepare(`
              INSERT INTO servers (
                owner_id, category_id, name, slug, short_description, description, server_type,
                level_range, rates, opening_date, status, is_featured, is_sponsored,
                cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
                auto_boost_stage, auto_votes, auto_views,
                listing_status, published_at, listing_starts_at, listing_ends_at, expired_at, is_demo
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?, ?, NULL, 0)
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
              String(sub.social_links),
              initialStage,
              startsAt,
              startsAt,
              endsAt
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
      advanceDueSqliteServerAutoMetrics({ enabled: resolveAutoEnabled() });
      return db
        .prepare(
          `SELECT s.*, u.username as owner_username, u.email as owner_email, u.full_name as owner_full_name
           FROM servers s
           LEFT JOIN users u ON u.id = s.owner_id
           WHERE COALESCE(s.listing_status, 'active') = 'active'
           ORDER BY s.is_demo ASC, s.created_at DESC`
        )
        .all()
        .map((r) => formatAdminServerRow(r as Record<string, unknown>));
    },

    async listAdminExpiredServers(filters: ExpiredServerListFilters) {
      expireEndedSqliteAds();
      const q = String(filters.q || '').trim();
      const sort: ExpiredServerSort = filters.sort || 'expired_desc';
      const limit = Math.min(50, Math.max(1, Number(filters.limit || 12)));
      const page = Math.max(1, Number(filters.page || 1));

      const where: string[] = ["s.listing_status = 'expired'"];
      const params: (string | number)[] = [];
      if (q) {
        where.push(
          '(s.name LIKE ? OR s.server_type LIKE ? OR s.slug LIKE ? OR COALESCE(u.username, \'\') LIKE ? OR COALESCE(u.email, \'\') LIKE ? OR COALESCE(u.full_name, \'\') LIKE ?)'
        );
        const like = `%${q}%`;
        params.push(like, like, like, like, like, like);
      }

      let orderBy = 'COALESCE(s.expired_at, s.listing_ends_at, s.created_at) DESC, s.id DESC';
      if (sort === 'expired_asc') {
        orderBy = 'COALESCE(s.expired_at, s.listing_ends_at, s.created_at) ASC, s.id ASC';
      } else if (sort === 'published_desc') {
        orderBy = 'COALESCE(s.published_at, s.listing_starts_at, s.created_at) DESC, s.id DESC';
      } else if (sort === 'votes_desc') {
        orderBy = 's.votes DESC, s.id DESC';
      } else if (sort === 'views_desc') {
        orderBy = 's.detail_views DESC, s.id DESC';
      } else if (sort === 'name_asc') {
        orderBy = 'LOWER(s.name) ASC, s.id ASC';
      }

      const whereClause = where.join(' AND ');
      const totalRow = db
        .prepare(
          `SELECT COUNT(*) as total
           FROM servers s
           LEFT JOIN users u ON u.id = s.owner_id
           WHERE ${whereClause}`
        )
        .get(...params) as { total: number };
      const total = Number(totalRow.total || 0);
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage = Math.min(page, totalPages);
      const offset = (safePage - 1) * limit;

      const rows = db
        .prepare(
          `SELECT s.*, u.username as owner_username, u.email as owner_email, u.full_name as owner_full_name
           FROM servers s
           LEFT JOIN users u ON u.id = s.owner_id
           WHERE ${whereClause}
           ORDER BY ${orderBy}
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset)
        .map((r) => formatAdminServerRow(r as Record<string, unknown>));

      return {
        servers: rows,
        pagination: { page: safePage, limit, total, totalPages },
      };
    },

    async republishExpiredServer(id) {
      const idNum = Number(id);
      if (!Number.isInteger(idNum) || idNum <= 0) return null;
      const existing = db.prepare('SELECT id, published_at, listing_starts_at FROM servers WHERE id = ?').get(idNum) as
        | { id: number; published_at: string | null; listing_starts_at: string | null }
        | undefined;
      if (!existing) return null;

      const { startsAt, endsAt } = computeListingWindow();
      const firstPublishedAt = existing.published_at || existing.listing_starts_at || startsAt;
      db.prepare(
        `UPDATE servers
         SET listing_status = 'active',
             published_at = COALESCE(published_at, ?),
             listing_starts_at = ?,
             listing_ends_at = ?,
             expired_at = NULL
         WHERE id = ?`
      ).run(firstPublishedAt, startsAt, endsAt, idNum);

      const updated = db
        .prepare(
          `SELECT s.*, u.username as owner_username, u.email as owner_email, u.full_name as owner_full_name
           FROM servers s
           LEFT JOIN users u ON u.id = s.owner_id
           WHERE s.id = ?`
        )
        .get(idNum) as Record<string, unknown>;
      return formatAdminServerRow(updated);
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
      const info = db
        .prepare(`
          INSERT INTO servers (
            owner_id, category_id, name, slug, short_description, description, server_type,
            level_range, rates, opening_date, status, is_featured, is_sponsored,
            package_tier, package_starts_at, package_ends_at,
            cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
            auto_boost_stage, auto_votes, auto_views,
            listing_status, published_at, listing_starts_at, listing_ends_at, expired_at, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, 0, 0, 'active', ?, ?, ?, NULL, 0)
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
          input.discord_url,
          initialStage,
          nowIso,
          nowIso,
          listingEndsAt
        );

      const created = db
        .prepare('SELECT * FROM servers WHERE id = ?')
        .get(Number(info.lastInsertRowid)) as Record<string, unknown>;
      return formatAdminServerRow(created);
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
      return formatAdminServerRow(updated);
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

    async listPublicAdSpaces() {
      return buildAdSpacesSqlite();
    },

    async listAdminAdSpaces() {
      return buildAdSpacesSqlite();
    },

    async updateAdminAdSpace(areaOrSlot, input: AdminAdSpaceUpdateInput) {
      const keyStr = String(areaOrSlot || '').trim();
      const areaKey: AdAreaKey | null =
        keyStr in AD_AREA_DEFINITIONS
          ? (keyStr as AdAreaKey)
          : (() => {
              const found = db
                .prepare('SELECT area_key, slot_key FROM ad_placements WHERE slot_key = ?')
                .get(keyStr) as { area_key: string | null; slot_key: string } | undefined;
              if (!found) return null;
              return (found.area_key as AdAreaKey) || slotKeyToAreaKey(found.slot_key);
            })();
      if (!areaKey) return null;

      const def = AD_AREA_DEFINITIONS[areaKey];
      const existing = db
        .prepare('SELECT * FROM ad_placements WHERE slot_key = ?')
        .get(def.canonicalSlot) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const nextName = input.name !== undefined ? input.name.trim() || def.defaultName : String(existing.name || def.defaultName);
      const nextDesc = input.description !== undefined ? input.description.trim() : String(existing.description || '');
      const nextDims = input.dimensions_text !== undefined ? input.dimensions_text.trim() : String(existing.dimensions_text || '');
      const nextRatios = input.supported_ratios !== undefined ? input.supported_ratios.trim() : String(existing.supported_ratios || '');
      const nextDaily = input.daily_price_tl !== undefined ? Math.max(0, Number(input.daily_price_tl)) : Number(existing.daily_price_tl || 250);
      const nextWeekly = input.weekly_price_tl !== undefined ? Math.max(0, Number(input.weekly_price_tl)) : Number(existing.weekly_price_tl || 1200);
      const nextMonthly = input.monthly_price_tl !== undefined ? Math.max(0, Number(input.monthly_price_tl)) : Number(existing.monthly_price_tl || 4000);
      const nextAreaIsActive = input.area_is_active !== undefined ? (input.area_is_active ? 1 : 0) : Number(existing.area_is_active ?? 1);
      const nextIsForSale = input.is_for_sale !== undefined ? (input.is_for_sale ? 1 : 0) : Number(existing.is_for_sale ?? 1);
      const nextMaxConcurrent = input.max_concurrent_ads !== undefined ? Math.max(1, Math.min(20, Math.round(Number(input.max_concurrent_ads)))) : Math.max(1, Number(existing.max_concurrent_ads || 3));

      const nextBannerIsActive =
        input.is_active !== undefined
          ? input.is_active
            ? 1
            : 0
          : input.status === 'active'
            ? 1
            : input.status === 'inactive' || input.status === 'expired'
              ? 0
              : Number(existing.is_active);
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

      if (nextBannerIsActive && !nextStartsAt) {
        nextStartsAt = nowIso;
      }
      if (nextBannerIsActive && !nextEndsAt) {
        nextEndsAt = new Date(nowMs + 7 * 86400000).toISOString();
      }
      const nextCooldown =
        input.popup_cooldown_hours !== undefined
          ? Math.max(1, Number(input.popup_cooldown_hours))
          : Number(existing.popup_cooldown_hours || 12);

      db.prepare(`
        UPDATE ad_placements
        SET name = ?, description = ?, dimensions_text = ?, supported_ratios = ?,
            daily_price_tl = ?, weekly_price_tl = ?, monthly_price_tl = ?,
            area_is_active = ?, is_for_sale = ?, max_concurrent_ads = ?,
            is_active = ?, status = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
            starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, updated_at = ?
        WHERE slot_key = ?
      `).run(
        nextName,
        nextDesc,
        nextDims,
        nextRatios,
        nextDaily,
        nextWeekly,
        nextMonthly,
        nextAreaIsActive,
        nextIsForSale,
        nextMaxConcurrent,
        nextBannerIsActive,
        nextStatus,
        nextTitle,
        nextSubtitle,
        nextImageUrl,
        nextTargetUrl,
        nextStartsAt,
        nextEndsAt,
        nextCooldown,
        nowIso,
        def.canonicalSlot
      );

      // Sync area_is_active / is_for_sale across paired slots so legacy slider/mobile rows follow the area toggle
      const pairedPh = def.pairedSlots.map(() => '?').join(',');
      db.prepare(`
        UPDATE ad_placements
        SET area_is_active = ?, is_for_sale = ?, updated_at = ?
        WHERE slot_key IN (${pairedPh})
      `).run(nextAreaIsActive, nextIsForSale, nowIso, ...def.pairedSlots);

      if (areaKey === 'top_banner' || areaKey === 'entry_popup') {
        const mobilePaired = areaKey === 'top_banner' ? 'mobile_top' : 'mobile_popup';
        db.prepare(`
          UPDATE ad_placements
          SET is_active = ?, status = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
              starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, updated_at = ?
          WHERE slot_key = ?
        `).run(
          nextBannerIsActive,
          nextStatus,
          nextTitle,
          nextSubtitle,
          nextImageUrl,
          nextTargetUrl,
          nextStartsAt,
          nextEndsAt,
          nextCooldown,
          nowIso,
          mobilePaired
        );
      }

      if (nextBannerIsActive && nextImageUrl.startsWith('/api/ads/media/')) {
        const mediaKey = nextImageUrl.slice('/api/ads/media/'.length).split('?')[0];
        if (isSafeStorageKey(mediaKey)) {
          db.prepare("UPDATE ad_media_assets SET approval_status = 'approved' WHERE storage_key = ?").run(
            mediaKey
          );
        }
      }

      const spaces = buildAdSpacesSqlite();
      return spaces.find((s) => s.area_key === areaKey) || null;
    },

    async listPublicAdProducts() {
      const products = buildAdProductsSqlite();
      return products.filter((p) => p.is_active).map((p) => toPublicAdProduct(p));
    },

    async listAdminAdProducts() {
      return buildAdProductsSqlite();
    },

    async updateAdminAdProduct(keyOrId, input: AdminAdProductUpdateInput) {
      const idNum = toPositiveIntOrNull(keyOrId);
      const existing = (
        idNum
          ? db.prepare('SELECT * FROM ad_products WHERE id = ?').get(idNum)
          : db.prepare('SELECT * FROM ad_products WHERE product_key = ?').get(String(keyOrId))
      ) as Record<string, unknown> | undefined;
      if (!existing) return null;

      const productKey = String(existing.product_key) as SellableAdProductKey;
      const prodDef = SELLABLE_PRODUCT_DEFINITIONS[productKey];
      if (!prodDef) return null;

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const name = input.name !== undefined ? input.name.trim() || prodDef.defaultName : String(existing.name);
      const description =
        input.description !== undefined ? input.description.trim() : String(existing.description || '');
      const priceTl =
        input.price_tl !== undefined
          ? Math.max(0, Number(input.price_tl))
          : Number(existing.price_tl ?? prodDef.defaultPriceTl);
      const isActive =
        input.is_active !== undefined ? (input.is_active ? 1 : 0) : Number(existing.is_active ?? 1);
      const isForSale =
        input.is_for_sale !== undefined
          ? input.is_for_sale
            ? 1
            : 0
          : existing.is_for_sale !== undefined
            ? Number(existing.is_for_sale)
            : 1;
      const maxConcurrent =
        input.max_concurrent_ads !== undefined
          ? Math.max(1, Math.min(20, Math.round(Number(input.max_concurrent_ads))))
          : Math.max(1, Number(existing.max_concurrent_ads ?? 3));

      db.prepare(`
        UPDATE ad_products
        SET name = ?, description = ?, price_tl = ?, duration_days = ?, is_active = ?, is_for_sale = ?, max_concurrent_ads = ?, updated_at = ?
        WHERE id = ?
      `).run(
        name,
        description,
        priceTl,
        FIXED_AD_DURATION_DAYS,
        isActive,
        isForSale,
        maxConcurrent,
        nowIso,
        Number(existing.id)
      );

      // Sync area_is_active, is_for_sale, max_concurrent_ads and weekly_price_tl across all paired areas/slots
      const splitPrice =
        prodDef.areaKeys.length > 1
          ? Math.round((priceTl / prodDef.areaKeys.length) * 100) / 100
          : priceTl;

      for (const ak of prodDef.areaKeys) {
        const areaDef = AD_AREA_DEFINITIONS[ak];
        const allSlots = Array.from(new Set([areaDef.canonicalSlot, ...areaDef.pairedSlots]));
        const ph = allSlots.map(() => '?').join(',');
        db.prepare(`
          UPDATE ad_placements
          SET area_is_active = ?, is_for_sale = ?, max_concurrent_ads = ?, weekly_price_tl = ?, updated_at = ?
          WHERE slot_key IN (${ph})
        `).run(isActive, isForSale, maxConcurrent, splitPrice, nowIso, ...allSlots);
      }

      // Direct banner update (applies across all underlying areas in the product; wide_package updates all 3 together!)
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
          const existingPlacement = db
            .prepare('SELECT * FROM ad_placements WHERE slot_key = ?')
            .get(areaDef.canonicalSlot) as Record<string, unknown> | undefined;
          if (!existingPlacement) continue;

          const ac = input.area_creatives?.[ak];
          const nextBannerIsActive =
            input.banner_is_active !== undefined
              ? input.banner_is_active
                ? 1
                : 0
              : input.status === 'active'
                ? 1
                : input.status === 'inactive' || input.status === 'expired'
                  ? 0
                  : Number(existingPlacement.is_active);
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

          db.prepare(`
            UPDATE ad_placements
            SET is_active = ?, status = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
                starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, updated_at = ?
            WHERE slot_key = ?
          `).run(
            nextBannerIsActive,
            nextStatus,
            nextTitle,
            nextSubtitle,
            nextImageUrl,
            nextTargetUrl,
            nextStartsAt,
            nextEndsAt,
            nextCooldown,
            nowIso,
            areaDef.canonicalSlot
          );

          const mobileMirrors: AdPlacementSlotKey[] =
            ak === 'top_banner'
              ? ['mobile_top']
              : ak === 'right_sidebar'
                ? ['mobile_inline']
                : ak === 'entry_popup'
                  ? ['mobile_popup']
                  : [];
          for (const mobileSlot of mobileMirrors) {
            db.prepare(`
              UPDATE ad_placements
              SET is_active = ?, status = ?, title = ?, subtitle = ?, image_url = ?, target_url = ?,
                  starts_at = ?, ends_at = ?, popup_cooldown_hours = ?, updated_at = ?
              WHERE slot_key = ?
            `).run(
              nextBannerIsActive,
              nextStatus,
              nextTitle,
              nextSubtitle,
              nextImageUrl,
              nextTargetUrl,
              nextStartsAt,
              nextEndsAt,
              nextCooldown,
              nowIso,
              mobileSlot
            );
          }

          if (nextBannerIsActive && nextImageUrl) {
            approveMediaAssetsForValuesSqlite([], [nextImageUrl]);
          }
        }
      }

      const products = buildAdProductsSqlite();
      return products.find((p) => p.product_key === productKey) || null;
    },

    async createUserAdOrder(userId, input) {
      const userIdNum = toPositiveIntOrNull(userId);
      if (!userIdNum) {
        return { ok: false, code: 'NOT_FOUND', error: 'Kullanıcı bulunamadı.' };
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        expireEndedSqliteAds();

        // Build requested sellable products (5-product model, fixed 7-day duration)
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
              db.exec('ROLLBACK;');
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
              db.exec('ROLLBACK;');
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
              db.exec('ROLLBACK;');
              return { ok: false, code: 'INVALID', error: 'Geçersiz reklam alanı seçimi.' };
            }
            if (raw.duration_type && raw.duration_type !== 'weekly') {
              db.exec('ROLLBACK;');
              return {
                ok: false,
                code: 'INVALID',
                error: 'Tüm reklam ürünleri için yayın süresi sabit 7 gündür.',
              };
            }
            if (WIDE_BUNDLE_AREAS.includes(raw.area_key)) {
              db.exec('ROLLBACK;');
              return {
                ok: false,
                code: 'INVALID',
                error:
                  'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
              };
            }
            const resolvedKey = resolveSellableProductKeyFromAny(raw.area_key);
            if (!resolvedKey) {
              db.exec('ROLLBACK;');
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
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'INVALID',
              error:
                'Üst Banner, Sol Sidebar ve Sağ Sidebar alanları ayrı ayrı satın alınamaz; Yan + Üst Reklam Paketi olarak satılmaktadır.',
            };
          }
          const resolvedKey = resolveSellableProductKeyFromAny(String(input.product_key));
          if (!resolvedKey) {
            db.exec('ROLLBACK;');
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
          db.exec('ROLLBACK;');
          return { ok: false, code: 'INVALID', error: 'En az bir reklam ürünü seçmelisiniz.' };
        }

        const seenProducts = new Set<SellableAdProductKey>();
        for (const p of requestedProducts) {
          if (seenProducts.has(p.product_key)) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'INVALID',
              error: `Aynı sipariş içinde ${SELLABLE_PRODUCT_DEFINITIONS[p.product_key].defaultName} birden fazla kez seçilemez.`,
            };
          }
          seenProducts.add(p.product_key);
        }

        const catalog = buildAdProductsSqlite();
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
            db.exec('ROLLBACK;');
            return { ok: false, code: 'NOT_FOUND', error: 'Seçilen reklam ürünü bulunamadı.' };
          }
          if (!prod.is_active || !prod.is_for_sale) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'INACTIVE',
              error: `${prod.name} şu anda pasif veya satışa kapalıdır.`,
            };
          }
          if (!prod.is_available) {
            db.exec('ROLLBACK;');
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
        const orderCode = `SR-AD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const allocatedSlots = resolvedItems.map((r) => r.slot_key);
        const singleProduct =
          selectedCatalogProducts.length === 1 ? selectedCatalogProducts[0] : null;
        const productKey = singleProduct ? singleProduct.product_key : 'multi_space';
        const realProductRow = singleProduct
          ? (db
              .prepare('SELECT id FROM ad_products WHERE product_key = ? LIMIT 1')
              .get(singleProduct.product_key) as { id?: number } | undefined)
          : undefined;
        const productId = realProductRow?.id != null ? Number(realProductRow.id) : null;
        const productNameSnapshot = selectedCatalogProducts.map((p) => p.name).join(' + ');

        const insOrder = db
          .prepare(`
            INSERT INTO ad_orders (
              order_code, user_id, product_id, product_key, product_name_snapshot,
              allocated_slots, server_name, contact_name, contact_info,
              ad_title, ad_description, image_url, image_asset_id, target_url,
              price_tl, duration_days, payment_method, sender_name,
              payment_status, order_status, reservation_expires_at,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending_payment', ?, ?, ?)
          `)
          .run(
            orderCode,
            userIdNum,
            productId,
            productKey,
            productNameSnapshot,
            JSON.stringify(allocatedSlots),
            input.server_name.trim(),
            (input.contact_name || '').trim(),
            input.contact_info.trim(),
            input.ad_title.trim(),
            (input.ad_description || '').trim(),
            input.image_url.trim(),
            input.image_asset_id ?? null,
            input.target_url.trim(),
            Number(totalPriceTl.toFixed(2)),
            FIXED_AD_DURATION_DAYS,
            input.payment_method,
            input.sender_name.trim(),
            reservationExpiresAt,
            nowIso,
            nowIso
          );

        const orderId = Number(insOrder.lastInsertRowid);

        const insItem = db.prepare(`
          INSERT INTO ad_order_items (
            order_id, area_key, slot_key, area_name_snapshot, duration_type, duration_days,
            unit_price_tl, ad_title, ad_description, image_url, image_asset_id, target_url,
            approval_status, item_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending_payment', ?, ?)
        `);

        const insRes = db.prepare(`
          INSERT INTO ad_slot_reservations (order_id, slot_key, status, expires_at, created_at, updated_at)
          VALUES (?, ?, 'reserved', ?, ?, ?)
        `);

        for (const item of resolvedItems) {
          insItem.run(
            orderId,
            item.area_key,
            item.slot_key,
            item.area_name,
            item.duration_type,
            item.duration_days,
            item.unit_price_tl,
            item.ad_title,
            item.ad_description,
            item.image_url,
            item.image_asset_id ?? null,
            item.target_url,
            nowIso,
            nowIso
          );
          insRes.run(orderId, item.slot_key, reservationExpiresAt, nowIso, nowIso);
        }

        const createdRow = db
          .prepare('SELECT * FROM ad_orders WHERE id = ?')
          .get(orderId) as Record<string, unknown>;
        const itemsMap = fetchOrderItemsWithStatsSqlite([orderId]);
        db.exec('COMMIT;');
        return {
          ok: true,
          order: formatUserAdOrderSqlite(createdRow, itemsMap.get(orderId) || []),
        };
      } catch (err) {
        console.error('createUserAdOrder SQLite hatası:', err);
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore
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
      const ids = rows.map((r) => Number(r.id));
      const itemsMap = fetchOrderItemsWithStatsSqlite(ids);
      const statsMap = fetchOrderDirectStatsMapSqlite(ids);
      return rows.map((r) => {
        const oid = Number(r.id);
        return formatUserAdOrderSqlite(r, itemsMap.get(oid) || [], statsMap.get(oid));
      });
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
        UPDATE ad_order_items
        SET item_status = 'cancelled', updated_at = ?
        WHERE order_id = ?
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
      const ids = rows.map((r) => Number(r.id));
      const itemsMap = fetchOrderItemsWithStatsSqlite(ids);
      const statsMap = fetchOrderDirectStatsMapSqlite(ids);
      return rows.map((r) => {
        const oid = Number(r.id);
        return formatAdminAdOrderSqlite(r, itemsMap.get(oid) || [], statsMap.get(oid));
      });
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

      const buildUpdatedResult = () => {
        const updated = db
          .prepare(
            'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
          )
          .get(idNum) as Record<string, unknown>;
        const itemsMap = fetchOrderItemsWithStatsSqlite([idNum]);
        const statsMap = fetchOrderDirectStatsMapSqlite([idNum]);
        return formatAdminAdOrderSqlite(updated, itemsMap.get(idNum) || [], statsMap.get(idNum));
      };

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

        db.prepare(`
          UPDATE ad_order_items
          SET item_status = CASE WHEN item_status = 'pending_payment' THEN 'awaiting_approval' ELSE item_status END,
              updated_at = ?
          WHERE order_id = ?
        `).run(nowIso, idNum);

        return { ok: true, order: buildUpdatedResult() };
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

        const itemRows = db
          .prepare('SELECT * FROM ad_order_items WHERE order_id = ? ORDER BY id ASC')
          .all(idNum) as Array<Record<string, unknown>>;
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

        db.exec('BEGIN IMMEDIATE;');
        try {
          db.prepare("UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE order_id = ?").run(
            nowIso,
            idNum
          );
          const insActiveRes = db.prepare(`
            INSERT INTO ad_slot_reservations (order_id, slot_key, status, expires_at, created_at, updated_at)
            VALUES (?, ?, 'active', ?, ?, ?)
          `);
          const updItem = db.prepare(`
            UPDATE ad_order_items
            SET approval_status = 'approved',
                item_status = 'active',
                duration_type = 'weekly',
                duration_days = ?,
                starts_at = ?,
                ends_at = ?,
                updated_at = ?
            WHERE id = ?
          `);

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
            updItem.run(FIXED_AD_DURATION_DAYS, baseStartsIso, fixedEndsIso, nowIso, Number(item.id));
            insActiveRes.run(idNum, String(item.slot_key), fixedEndsIso, nowIso, nowIso);
            if (item.image_asset_id != null) {
              assetIdsToApprove.push(Number(item.image_asset_id));
            }
            if (item.image_url) {
              imageUrlsToApprove.push(String(item.image_url));
            }
          }

          db.prepare(`
            UPDATE ad_orders
            SET payment_status = 'paid',
                order_status = 'active',
                duration_days = ?,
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
            FIXED_AD_DURATION_DAYS,
            baseStartsIso,
            fixedEndsIso,
            adminIdNum,
            nowIso,
            adminIdNum,
            nowIso,
            opts?.admin_note ?? null,
            nowIso,
            idNum
          );

          approveMediaAssetsForValuesSqlite(assetIdsToApprove, imageUrlsToApprove);

          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {
            // ignore
          }
          throw err;
        }

        return { ok: true, order: buildUpdatedResult() };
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
          UPDATE ad_order_items
          SET item_status = 'paused',
              approval_status = 'unpublished',
              updated_at = ?
          WHERE order_id = ? AND item_status IN ('active', 'awaiting_approval')
        `).run(nowIso, idNum);

        db.prepare(`
          UPDATE ad_slot_reservations
          SET status = 'released', updated_at = ?
          WHERE order_id = ? AND status IN ('reserved', 'active')
        `).run(nowIso, idNum);

        db.prepare(`
          UPDATE ad_placements
          SET is_active = 0, status = 'inactive', order_id = NULL, order_item_id = NULL, updated_at = ?
          WHERE order_id = ?
        `).run(nowIso, idNum);

        return { ok: true, order: buildUpdatedResult() };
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
        UPDATE ad_order_items
        SET item_status = ?,
            approval_status = 'rejected',
            updated_at = ?
        WHERE order_id = ?
      `).run(nextOrderStatus, nowIso, idNum);

      db.prepare(`
        UPDATE ad_slot_reservations
        SET status = 'released', updated_at = ?
        WHERE order_id = ? AND status IN ('reserved', 'active')
      `).run(nowIso, idNum);

      db.prepare(`
        UPDATE ad_placements
        SET is_active = 0, status = 'inactive', order_id = NULL, order_item_id = NULL, updated_at = ?
        WHERE order_id = ?
      `).run(nowIso, idNum);

      return { ok: true, order: buildUpdatedResult() };
    },

    async reviewAdminAdOrderItem(orderId, itemId, adminId, action, opts) {
      expireEndedSqliteAds();
      const oid = toPositiveIntOrNull(orderId);
      const iid = toPositiveIntOrNull(itemId);
      const aid = toPositiveIntOrNull(adminId);
      if (!oid || !iid || !aid) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam kalemi bulunamadı.' };
      }

      const orderRow = db
        .prepare('SELECT * FROM ad_orders WHERE id = ?')
        .get(oid) as Record<string, unknown> | undefined;
      const itemRow = db
        .prepare('SELECT * FROM ad_order_items WHERE id = ? AND order_id = ?')
        .get(iid, oid) as Record<string, unknown> | undefined;
      if (!orderRow || !itemRow) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam kalemi bulunamadı.' };
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const itemArea = String(itemRow.area_key) as AdAreaKey;
      const isBundleItem =
        WIDE_BUNDLE_AREAS.includes(itemArea) || String(orderRow.product_key) === 'wide_package';

      const targetItems = isBundleItem
        ? (db
            .prepare(
              "SELECT * FROM ad_order_items WHERE order_id = ? AND area_key IN ('top_banner','left_sidebar','right_sidebar') ORDER BY id ASC"
            )
            .all(oid) as Array<Record<string, unknown>>)
        : [itemRow];
      const targetRows = targetItems.length > 0 ? targetItems : [itemRow];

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
          db.prepare(`
            UPDATE ad_order_items
            SET approval_status = 'approved', item_status = 'active', duration_type = 'weekly', duration_days = ?, starts_at = ?, ends_at = ?, updated_at = ?
            WHERE id = ?
          `).run(FIXED_AD_DURATION_DAYS, startsIso, endsIso, nowIso, tid);

          db.prepare(
            "UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE order_id = ? AND slot_key = ? AND status IN ('reserved', 'active')"
          ).run(nowIso, oid, String(t.slot_key));

          db.prepare(
            "INSERT INTO ad_slot_reservations (order_id, slot_key, status, expires_at, created_at, updated_at) VALUES (?, ?, 'active', ?, ?, ?)"
          ).run(oid, String(t.slot_key), endsIso, nowIso, nowIso);

          if (t.image_asset_id != null) assetIds.push(Number(t.image_asset_id));
          if (t.image_url) imageUrls.push(String(t.image_url));
        }

        db.prepare(`
          UPDATE ad_orders
          SET order_status = 'active',
              duration_days = ?,
              starts_at = COALESCE(starts_at, ?),
              ends_at = ?,
              approved_by = COALESCE(approved_by, ?),
              approved_at = COALESCE(approved_at, ?),
              updated_at = ?
          WHERE id = ?
        `).run(FIXED_AD_DURATION_DAYS, startsIso, endsIso, aid, nowIso, nowIso, oid);

        approveMediaAssetsForValuesSqlite(assetIds, imageUrls);
      } else if (action === 'pause' || action === 'unpublish') {
        for (const t of targetRows) {
          db.prepare(`
            UPDATE ad_order_items
            SET approval_status = 'unpublished', item_status = 'paused', updated_at = ?
            WHERE id = ?
          `).run(nowIso, Number(t.id));
          db.prepare(
            "UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE order_id = ? AND slot_key = ? AND status IN ('reserved', 'active')"
          ).run(nowIso, oid, String(t.slot_key));
        }
      } else {
        for (const t of targetRows) {
          db.prepare(`
            UPDATE ad_order_items
            SET approval_status = 'rejected', item_status = 'rejected', updated_at = ?
            WHERE id = ?
          `).run(nowIso, Number(t.id));
          db.prepare(
            "UPDATE ad_slot_reservations SET status = 'released', updated_at = ? WHERE order_id = ? AND slot_key = ? AND status IN ('reserved', 'active')"
          ).run(nowIso, oid, String(t.slot_key));
        }
      }

      // Sync parent order status if no active items remain
      const remainingActive = db
        .prepare("SELECT COUNT(*) as c FROM ad_order_items WHERE order_id = ? AND item_status = 'active'")
        .get(oid) as { c: number };
      if (Number(remainingActive.c || 0) === 0 && action !== 'approve_and_activate') {
        const nextParentStatus = action === 'reject' ? 'rejected' : 'paused';
        db.prepare('UPDATE ad_orders SET order_status = ?, updated_at = ? WHERE id = ?').run(
          nextParentStatus,
          nowIso,
          oid
        );
      }

      const updated = db
        .prepare(
          'SELECT o.*, u.username as user_username, u.email as user_email FROM ad_orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = ?'
        )
        .get(oid) as Record<string, unknown>;
      const itemsMap = fetchOrderItemsWithStatsSqlite([oid]);
      const statsMap = fetchOrderDirectStatsMapSqlite([oid]);
      return {
        ok: true,
        order: formatAdminAdOrderSqlite(updated, itemsMap.get(oid) || [], statsMap.get(oid)),
      };
    },

    async updateAdminAdOrderTitle(orderId, input) {
      const idNum = toPositiveIntOrNull(orderId);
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

      const existing = db
        .prepare('SELECT id, ad_title FROM ad_orders WHERE id = ?')
        .get(idNum) as { id: number; ad_title: string | null } | undefined;
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
      }

      const nowIso = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare('UPDATE ad_orders SET ad_title = ?, updated_at = ? WHERE id = ?').run(
          nextTitle,
          nowIso,
          idNum
        );

        const itemRows = db
          .prepare('SELECT id, ad_title FROM ad_order_items WHERE order_id = ?')
          .all(idNum) as Array<{ id: number; ad_title: string | null }>;
        const updItem = db.prepare('UPDATE ad_order_items SET ad_title = ?, updated_at = ? WHERE id = ?');
        for (const item of itemRows) {
          const itemOverride = input.item_titles?.[item.id];
          const resolvedItemTitle =
            typeof itemOverride === 'string' && itemOverride.trim().length >= 2
              ? itemOverride.trim().slice(0, 160)
              : nextTitle;
          updItem.run(resolvedItemTitle, nowIso, Number(item.id));
        }

        db.prepare('UPDATE ad_placements SET title = ?, updated_at = ? WHERE order_id = ?').run(
          nextTitle,
          nowIso,
          idNum
        );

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
      const itemsMap = fetchOrderItemsWithStatsSqlite([idNum]);
      const statsMap = fetchOrderDirectStatsMapSqlite([idNum]);
      return {
        ok: true,
        order: formatAdminAdOrderSqlite(updated, itemsMap.get(idNum) || [], statsMap.get(idNum)),
      };
    },

    async deleteAdminRejectedAdOrder(orderId) {
      const idNum = toPositiveIntOrNull(orderId);
      if (!idNum) {
        return { ok: false, code: 'INVALID', error: 'Geçersiz sipariş kimliği.' };
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        const existing = db
          .prepare('SELECT id, order_status FROM ad_orders WHERE id = ?')
          .get(idNum) as { id: number; order_status: string } | undefined;

        if (!existing) {
          db.exec('ROLLBACK;');
          return { ok: false, code: 'NOT_FOUND', error: 'Reklam siparişi bulunamadı.' };
        }

        if (String(existing.order_status) !== 'rejected') {
          db.exec('ROLLBACK;');
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Yalnızca reddedilmiş durumdaki reklam siparişleri silinebilir.',
          };
        }

        const activeItemRow = db
          .prepare("SELECT COUNT(*) as c FROM ad_order_items WHERE order_id = ? AND item_status = 'active'")
          .get(idNum) as { c: number };
        if (Number(activeItemRow?.c || 0) > 0) {
          db.exec('ROLLBACK;');
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Bu siparişe bağlı aktif reklam kalemi bulunduğu için silinemez.',
          };
        }

        const itemRows = db
          .prepare('SELECT id FROM ad_order_items WHERE order_id = ?')
          .all(idNum) as Array<{ id: number }>;
        const itemIds = itemRows
          .map((row) => Number(row.id))
          .filter((val) => Number.isInteger(val) && val > 0);

        const activePlacementByOrder = db
          .prepare(
            "SELECT COUNT(*) as c FROM ad_placements WHERE order_id = ? AND (is_active = 1 OR status = 'active')"
          )
          .get(idNum) as { c: number };
        if (Number(activePlacementByOrder?.c || 0) > 0) {
          db.exec('ROLLBACK;');
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Bu siparişe bağlı aktif reklam yayını bulunduğu için silinemez.',
          };
        }

        if (itemIds.length > 0) {
          const placeholders = itemIds.map(() => '?').join(', ');
          const activePlacementByItems = db
            .prepare(
              `SELECT COUNT(*) as c FROM ad_placements WHERE order_item_id IN (${placeholders}) AND (is_active = 1 OR status = 'active')`
            )
            .get(...itemIds) as { c: number };
          if (Number(activePlacementByItems?.c || 0) > 0) {
            db.exec('ROLLBACK;');
            return {
              ok: false,
              code: 'CONFLICT',
              error: 'Bu siparişe bağlı aktif reklam yayını bulunduğu için silinemez.',
            };
          }

          // Clear stale foreign-key links on inactive placement slots without deleting slot records
          db.prepare(
            `UPDATE ad_placements SET order_id = NULL, order_item_id = NULL WHERE order_item_id IN (${placeholders}) AND is_active = 0 AND status != 'active'`
          ).run(...itemIds);

          db.prepare(
            `DELETE FROM advertisement_events WHERE order_item_id IN (${placeholders})`
          ).run(...itemIds);
        }

        db.prepare(
          "UPDATE ad_placements SET order_id = NULL, order_item_id = NULL WHERE order_id = ? AND is_active = 0 AND status != 'active'"
        ).run(idNum);

        db.prepare('DELETE FROM advertisement_events WHERE order_id = ?').run(idNum);
        db.prepare('DELETE FROM ad_slot_reservations WHERE order_id = ?').run(idNum);
        db.prepare('DELETE FROM ad_order_items WHERE order_id = ?').run(idNum);

        const delRes = db
          .prepare("DELETE FROM ad_orders WHERE id = ? AND order_status = 'rejected'")
          .run(idNum);
        if (Number(delRes.changes || 0) !== 1) {
          db.exec('ROLLBACK;');
          return {
            ok: false,
            code: 'CONFLICT',
            error: 'Sipariş durumu değiştiği için silme işlemi gerçekleştirilemedi.',
          };
        }

        db.exec('COMMIT;');
        return { ok: true, deletedId: idNum };
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }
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
