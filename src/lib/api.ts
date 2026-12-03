import {
  formatDateIstanbul,
  formatDateTimeIstanbul,
  fromIstanbulDateTimeLocal,
  parseTimestampUtcMs,
  toIstanbulDateTimeLocal,
} from '../../shared/timezone.ts';

const AUTH_TOKEN_STORAGE_KEY = 'serverradar_auth_token';

export { fromIstanbulDateTimeLocal, parseTimestampUtcMs, toIstanbulDateTimeLocal };

let inMemoryToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function setAuthToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  inMemoryToken = clean;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (clean) {
        window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, clean);
      } else {
        window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
}

export function getAuthToken(): string | null {
  if (inMemoryToken) return inMemoryToken;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
      if (stored && stored.trim()) {
        inMemoryToken = stored.trim();
        return inMemoryToken;
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getAuthToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : `İstek başarısız oldu (${res.status}).`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export async function apiUploadFile<T>(
  url: string,
  file: File,
  extraFields?: Record<string, string>
): Promise<T> {
  const formData = new FormData();
  formData.append('file', file);
  if (extraFields) {
    for (const [k, v] of Object.entries(extraFields)) {
      if (v !== undefined && v !== null && v !== '') {
        formData.append(k, String(v));
      }
    }
  }

  const headers = new Headers();
  const token = getAuthToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: formData,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler();
    }
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : `Dosya yüklenemedi (${res.status}).`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export function isGifUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  const clean = url.trim().split('#')[0]?.split('?')[0]?.toLowerCase() || '';
  return clean.endsWith('.gif');
}

export interface ClientImageInspection {
  mimeType: string | null;
  formatLabel: 'GIF' | 'JPG' | 'PNG' | 'WEBP' | 'Bilinmiyor';
  isGif: boolean;
  isAnimated: boolean;
  frameCount: number;
}

export async function inspectClientImageFile(file: File): Promise<ClientImageInspection> {
  const buf = new Uint8Array(await file.slice(0, 6 * 1024 * 1024 + 1).arrayBuffer());
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', formatLabel: 'JPG', isGif: false, isAnimated: false, frameCount: 1 };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mimeType: 'image/png', formatLabel: 'PNG', isGif: false, isAnimated: false, frameCount: 1 };
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mimeType: 'image/webp', formatLabel: 'WEBP', isGif: false, isAnimated: false, frameCount: 1 };
  }
  if (
    buf.length >= 14 &&
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    let pos = 13;
    const packed = buf[10];
    if ((packed & 0x80) !== 0) {
      pos += 3 * (1 << ((packed & 0x07) + 1));
    }
    let frames = 0;
    const skipSubs = () => {
      while (pos < buf.length) {
        const len = buf[pos++];
        if (len === 0) return true;
        pos += len;
      }
      return false;
    };
    while (pos < buf.length) {
      const b = buf[pos++];
      if (b === 0x3b) break;
      if (b === 0x21) {
        if (pos >= buf.length) break;
        pos++;
        if (!skipSubs()) break;
      } else if (b === 0x2c) {
        if (pos + 9 > buf.length) break;
        const lp = buf[pos + 8];
        pos += 9;
        if ((lp & 0x80) !== 0) {
          pos += 3 * (1 << ((lp & 0x07) + 1));
        }
        if (pos >= buf.length) break;
        pos++;
        if (!skipSubs()) break;
        frames++;
        if (frames >= 2) {
          // Stop scanning early once animated status is confirmed
          return {
            mimeType: 'image/gif',
            formatLabel: 'GIF',
            isGif: true,
            isAnimated: true,
            frameCount: frames,
          };
        }
      } else {
        break;
      }
    }
    return {
      mimeType: 'image/gif',
      formatLabel: 'GIF',
      isGif: true,
      isAnimated: frames >= 2,
      frameCount: Math.max(1, frames),
    };
  }
  return {
    mimeType: file.type || null,
    formatLabel: 'Bilinmiyor',
    isGif: false,
    isAnimated: false,
    frameCount: 1,
  };
}

export function getClientDeviceType(): 'desktop' | 'mobile' {
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'mobile';
  }
  return 'desktop';
}

export function safeExternalUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatTL(amount: number): string {
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount) + ' TL';
}

export function formatDateTr(isoDate: string): string {
  return formatDateIstanbul(isoDate);
}

export function formatDateTimeTr(isoDate: string): string {
  return formatDateTimeIstanbul(isoDate);
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case 'online':
      return 'Çevrimiçi';
    case 'upcoming':
      return 'Yaklaşan Açılış';
    case 'closed':
      return 'Kapalı';
    case 'pending':
    case 'pending_payment':
      return 'Ödeme / Onay Bekliyor';
    case 'awaiting_approval':
      return 'Ödendi · Onay Bekliyor';
    case 'paid':
      return 'Ödendi';
    case 'failed':
      return 'Ödeme Başarısız';
    case 'active':
      return 'Aktif';
    case 'paused':
      return 'Duraklatıldı';
    case 'approved':
      return 'Onaylandı';
    case 'rejected':
      return 'Reddedildi';
    case 'cancelled':
      return 'İptal Edildi';
    case 'expired':
      return 'Süresi Doldu';
    default:
      return status;
  }
}

export const ARTWORK_PRESETS = [
  {
    label: 'Ejderha Tapınağı',
    url: '/src/assets/images/server_cover_dragon_1796015545008.jpg',
  },
  {
    label: 'Kızıl Savaşçı',
    url: '/src/assets/images/server_cover_samurai_1796015545615.jpg',
  },
  {
    label: 'Buzul Hisarı',
    url: '/src/assets/images/server_cover_ice_fortress_1796015545663.jpg',
  },
  {
    label: 'Gölge Vadisi',
    url: '/src/assets/images/server_cover_shadow_valley_1796015546163.jpg',
  },
  {
    label: 'Karanlık Kale',
    url: '/src/assets/images/hero_citadel_banner_1796015545194.jpg',
  },
  {
    label: 'Lonca Kuşatması',
    url: '/src/assets/images/ad_banner_chronicle_1796015546126.jpg',
  },
];
