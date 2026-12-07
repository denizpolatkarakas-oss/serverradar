export interface LocalWebpVariantPair {
  webp720: string;
  webp1376: string;
}

export const LOCAL_WEBP_VARIANT_MAP: Record<string, LocalWebpVariantPair> = {
  '/src/assets/images/ad_banner_chronicle_1796015546126.jpg': {
    webp720: '/src/assets/images/ad_banner_chronicle_1796015546126-720.webp',
    webp1376: '/src/assets/images/ad_banner_chronicle_1796015546126.webp',
  },
  '/src/assets/images/hero_citadel_banner_1796015545194.jpg': {
    webp720: '/src/assets/images/hero_citadel_banner_1796015545194-720.webp',
    webp1376: '/src/assets/images/hero_citadel_banner_1796015545194.webp',
  },
  '/src/assets/images/server_cover_dragon_1796015545008.jpg': {
    webp720: '/src/assets/images/server_cover_dragon_1796015545008-720.webp',
    webp1376: '/src/assets/images/server_cover_dragon_1796015545008.webp',
  },
  '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg': {
    webp720: '/src/assets/images/server_cover_ice_fortress_1796015545663-720.webp',
    webp1376: '/src/assets/images/server_cover_ice_fortress_1796015545663.webp',
  },
  '/src/assets/images/server_cover_samurai_1796015545615.jpg': {
    webp720: '/src/assets/images/server_cover_samurai_1796015545615-720.webp',
    webp1376: '/src/assets/images/server_cover_samurai_1796015545615.webp',
  },
  '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg': {
    webp720: '/src/assets/images/server_cover_shadow_valley_1796015546163-720.webp',
    webp1376: '/src/assets/images/server_cover_shadow_valley_1796015546163.webp',
  },
};

export function resolveLocalImageWebpVariants(src: string): LocalWebpVariantPair | null {
  if (!src) return null;
  if (LOCAL_WEBP_VARIANT_MAP[src]) return LOCAL_WEBP_VARIANT_MAP[src];
  if (src.startsWith('https://serverbul.com/src/assets/images/')) {
    const path = src.slice('https://serverbul.com'.length);
    return LOCAL_WEBP_VARIANT_MAP[path] ?? null;
  }
  return null;
}
