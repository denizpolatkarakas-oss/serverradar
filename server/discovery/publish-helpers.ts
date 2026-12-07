import { parseIstanbulInputToUtcIso } from '../../shared/timezone.ts';
import { sanitizeSafeUrl, slugifyTr } from '../auth.ts';
import { normalizeServerName } from './dedupe.ts';
import { canonicalDomainFromUrl } from './security.ts';
import type { DiscoveryCandidate } from './types.ts';

export const DEFAULT_DISCOVERY_COVER_IMAGE =
  '/src/assets/images/server_cover_dragon_1796015545008.jpg';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidString(value: unknown): boolean {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function firstNonEmpty(...values: Array<string | null | undefined>): string {
  for (const val of values) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return '';
}

export function sanitizeDiscoveryLogError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/https?:\/\/[^\s'"]+/gi, '[URL]')
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[KEY]')
    .replace(/gsk_[0-9A-Za-z_-]{10,}/g, '[KEY]')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[KEY]');
}

export interface PublishCategoryRow {
  id: number;
  name: string;
}

export interface ExistingServerSummary {
  id: number;
  name: string;
  slug: string;
  website_url: string;
  listing_status?: string | null;
}

export type CandidatePublishOverrides = Partial<{
  server_name: string;
  server_type: string;
  max_level: string;
  opening_date: string;
  description: string;
  website_url: string;
  discord_url: string;
  logo_url: string;
  status: 'online' | 'upcoming' | 'closed';
  is_featured: boolean;
}>;

export interface PreparedCandidatePublish {
  name: string;
  serverType: string;
  levelRange: string;
  rawOpenDate: string | null;
  openingDateIso: string;
  description: string;
  shortDesc: string;
  websiteUrl: string;
  discordUrl: string;
  coverImage: string;
  status: 'online' | 'upcoming' | 'closed';
  isFeatured: boolean;
  categoryId: number | null;
  candidateDiscordUrl: string | null;
  candidateLogoUrl: string | null;
}

export function matchPublishCategoryId(
  serverType: string,
  categories: PublishCategoryRow[]
): number | null {
  const lower = serverType.toLowerCase();
  const exact = categories.find((c) => c.name.trim().toLowerCase() === lower);
  if (exact) return Number(exact.id);

  const partial = categories.find((c) => {
    const cname = c.name.trim().toLowerCase();
    return cname.length > 0 && lower.includes(cname);
  });
  return partial ? Number(partial.id) : null;
}

export function findDuplicatePublishedServer(
  name: string,
  websiteUrl: string,
  existingServers: ExistingServerSummary[]
): ExistingServerSummary | null {
  const incomingDomain = canonicalDomainFromUrl(websiteUrl);
  const incomingNormName = normalizeServerName(name);

  for (const srv of existingServers) {
    if (srv.listing_status === 'expired') continue;
    const srvDomain = canonicalDomainFromUrl(srv.website_url);
    if (incomingDomain && srvDomain && incomingDomain === srvDomain) {
      return srv;
    }
    const srvNormName = normalizeServerName(srv.name);
    if (incomingNormName.length >= 3 && srvNormName.length >= 3 && incomingNormName === srvNormName) {
      return srv;
    }
  }
  return null;
}

export function allocateUniquePublishSlug(
  name: string,
  usedSlugs: Set<string>,
  candidateId?: number
): string {
  const baseSlug = slugifyTr(name);
  if (!usedSlugs.has(baseSlug)) {
    usedSlugs.add(baseSlug);
    return baseSlug;
  }
  for (let i = 2; i <= 100; i += 1) {
    const candidate = `${baseSlug}-${i}`;
    if (!usedSlugs.has(candidate)) {
      usedSlugs.add(candidate);
      return candidate;
    }
  }
  const suffix = candidateId ? `${candidateId}-${Date.now().toString(36)}` : Date.now().toString(36);
  const fallback = `${baseSlug.slice(0, 56)}-${suffix}`;
  usedSlugs.add(fallback);
  return fallback;
}

export function prepareCandidatePublishData(
  cand: DiscoveryCandidate,
  overrides: CandidatePublishOverrides | undefined,
  categories: PublishCategoryRow[]
): PreparedCandidatePublish {
  const name = firstNonEmpty(overrides?.server_name, cand.server_name);
  if (name.length < 2) {
    throw new Error('Yayınlamak için sunucu adı en az 2 karakter olmalıdır.');
  }

  const serverType = firstNonEmpty(
    overrides?.server_type,
    cand.server_type,
    Array.isArray(cand.server_tags) ? cand.server_tags[0] : undefined,
    'Emek'
  );
  const levelRange = firstNonEmpty(overrides?.max_level, cand.max_level, '1-105');
  const rawOpenDate = firstNonEmpty(overrides?.opening_date, cand.opening_date) || null;
  const openingDateIso =
    parseIstanbulInputToUtcIso(rawOpenDate, cand.opening_time) || new Date().toISOString();

  const description =
    firstNonEmpty(overrides?.description, cand.description) ||
    `${name} Metin2 sunucusu otonom keşif sistemi üzerinden doğrulanarak eklenmiştir.`;
  const shortDesc = description.slice(0, 180);

  const rawWebsiteUrl = firstNonEmpty(
    overrides?.website_url,
    cand.website_url,
    cand.promotion_url
  );
  if (!rawWebsiteUrl) {
    throw new Error('Yayınlamak için geçerli bir web sitesi veya tanıtım bağlantısı gereklidir.');
  }
  const websiteUrl = sanitizeSafeUrl(rawWebsiteUrl, false);
  if (!websiteUrl) {
    throw new Error('Web sitesi adresi geçerli bir http/https bağlantısı olmalıdır.');
  }

  const rawDiscordUrl = firstNonEmpty(overrides?.discord_url, cand.discord_url);
  const safeDiscordUrl = rawDiscordUrl ? sanitizeSafeUrl(rawDiscordUrl, false) : null;
  const discordUrl = safeDiscordUrl || 'https://discord.com';

  const rawLogoUrl = firstNonEmpty(overrides?.logo_url, cand.logo_url);
  const safeLogoUrl = rawLogoUrl ? sanitizeSafeUrl(rawLogoUrl, true) : null;
  const coverImage = safeLogoUrl || DEFAULT_DISCOVERY_COVER_IMAGE;

  let status: 'online' | 'upcoming' | 'closed' = overrides?.status ?? 'upcoming';
  if (!overrides?.status && rawOpenDate) {
    const openMs = new Date(openingDateIso).getTime();
    if (Number.isFinite(openMs)) {
      status = openMs > Date.now() ? 'upcoming' : 'online';
    }
  }

  const categoryId = matchPublishCategoryId(serverType, categories);

  return {
    name,
    serverType,
    levelRange,
    rawOpenDate,
    openingDateIso,
    description,
    shortDesc,
    websiteUrl,
    discordUrl,
    coverImage,
    status,
    isFeatured: Boolean(overrides?.is_featured),
    categoryId,
    candidateDiscordUrl: safeDiscordUrl || (rawDiscordUrl ? null : cand.discord_url),
    candidateLogoUrl: safeLogoUrl || (rawLogoUrl ? null : cand.logo_url),
  };
}
