import type { AdPlacement, AdPlacementSlotKey } from '../types/index.ts';

export type UnifiedPlacementSlotKey =
  | 'desktop_top'
  | 'desktop_left'
  | 'desktop_right'
  | 'desktop_popup';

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
    label: 'Üst Orta Reklam Alanı',
    shortLabel: 'Üst Orta Alan',
    description:
      'Masaüstü ve mobil tüm ziyaretçilerde üst kısımda geniş yatay vitrin olarak görünür.',
    recommendedSizeText: 'Önerilen oran: Geniş Yatay (1100×170 px veya 1200×200 px)',
    desktopFrameClass: 'w-full h-[160px] lg:h-[168px]',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'w-full h-[132px] sm:h-[152px]',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-[104px] lg:h-[120px]',
    emptyMobileClass: 'h-[84px]',
    emptyResponsiveClass: 'h-[84px] md:h-[108px] lg:h-[120px]',
  },
  desktop_left: {
    slotKey: 'desktop_left',
    label: 'Sol Reklam Alanı',
    shortLabel: 'Sol Alan',
    description:
      'Masaüstünde sol dikey kanatta sabitlenir; mobilde otomatik olarak sayfa içi vitrine uyarlanır.',
    recommendedSizeText: 'Önerilen oran: Dikey Skyscraper (220×680 px veya 300×720 px)',
    desktopRailClass: 'hidden xl:block w-[196px] 2xl:w-[228px] shrink-0 pt-3 pb-6',
    desktopFrameClass: 'h-[620px] 2xl:h-[680px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'h-[320px] sm:h-[360px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-[620px] 2xl:h-[680px]',
    emptyMobileClass: 'h-[168px]',
    emptyResponsiveClass: 'h-[168px] xl:h-[620px] 2xl:h-[680px]',
  },
  desktop_right: {
    slotKey: 'desktop_right',
    legacyMobileSlotKey: 'mobile_inline',
    label: 'Sağ Reklam Alanı',
    shortLabel: 'Sağ Alan',
    description:
      'Masaüstünde sağ dikey kanatta sabitlenir; mobilde otomatik olarak sayfa içi vitrine uyarlanır.',
    recommendedSizeText: 'Önerilen oran: Dikey Skyscraper (220×680 px veya 300×720 px)',
    desktopRailClass: 'hidden xl:block w-[196px] 2xl:w-[228px] shrink-0 pt-3 pb-6',
    desktopFrameClass: 'h-[620px] 2xl:h-[680px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'h-[320px] sm:h-[360px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-[620px] 2xl:h-[680px]',
    emptyMobileClass: 'h-[168px]',
    emptyResponsiveClass: 'h-[168px] xl:h-[620px] 2xl:h-[680px]',
  },
  desktop_popup: {
    slotKey: 'desktop_popup',
    legacyMobileSlotKey: 'mobile_popup',
    label: 'Açılış Popup Reklamı',
    shortLabel: 'Açılış Popup',
    description:
      'Hem masaüstü hem mobil ziyaretçiler için açılışta belirli aralıklarla tek pencere olarak gösterilir.',
    recommendedSizeText: 'Önerilen oran: 16:9 Afiş (960×540 px veya 1280×720 px)',
    desktopFrameClass: 'aspect-video max-h-[340px] w-full',
    desktopImageClass: 'w-full h-full block object-cover object-center',
    mobileFrameClass: 'aspect-video max-h-[240px] w-full',
    mobileImageClass: 'w-full h-full block object-cover object-center',
    objectFitClass: 'object-cover',
    emptyDesktopClass: 'h-64',
    emptyMobileClass: 'h-48',
    emptyResponsiveClass: 'h-48 md:h-64',
  },
};

export const UNIFIED_PLACEMENT_ORDER: UnifiedPlacementSlotKey[] = [
  'desktop_top',
  'desktop_left',
  'desktop_right',
  'desktop_popup',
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
    description: 'Ana sayfa orta büyük reklam slider alanı 1. sayfa görseli (kırpılmadan gösterilir).',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_2: {
    slotKey: 'home_slider_2',
    label: 'Ana Sayfa Slider – 2. Sayfa',
    shortLabel: 'Slider 2',
    description: 'Ana sayfa orta büyük reklam slider alanı 2. sayfa görseli (kırpılmadan gösterilir).',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_3: {
    slotKey: 'home_slider_3',
    label: 'Ana Sayfa Slider – 3. Sayfa',
    shortLabel: 'Slider 3',
    description: 'Ana sayfa orta büyük reklam slider alanı 3. sayfa görseli (kırpılmadan gösterilir).',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_4: {
    slotKey: 'home_slider_4',
    label: 'Ana Sayfa Slider – 4. Sayfa',
    shortLabel: 'Slider 4',
    description: 'Ana sayfa orta büyük reklam slider alanı 4. sayfa görseli (kırpılmadan gösterilir).',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
  home_slider_5: {
    slotKey: 'home_slider_5',
    label: 'Ana Sayfa Slider – 5. Sayfa',
    shortLabel: 'Slider 5',
    description: 'Ana sayfa orta büyük reklam slider alanı 5. sayfa görseli (kırpılmadan gösterilir).',
    recommendedSizeText: 'Önerilen oran: 16:9 veya Geniş Afiş (1280×540 px / 1280×720 px)',
  },
};

export const HOMEPAGE_BANNER_LAYOUT = {
  desktopFrameClass: 'h-[220px] sm:h-[260px] lg:h-[280px] w-full',
  objectFitClass: 'object-cover' as const,
};

function hasUsablePlacement(placement: AdPlacement | null | undefined): placement is AdPlacement {
  return Boolean(placement && placement.is_active && placement.status === 'active');
}

/**
 * Resolves unified ad placements so desktop configuration automatically serves mobile viewports too,
 * while remaining backward-compatible with legacy mobile-only placement rows.
 */
export function resolveUnifiedPlacements(placements: AdPlacement[]) {
  const bySlot = new Map<AdPlacementSlotKey, AdPlacement>();
  for (const p of placements) {
    bySlot.set(p.slot_key, p);
  }

  const topDesktop = bySlot.get('desktop_top');
  const topMobile = bySlot.get('mobile_top');
  const leftDesktop = bySlot.get('desktop_left');
  const rightDesktop = bySlot.get('desktop_right');
  const legacyMobileInline = bySlot.get('mobile_inline');
  const popupDesktop = bySlot.get('desktop_popup');
  const popupMobile = bySlot.get('mobile_popup');
  const homeSlider = HOME_SLIDER_SLOT_KEYS.map((key) => bySlot.get(key));

  return {
    topDesktop,
    topMobile: hasUsablePlacement(topDesktop) ? topDesktop : topMobile,
    left: leftDesktop,
    right: rightDesktop,
    mobileSides: {
      left: hasUsablePlacement(leftDesktop) ? leftDesktop : undefined,
      right: hasUsablePlacement(rightDesktop)
        ? rightDesktop
        : hasUsablePlacement(legacyMobileInline)
          ? legacyMobileInline
          : undefined,
    },
    popupDesktop,
    popupMobile: hasUsablePlacement(popupDesktop) ? popupDesktop : popupMobile,
    homeSlider,
  };
}
