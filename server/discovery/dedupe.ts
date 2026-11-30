import { canonicalDomainFromUrl } from './security.ts';
import type {
  DiscoveryCandidate,
  DiscoveryDuplicateWarning,
  DiscoveryFieldConflict,
  ExtractedCandidateSignal,
} from './types.ts';

export function normalizeServerName(name: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
  };
  return name
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .toLowerCase()
    .replace(/\b(metin2|mt2|pvp|server|sunucu|online|global|official|remastered)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

export function extractDiscordCodeFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.match(/(?:discord\.gg|discord\.com\/invite)\/([A-Za-z0-9-]{3,32})/i);
  return m?.[1] ? m[1].toLowerCase() : null;
}

export function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      intersection += 1;
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

export interface DedupeMatchResult {
  exactCandidate: DiscoveryCandidate | null;
  exactMatchReason: string | null;
  suspectWarnings: DiscoveryDuplicateWarning[];
  alreadyPublishedServer: { id: number; name: string; slug: string } | null;
}

export function findCandidateMatches(
  incoming: ExtractedCandidateSignal,
  existingCandidates: DiscoveryCandidate[],
  publishedServers: Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>
): DedupeMatchResult {
  const normName = normalizeServerName(incoming.server_name);
  const incomingDomain = canonicalDomainFromUrl(incoming.website_url);
  const incomingDiscordCode = extractDiscordCodeFromUrl(incoming.discord_url);

  let exactCandidate: DiscoveryCandidate | null = null;
  let exactMatchReason: string | null = null;
  const suspectWarnings: DiscoveryDuplicateWarning[] = [];

  for (const cand of existingCandidates) {
    if (incomingDomain && cand.canonical_domain && incomingDomain === cand.canonical_domain) {
      exactCandidate = cand;
      exactMatchReason = `Aynı ana domain (${incomingDomain})`;
      break;
    }
    if (
      incomingDiscordCode &&
      cand.discord_invite_code &&
      incomingDiscordCode === cand.discord_invite_code
    ) {
      exactCandidate = cand;
      exactMatchReason = `Aynı Discord daveti (${incomingDiscordCode})`;
      break;
    }
    if (incoming.promotion_url && cand.promotion_url && incoming.promotion_url === cand.promotion_url) {
      exactCandidate = cand;
      exactMatchReason = 'Aynı tanıtım sayfası URL';
      break;
    }
    if (normName && cand.normalized_name && normName === cand.normalized_name) {
      // Exact normalized name matches if dates are compatible or one is missing
      const bothHaveDifferentDates =
        Boolean(incoming.opening_date) &&
        Boolean(cand.opening_date) &&
        incoming.opening_date !== cand.opening_date;
      if (!bothHaveDifferentDates) {
        exactCandidate = cand;
        exactMatchReason = `Aynı normalize sunucu adı (${normName})`;
        break;
      } else {
        suspectWarnings.push({
          candidate_id: cand.id,
          matched_name: cand.server_name,
          reason: `Benzer isim ancak farklı açılış tarihi (${cand.opening_date} vs ${incoming.opening_date})`,
          similarity: 0.95,
        });
      }
    } else if (normName.length >= 4 && cand.normalized_name.length >= 4) {
      const sim = diceSimilarity(normName, cand.normalized_name);
      if (sim >= 0.78) {
        suspectWarnings.push({
          candidate_id: cand.id,
          matched_name: cand.server_name,
          reason: `Yüksek isim benzerliği (%${Math.round(sim * 100)})`,
          similarity: Number(sim.toFixed(2)),
        });
      }
    }
  }

  let alreadyPublishedServer: { id: number; name: string; slug: string } | null = null;
  for (const srv of publishedServers) {
    const srvDom = canonicalDomainFromUrl(srv.website_url);
    const srvDiscord = extractDiscordCodeFromUrl(srv.discord_url);
    const srvNorm = normalizeServerName(srv.name);

    if (
      (incomingDomain && srvDom && incomingDomain === srvDom) ||
      (incomingDiscordCode && srvDiscord && incomingDiscordCode === srvDiscord) ||
      (normName && srvNorm && normName === srvNorm)
    ) {
      alreadyPublishedServer = { id: srv.id, name: srv.name, slug: srv.slug };
      suspectWarnings.push({
        published_server_id: srv.id,
        matched_name: srv.name,
        reason: 'Yayındaki sunucular listesiyle eşleşiyor',
        similarity: 1,
      });
      break;
    }
  }

  return {
    exactCandidate,
    exactMatchReason,
    suspectWarnings: suspectWarnings.slice(0, 5),
    alreadyPublishedServer,
  };
}

export function detectAndMergeConflicts(
  existing: DiscoveryCandidate,
  incoming: ExtractedCandidateSignal,
  sourceName: string
): DiscoveryFieldConflict[] {
  const conflicts: DiscoveryFieldConflict[] = [...(existing.conflicts || [])];

  const recordConflict = (
    field: DiscoveryFieldConflict['field'],
    existingVal: string | null | undefined,
    incomingVal: string | null | undefined,
    existingSourceUrl: string
  ) => {
    const a = (existingVal || '').trim();
    const b = (incomingVal || '').trim();
    if (!a || !b || a.toLowerCase() === b.toLowerCase()) return;

    const existingConflict = conflicts.find((c) => c.field === field);
    if (existingConflict) {
      if (!existingConflict.values.some((v) => v.value.toLowerCase() === b.toLowerCase())) {
        existingConflict.values.push({
          value: b,
          source_url: incoming.source_url,
          source_name: sourceName,
        });
      }
    } else {
      conflicts.push({
        field,
        values: [
          {
            value: a,
            source_url: existingSourceUrl,
            source_name: 'Önceki Kaynak',
          },
          {
            value: b,
            source_url: incoming.source_url,
            source_name: sourceName,
          },
        ],
      });
    }
  };

  const prevSrcUrl = existing.promotion_url || existing.website_url || 'Bilinmeyen Kaynak';
  recordConflict('opening_date', existing.opening_date, incoming.opening_date, prevSrcUrl);
  recordConflict('opening_time', existing.opening_time, incoming.opening_time, prevSrcUrl);
  recordConflict('website_url', existing.website_url, incoming.website_url, prevSrcUrl);
  recordConflict('discord_url', existing.discord_url, incoming.discord_url, prevSrcUrl);
  recordConflict('max_level', existing.max_level, incoming.max_level, prevSrcUrl);

  return conflicts;
}
