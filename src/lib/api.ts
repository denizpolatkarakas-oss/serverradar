let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      typeof data?.error === 'string'
        ? data.error
        : `İstek başarısız oldu (${res.status}).`;
    throw new Error(errMsg);
  }
  return data as T;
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
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

export function formatDateTimeTr(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case 'online':
      return 'Çevrimiçi';
    case 'upcoming':
      return 'Yaklaşan Açılış';
    case 'closed':
      return 'Kapalı';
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
