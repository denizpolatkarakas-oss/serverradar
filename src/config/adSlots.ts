import { parseTimestampUtcMs } from '../lib/api.ts';
import type { AdAreaKey, AdPlacement, AdPlacementSlotKey, SellableAdProductKey } from '../types/index.ts';

export type UnifiedPlacementSlotKey =
  | 'desktop_top'
  | 'desktop_left'
  | 'desktop_right'
  | 'desktop_popup'
  | 'center_area'
  | 'in_list'
  | 'above_footer';

export interface AdAreaUiConfig {
  areaKey: AdAreaKey;
  slotKey: AdPlacementSlotKey;
  pairedSlotKeys: AdPlacementSlotKey[];
  label: string;
  shortLabel: string;
  description: string;
  dimensionsText: string;
  supportedRatios: string;
  locationBadge: string;
  wireframeZone:
    | 'top_banner'
    | 'left_sidebar'
    | 'right_sidebar'
    | 'entry_popup'
    | 'center_area'
    | 'in_list'
    | 'above_footer';
}

export const AD_AREA_ORDER: AdAreaKey[] = [
  'top_banner',
  'left_sidebar',
  'right_sidebar',
  'entry_popup',
  'center_area',
  'in_list',
  'above_footer',
];

export const GIF_ENABLED_AD_AREAS = new Set<AdAreaKey>([
  'top_banner',
  'left_sidebar',
  'right_sidebar',
]);

export const GIF_ENABLED_SLOT_KEYS = new Set<AdPlacementSlotKey>([
  'desktop_top',
  'mobile_top',
  'desktop_left',
  'desktop_right',
  'mobile_inline',
]);

export function isGifEnabledAdArea(areaKey: AdAreaKey | string | null | undefined): boolean {
  if (!areaKey) return false;
  return GIF_ENABLED_AD_AREAS.has(areaKey as AdAreaKey);
}

export function isGifEnabledSlotKey(
  slotKey: AdPlacementSlotKey | string | null | undefined,
  areaKey?: AdAreaKey | string | null | undefined
): boolean {
  if (areaKey && isGifEnabledAdArea(areaKey)) return true;
  if (!slotKey) return false;
  return GIF_ENABLED_SLOT_KEYS.has(slotKey as AdPlacementSlotKey);
}

export const AD_AREA_CONFIGS: Record<AdAreaKey, AdAreaUiConfig> = {
  top_banner: {
    areaKey: 'top_banner',
    slotKey: 'desktop_top',
    pairedSlotKeys: ['desktop_top', 'mobile_top'],
    label: 'Üst Banner Reklamı',
    shortLabel: 'Üst Banner',
    description:
      'Ana sayfada header ve navigasyon menüsünün hemen altında yer alan yüksek görünürlüklü geniş yatay reklam alanı.',
    dimensionsText: '1200×180 px',
    supportedRatios: '21:4 · 6:1 Yatay Banner (JPG/PNG/WEBP/GIF)',
    locationBadge: 'Header Altı · Tüm Cihazlar',
    wireframeZone: 'top_banner',
  },
  right_sidebar: {
    areaKey: 'right_sidebar',
    slotKey: 'desktop_right',
    pairedSlotKeys: ['desktop_right', 'mobile_inline'],
    label: 'Sağ Sidebar Reklamı',
    shortLabel: 'Sağ Sidebar',
    description:
      'Ana sayfanın sağ dikey sütununda sayfa boyunca sabitlenen vitrin alanı; mobilde içerik içi karta uyarlanır.',
    dimensionsText: '240×680 px',
    supportedRatios: '1:3 · 9:16 Dikey Skyscraper (JPG/PNG/WEBP/GIF)',
    locationBadge: 'Sağ Kenar Çubuğu',
    wireframeZone: 'right_sidebar',
  },
  left_sidebar: {
    areaKey: 'left_sidebar',
    slotKey: 'desktop_left',
    pairedSlotKeys: ['desktop_left'],
    label: 'Sol Sidebar Reklamı',
    shortLabel: 'Sol Sidebar',
    description:
      'Ana sayfanın sol dikey sütununda sabitlenen vitrin alanı; mobilde responsive vitrin olarak gösterilir.',
    dimensionsText: '240×680 px',
    supportedRatios: '1:3 · 9:16 Dikey Skyscraper (JPG/PNG/WEBP/GIF)',
    locationBadge: 'Sol Kenar Çubuğu',
    wireframeZone: 'left_sidebar',
  },
  entry_popup: {
    areaKey: 'entry_popup',
    slotKey: 'desktop_popup',
    pairedSlotKeys: ['desktop_popup', 'mobile_popup'],
    label: 'Giriş Popup Reklamı',
    shortLabel: 'Giriş Popup',
    description:
      'Kullanıcı siteye giriş yaptığında merkezde açılan büyük görsel popup penceresi.',
    dimensionsText: '1280×720 px',
    supportedRatios: '16:9 · 4:3 Büyük Görsel (JPG/PNG/WEBP)',
    locationBadge: 'Site Açılışı Modal',
    wireframeZone: 'entry_popup',
  },
  center_area: {
    areaKey: 'center_area',
    slotKey: 'center_area',
    pairedSlotKeys: [
      'center_area',
      'home_slider_1',
      'home_slider_2',
      'home_slider_3',
      'home_slider_4',
      'home_slider_5',
    ],
    label: 'Orta Alan Reklamı',
    shortLabel: 'Orta Alan',
    description:
      'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü reklam alanı.',
    dimensionsText: '1280×540 px',
    supportedRatios: '16:9 · 21:9 Geniş Afiş (JPG/PNG/WEBP)',
    locationBadge: 'Ana Sayfa Orta Vitrin',
    wireframeZone: 'center_area',
  },
  in_list: {
    areaKey: 'in_list',
    slotKey: 'in_list',
    pairedSlotKeys: ['in_list'],
    label: 'Liste İçi Reklam',
    shortLabel: 'Liste İçi',
    description:
      'Sunucu listelerinin ve rehber kartlarının arasında akışı bozmadan yer alan yatay sunucu tarzı reklam.',
    dimensionsText: '1200×220 px',
    supportedRatios: '5:1 · 16:3 Yatay Liste Kartı (JPG/PNG/WEBP)',
    locationBadge: 'Sunucu Listeleri Arası',
    wireframeZone: 'in_list',
  },
  above_footer: {
    areaKey: 'above_footer',
    slotKey: 'above_footer',
    pairedSlotKeys: ['above_footer'],
    label: 'Footer Üstü Reklamı',
    shortLabel: 'Footer Üstü',
    description:
      'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay kapanış bannerı.',
    dimensionsText: '1280×200 px',
    supportedRatios: '6:1 · 16:3 Geniş Yatay Banner (JPG/PNG/WEBP)',
    locationBadge: 'Footer Üstü Tam Genişlik',
    wireframeZone: 'above_footer',
  },
};

export interface AdProductUiConfig {
  productKey: SellableAdProductKey;
  badgeText: string;
  shortLabel: string;
  includedAreas: AdAreaKey[];
  locationSummary: string;
  wireframeZones: Array<AdAreaUiConfig['wireframeZone']>;
}

export const AD_PRODUCT_ORDER: SellableAdProductKey[] = [
  'wide_package',
  'popup_ad',
  'slider_ad',
  'in_list',
  'above_footer',
];

export const AD_PRODUCT_UI_CONFIGS: Record<SellableAdProductKey, AdProductUiConfig> = {
  wide_package: {
    productKey: 'wide_package',
    badgeText: '3 Alan Tek Paket · Birlikte Yayınlanır',
    shortLabel: 'Yan + Üst Paket',
    includedAreas: ['top_banner', 'left_sidebar', 'right_sidebar'],
    locationSummary: 'Üst Banner + Sol Sidebar + Sağ Sidebar (Tüm Cihazlarda)',
    wireframeZones: ['top_banner', 'left_sidebar', 'right_sidebar'],
  },
  popup_ad: {
    productKey: 'popup_ad',
    badgeText: 'Tekil Alan · Açılış Penceresi',
    shortLabel: 'Giriş Popup',
    includedAreas: ['entry_popup'],
    locationSummary: 'Site Açılışı Merkez Popup (Masaüstü & Mobil)',
    wireframeZones: ['entry_popup'],
  },
  slider_ad: {
    productKey: 'slider_ad',
    badgeText: 'Tekil Alan · Orta Vitrin',
    shortLabel: 'Orta Alan',
    includedAreas: ['center_area'],
    locationSummary: 'Ana Sayfa Orta Geniş Alan / Dönüşümlü Vitrin',
    wireframeZones: ['center_area'],
  },
  in_list: {
    productKey: 'in_list',
    badgeText: 'Tekil Alan · Liste Arası',
    shortLabel: 'Liste İçi',
    includedAreas: ['in_list'],
    locationSummary: 'Sunucu Listeleri Arası Yatay Kart',
    wireframeZones: ['in_list'],
  },
  above_footer: {
    productKey: 'above_footer',
    badgeText: 'Tekil Alan · Kapanış Bannerı',
    shortLabel: 'Footer Üstü',
    includedAreas: ['above_footer'],
    locationSummary: 'Footer Hemen Üstü Tam Genişlik',
    wireframeZones: ['above_footer'],
  },
};

export interface AdSlotLayoutConfig {
  slotKey: UnifiedPlacementSlotKey;
  legacyMobileSlotKey?: AdPlacementSlotKey;
  label: string;
  shortLabel: string;
  description: string;
  recommendedSizeText: string;
  /** Desktop CSS size classes for visual media frame */
  desktopFrameClass: string;
  /** Optional Desktop image sizing class override */
  desktopImageClass?: string;
  /** Desktop rail container width classes */
  desktopRailClass?: string;
  /** Mobile CSS size classes for visual media frame */
  mobileFrameClass: string;
  /** Optional Mobile image sizing class override */
  mobileImageClass?: string;
  /** Image object-fit mode */
  objectFitClass: 'object-contain' | 'object-cover';
  /** Empty placeholder height classes */
  emptyDesktopClass: string;
  emptyMobileClass: string;
  emptyResponsiveClass: string;
}

export const AD_SLOT_CONFIGS: Record<UnifiedPlacementSlotKey, AdSlotLayoutConfig> = {
  desktop_top: {
    slotKey: 'desktop_top',
    legacyMobileSlotKey: 'mobile_top',
    label: 'Üst Banner Reklamı',
    shortLabel: 'Üst Banner',
    description:
      'Masaüstü ve mobil tüm ziyaretçilerde üst kısımda geniş yatay vitrin olarak görünür.',
    recommendedSizeText: 'Önerilen oran: Geniş Yatay (1200×180 px)',
    desktopFrameClass: 'w-full',
    desktopImageClass: 'w-full h-auto block',
    mobileFrameClass: 'w-full',
    mobileImageClass: 'w-full h-auto block',
    objectFitClass: 'object-contain',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  desktop_left: {
    slotKey: 'desktop_left',
    label: 'Sol Sidebar Reklamı',
    shortLabel: 'Sol Sidebar',
    description:
      'Masaüstünde sol dikey kanatta sabitlenir; mobilde otomatik olarak sayfa içi vitrine uyarlanır.',
    recommendedSizeText: 'Önerilen oran: Dikey Skyscraper (240×680 px)',
    desktopRailClass: 'hidden lg:block w-[156px] xl:w-[196px] 2xl:w-[228px] shrink-0 pt-3 pb-6',
    desktopFrameClass: 'h-[520px] xl:h-[620px] 2xl:h-[680px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'h-[280px] sm:h-[320px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  desktop_right: {
    slotKey: 'desktop_right',
    legacyMobileSlotKey: 'mobile_inline',
    label: 'Sağ Sidebar Reklamı',
    shortLabel: 'Sağ Sidebar',
    description:
      'Masaüstünde sağ dikey kanatta sabitlenir; mobilde otomatik olarak sayfa içi vitrine uyarlanır.',
    recommendedSizeText: 'Önerilen oran: Dikey Skyscraper (240×680 px)',
    desktopRailClass: 'hidden lg:block w-[156px] xl:w-[196px] 2xl:w-[228px] shrink-0 pt-3 pb-6',
    desktopFrameClass: 'h-[520px] xl:h-[620px] 2xl:h-[680px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'h-[280px] sm:h-[320px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  desktop_popup: {
    slotKey: 'desktop_popup',
    legacyMobileSlotKey: 'mobile_popup',
    label: 'Giriş Popup Reklamı',
    shortLabel: 'Giriş Popup',
    description:
      'Hem masaüstü hem mobil ziyaretçiler için açılışta belirli aralıklarla tek pencere olarak gösterilir.',
    recommendedSizeText: 'Önerilen oran: 16:9 Afiş (1280×720 px)',
    desktopFrameClass: 'aspect-video max-h-[340px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'aspect-video max-h-[240px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  center_area: {
    slotKey: 'center_area',
    label: 'Orta Alan Reklamı',
    shortLabel: 'Orta Alan',
    description: 'Ana sayfanın orta bölümünde tam genişlikte dönen görsel reklam alanı.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px)',
    desktopFrameClass: 'w-full aspect-[21/9] max-h-[380px]',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'w-full aspect-[16/9] max-h-[240px]',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  in_list: {
    slotKey: 'in_list',
    label: 'Liste İçi Reklam',
    shortLabel: 'Liste İçi',
    description: 'Sunucu listeleri arasında kart tasarımıyla uyumlu yatay reklam alanı.',
    recommendedSizeText: 'Önerilen oran: Geniş Yatay Liste Kartı (1200×220 px)',
    desktopFrameClass: 'w-full h-[140px] lg:h-[176px]',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'w-full h-[120px] sm:h-[144px]',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
  above_footer: {
    slotKey: 'above_footer',
    label: 'Footer Üstü Reklamı',
    shortLabel: 'Footer Üstü',
    description: 'Footer hemen üzerinde tam genişlikte gösterilen yatay reklam alanı.',
    recommendedSizeText: 'Önerilen oran: Geniş Yatay Banner (1280×200 px)',
    desktopFrameClass: 'w-full h-[148px] lg:h-[176px]',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'w-full h-[116px] sm:h-[140px]',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-0',
    emptyMobileClass: 'h-0',
    emptyResponsiveClass: 'h-0',
  },
};

export const UNIFIED_PLACEMENT_ORDER: UnifiedPlacementSlotKey[] = [
  'desktop_top',
  'desktop_left',
  'desktop_right',
  'desktop_popup',
  'center_area',
  'in_list',
  'above_footer',
];

export type HomeSliderSlotKey =
  | 'home_slider_1'
  | 'home_slider_2'
  | 'home_slider_3'
  | 'home_slider_4'
  | 'home_slider_5';

export const HOME_SLIDER_SLOT_KEYS: HomeSliderSlotKey[] = [
  'home_slider_1',
  'home_slider_2',
  'home_slider_3',
  'home_slider_4',
  'home_slider_5',
];

export interface HomeSliderSlotConfig {
  slotKey: HomeSliderSlotKey;
  label: string;
  shortLabel: string;
  description: string;
  recommendedSizeText: string;
}

export const HOME_SLIDER_SLOT_CONFIGS: Record<HomeSliderSlotKey, HomeSliderSlotConfig> = {
  home_slider_1: {
    slotKey: 'home_slider_1',
    label: 'Ana Sayfa Slider – 1. Sayfa',
    shortLabel: 'Slider 1',
    description: 'Ana sayfa orta büyük reklam slider alanı 1. sayfa görseli.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_2: {
    slotKey: 'home_slider_2',
    label: 'Ana Sayfa Slider – 2. Sayfa',
    shortLabel: 'Slider 2',
    description: 'Ana sayfa orta büyük reklam slider alanı 2. sayfa görseli.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_3: {
    slotKey: 'home_slider_3',
    label: 'Ana Sayfa Slider – 3. Sayfa',
    shortLabel: 'Slider 3',
    description: 'Ana sayfa orta büyük reklam slider alanı 3. sayfa görseli.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_4: {
    slotKey: 'home_slider_4',
    label: 'Ana Sayfa Slider – 4. Sayfa',
    shortLabel: 'Slider 4',
    description: 'Ana sayfa orta büyük reklam slider alanı 4. sayfa görseli.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_5: {
    slotKey: 'home_slider_5',
    label: 'Ana Sayfa Slider – 5. Sayfa',
    shortLabel: 'Slider 5',
    description: 'Ana sayfa orta büyük reklam slider alanı 5. sayfa görseli.',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
};

export const HOMEPAGE_BANNER_LAYOUT = {
  desktopFrameClass: 'h-[220px] sm:h-[260px] lg:h-[280px] w-full',
  objectFitClass: 'object-cover' as const,
};

export function hasUsablePlacement(placement: AdPlacement | null | undefined): placement is AdPlacement {
  if (!placement || !placement.is_active || placement.status !== 'active') return false;
  if (placement.area_is_active === false) return false;
  const nowMs = Date.now();
  const startsAtMs = parseTimestampUtcMs(placement.starts_at);
  if (startsAtMs !== null && startsAtMs > nowMs) return false;
  const endsAtMs = parseTimestampUtcMs(placement.ends_at);
  if (endsAtMs !== null && endsAtMs <= nowMs) return false;

  const hasImage = Boolean((placement.image_url || placement.campaign_image || '').trim());
  const hasTitle = Boolean(
    (
      placement.title ||
      placement.campaign_title ||
      placement.campaign_server_name ||
      placement.order_server_name ||
      ''
    ).trim()
  );
  return hasImage || hasTitle;
}

/**
 * Resolves unified ad placements across all 7 independent areas with multi-ad rotation arrays
 * while keeping backward-compatible single fields.
 */
export function resolveUnifiedPlacements(placements: AdPlacement[]) {
  const usable = placements.filter(hasUsablePlacement);

  const byArea = new Map<AdAreaKey, AdPlacement[]>();
  const pushArea = (area: AdAreaKey, p: AdPlacement) => {
    const arr = byArea.get(area) || [];
    arr.push(p);
    byArea.set(area, arr);
  };

  for (const p of usable) {
    if (p.area_key && p.area_key in AD_AREA_CONFIGS) {
      pushArea(p.area_key, p);
      continue;
    }
    if (p.slot_key === 'desktop_top' || p.slot_key === 'mobile_top') {
      pushArea('top_banner', p);
    } else if (p.slot_key === 'desktop_right' || p.slot_key === 'mobile_inline') {
      pushArea('right_sidebar', p);
    } else if (p.slot_key === 'desktop_left') {
      pushArea('left_sidebar', p);
    } else if (p.slot_key === 'desktop_popup' || p.slot_key === 'mobile_popup') {
      pushArea('entry_popup', p);
    } else if (
      p.slot_key === 'center_area' ||
      p.slot_key === 'home_slider_1' ||
      p.slot_key === 'home_slider_2' ||
      p.slot_key === 'home_slider_3' ||
      p.slot_key === 'home_slider_4' ||
      p.slot_key === 'home_slider_5'
    ) {
      pushArea('center_area', p);
    } else if (p.slot_key === 'in_list') {
      pushArea('in_list', p);
    } else if (p.slot_key === 'above_footer') {
      pushArea('above_footer', p);
    }
  }

  const dedupeAds = (list: AdPlacement[]): AdPlacement[] => {
    const seen = new Set<string>();
    const out: AdPlacement[] = [];
    for (const item of list) {
      const key = item.order_item_id
        ? `item:${item.order_item_id}`
        : `slot:${item.slot_key}:${item.image_url}:${item.target_url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  const dedupedTopBanners = dedupeAds(byArea.get('top_banner') || []);
  const primaryTopBanner =
    dedupedTopBanners.find((item) => item.slot_key !== 'mobile_top') ?? dedupedTopBanners[0];
  const topBanners = primaryTopBanner ? [primaryTopBanner] : [];
  const rightSidebars = dedupeAds(byArea.get('right_sidebar') || []);
  const leftSidebars = dedupeAds(byArea.get('left_sidebar') || []);
  const entryPopups = dedupeAds(byArea.get('entry_popup') || []);
  const centerAds = dedupeAds(byArea.get('center_area') || []);
  const inListAds = dedupeAds(byArea.get('in_list') || []);
  const aboveFooterAds = dedupeAds(byArea.get('above_footer') || []);

  return {
    topBanners,
    rightSidebars,
    leftSidebars,
    entryPopups,
    centerAds,
    inListAds,
    aboveFooterAds,
    // Backward-compatible accessors
    topDesktop: topBanners[0],
    topMobile: topBanners[0],
    left: leftSidebars[0],
    right: rightSidebars[0],
    mobileSides: {
      left: leftSidebars[0],
      right: rightSidebars[0],
    },
    popupDesktop: entryPopups[0],
    popupMobile: entryPopups[0],
    homeSlider: centerAds,
  };
}

