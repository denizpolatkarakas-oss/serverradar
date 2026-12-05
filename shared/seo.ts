import { parseTimestampUtcMs } from './timezone.ts';

export const CANONICAL_ORIGIN = 'https://serverbul.com';
export const DEFAULT_OG_IMAGE = `${CANONICAL_ORIGIN}/src/assets/images/hero_citadel_banner_1796015545194.jpg`;
export const SITE_LOGO_URL = `${CANONICAL_ORIGIN}/favicon.svg`;

const openingDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function slugifyTr(input: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    Ç: 'c',
    ğ: 'g',
    Ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    Ö: 'o',
    ş: 's',
    Ş: 's',
    ü: 'u',
    Ü: 'u',
  };
  return (
    input
      .split('')
      .map((ch) => map[ch] ?? ch)
      .join('')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'sunucu'
  );
}

export function resolveAbsoluteSeoImageUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return DEFAULT_OG_IMAGE;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return `${CANONICAL_ORIGIN}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fall back to default brand image if invalid
  }
  return DEFAULT_OG_IMAGE;
}

export function formatSeoOpeningDate(value?: string | null): string | null {
  if (!value) return null;
  const ms = parseTimestampUtcMs(value);
  if (ms === null || !Number.isFinite(ms)) return null;
  return openingDateFormatter.format(new Date(ms));
}

function toIsoDateOrUndefined(value?: string | null): string | undefined {
  if (!value) return undefined;
  const ms = parseTimestampUtcMs(value);
  if (ms === null || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

export interface ServerSeoInput {
  name: string;
  slug?: string | null;
  server_type?: string | null;
  level_range?: string | null;
  opening_date?: string | null;
  status?: string | null;
  short_description?: string | null;
  cover_image?: string | null;
  website_url?: string | null;
  published_at?: string | null;
  listing_starts_at?: string | null;
  created_at?: string | null;
}

export interface PageSeoConfig {
  title: string;
  description: string;
  canonicalUrl?: string;
  robots: 'index, follow' | 'noindex, nofollow';
  ogType?: 'website' | 'article';
  imageUrl?: string;
  jsonLd?: Record<string, unknown> | null;
}

export function buildServerSeoMetadata(server: ServerSeoInput): {
  slug: string;
  canonicalUrl: string;
  title: string;
  description: string;
  imageUrl: string;
  openingDateText: string | null;
  jsonLd: Record<string, unknown>;
} {
  const cleanName = String(server.name || '').trim() || 'Metin2 Sunucusu';
  const rawSlug = String(server.slug || '').trim().replace(/^\/+|\/+$/g, '');
  const cleanSlug = rawSlug && !rawSlug.includes('/') ? rawSlug : slugifyTr(cleanName);
  const canonicalUrl = `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(cleanSlug)}`;

  const cleanType = String(server.server_type || '').trim();
  const typePhrase = cleanType
    ? /server/i.test(cleanType)
      ? `Metin2 ${cleanType}`
      : `Metin2 ${cleanType} Server`
    : 'Metin2 Private Server';

  const openingDateText = formatSeoOpeningDate(server.opening_date);
  const cleanLevel = String(server.level_range || '').trim();
  const cleanShortDesc = String(server.short_description || '').replace(/\s+/g, ' ').trim();

  const title = openingDateText
    ? `${cleanName} – ${typePhrase} Tanıtımı ve Açılış Tarihi | Server Bul`
    : `${cleanName} – ${typePhrase} Tanıtımı ve Özellikleri | Server Bul`;

  const detailParts: string[] = [];
  if (cleanType) detailParts.push(cleanType);
  if (cleanLevel) detailParts.push(`${cleanLevel} seviye`);
  const bracketSummary = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';

  let description = openingDateText
    ? `${cleanName}${bracketSummary} sunucu özellikleri, ${openingDateText} açılış tarihi ve güncel tanıtım bilgilerini Server Bul üzerinden inceleyin.`
    : `${cleanName}${bracketSummary} sunucu özellikleri, oyun sistemi ve güncel tanıtım bilgilerini Server Bul üzerinden inceleyin.`;

  if (description.length > 165 && cleanShortDesc && cleanShortDesc.length >= 40) {
    description = `${cleanName} (${cleanType || 'Metin2'}): ${cleanShortDesc}`.slice(0, 158).trim();
  }

  const imageUrl = resolveAbsoluteSeoImageUrl(server.cover_image);
  const datePublished =
    toIsoDateOrUndefined(server.published_at) ||
    toIsoDateOrUndefined(server.listing_starts_at) ||
    toIsoDateOrUndefined(server.created_at);

  let safeWebsite: string | undefined;
  const rawWeb = String(server.website_url || '').trim();
  if (rawWeb) {
    try {
      const parsed = new URL(rawWeb);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        safeWebsite = parsed.toString();
      }
    } catch {
      safeWebsite = undefined;
    }
  }

  const aboutEntity: Record<string, unknown> = {
    '@type': 'Thing',
    name: cleanName,
    description: cleanShortDesc || description,
  };
  if (safeWebsite) {
    aboutEntity.sameAs = safeWebsite;
  }

  const webPageEntity: Record<string, unknown> = {
    '@type': 'WebPage',
    '@id': `${canonicalUrl}#webpage`,
    url: canonicalUrl,
    name: title,
    description,
    inLanguage: 'tr',
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${CANONICAL_ORIGIN}/#website`,
      name: 'Server Bul',
      url: CANONICAL_ORIGIN,
    },
    primaryImageOfPage: {
      '@type': 'ImageObject',
      url: imageUrl,
    },
    about: aboutEntity,
  };
  if (datePublished) {
    webPageEntity.datePublished = datePublished;
  }

  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@graph': [
      webPageEntity,
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Sunucular',
            item: `${CANONICAL_ORIGIN}/sunucular`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: cleanName,
            item: canonicalUrl,
          },
        ],
      },
    ],
  };

  return {
    slug: cleanSlug,
    canonicalUrl,
    title,
    description,
    imageUrl,
    openingDateText,
    jsonLd,
  };
}

export function buildHomeJsonLd(): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${CANONICAL_ORIGIN}/#organization`,
        name: 'Server Bul',
        alternateName: 'SERVER BUL',
        url: CANONICAL_ORIGIN,
        logo: {
          '@type': 'ImageObject',
          url: SITE_LOGO_URL,
        },
        description:
          'Yeni Dünyalar. Yeni Maceralar. Türkiye Metin2 private server topluluğu için doğrulanmış sunucu rehberi, açılış takvimi ve şeffaf reklam platformu.',
      },
      {
        '@type': 'WebSite',
        '@id': `${CANONICAL_ORIGIN}/#website`,
        url: `${CANONICAL_ORIGIN}/`,
        name: 'Server Bul',
        inLanguage: 'tr',
        publisher: {
          '@id': `${CANONICAL_ORIGIN}/#organization`,
        },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${CANONICAL_ORIGIN}/sunucular?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };
}

export function buildDirectoryJsonLd(
  servers: Array<{ name: string; slug: string }>
): Record<string, unknown> {
  const itemListElement = servers
    .filter((s) => Boolean(s.slug && s.name))
    .slice(0, 50)
    .map((s, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: String(s.name).trim(),
      url: `${CANONICAL_ORIGIN}/sunucular/${encodeURIComponent(String(s.slug).trim())}`,
    }));

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${CANONICAL_ORIGIN}/sunucular#webpage`,
        url: `${CANONICAL_ORIGIN}/sunucular`,
        name: 'Sunucu Rehberi – Server Bul Metin2 Private Server Listesi',
        description:
          'Metin2 private serverları türüne, açılış tarihine ve durumuna göre filtreleyin, en yeni ve popüler sunucuları keşfedin.',
        inLanguage: 'tr',
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${CANONICAL_ORIGIN}/#website`,
          name: 'Server Bul',
          url: CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'ItemList',
        name: 'Güncel Metin2 Private Server Listesi',
        numberOfItems: itemListElement.length,
        itemListElement,
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'Sunucular',
            item: `${CANONICAL_ORIGIN}/sunucular`,
          },
        ],
      },
    ],
  };
}

export function buildWebPageJsonLd(opts: {
  path: string;
  title: string;
  description: string;
  breadcrumbLabel: string;
}): Record<string, unknown> {
  const cleanPath = opts.path.startsWith('/') ? opts.path : `/${opts.path}`;
  const canonicalUrl = `${CANONICAL_ORIGIN}${cleanPath}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: opts.title,
        description: opts.description,
        inLanguage: 'tr',
        isPartOf: {
          '@type': 'WebSite',
          '@id': `${CANONICAL_ORIGIN}/#website`,
          name: 'Server Bul',
          url: CANONICAL_ORIGIN,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Ana Sayfa',
            item: `${CANONICAL_ORIGIN}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: opts.breadcrumbLabel,
            item: canonicalUrl,
          },
        ],
      },
    ],
  };
}
