import type {
  AdPlacement,
  AdvertisingCampaign,
  Announcement,
  Category,
  ServerItem,
} from '../types/index.ts';

export interface SsrHomeData {
  premium: ServerItem[];
  featured: ServerItem[];
  normal?: ServerItem[];
  recent: ServerItem[];
  upcoming: ServerItem[];
  popular: ServerItem[];
  categories: Category[];
  banners: AdvertisingCampaign[];
  announcements: Announcement[];
}

interface SsrBootstrapPayload {
  pathname?: string;
  placements?: AdPlacement[];
  home?: SsrHomeData;
}

let parsedOnce = false;
let cachedPayload: SsrBootstrapPayload | null = null;
let placementsConsumed = false;
let homeConsumed = false;

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '') return '/';
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

function readSsrPayload(): SsrBootstrapPayload | null {
  if (parsedOnce) return cachedPayload;
  parsedOnce = true;

  if (typeof document === 'undefined') {
    cachedPayload = null;
    return null;
  }

  const el = document.getElementById('sb-ssr-data');
  if (!el || !el.textContent) {
    cachedPayload = null;
    return null;
  }

  try {
    const parsed = JSON.parse(el.textContent) as SsrBootstrapPayload;
    cachedPayload = parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    cachedPayload = null;
  }
  return cachedPayload;
}

export function getInitialSsrPlacements(expectedPathname: string): AdPlacement[] | null {
  if (placementsConsumed) return null;
  const payload = readSsrPayload();
  if (!payload || !Array.isArray(payload.placements)) return null;
  if (payload.pathname && normalizePath(payload.pathname) !== normalizePath(expectedPathname)) {
    return null;
  }
  return payload.placements;
}

export function markSsrPlacementsConsumed(): void {
  placementsConsumed = true;
  if (cachedPayload) {
    delete cachedPayload.placements;
  }
}

export function getInitialSsrHomeData(): SsrHomeData | null {
  if (homeConsumed) return null;
  const payload = readSsrPayload();
  if (!payload || !payload.home || typeof payload.home !== 'object') return null;
  return payload.home;
}

export function markSsrHomeDataConsumed(): void {
  homeConsumed = true;
  if (cachedPayload) {
    delete cachedPayload.home;
  }
}
