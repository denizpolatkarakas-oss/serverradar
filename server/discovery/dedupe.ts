import { canonicalDomainFromUrl } from './security.ts';
import type {
  DiscoveryCandidate,
  DiscoveryDuplicateWarning,
  DiscoveryFieldConflict,
  ExtractedCandidateSignal,
} from './types.ts';

function asciiFoldTr(name: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    ş: 's',
    ü: 'u',
    Ç: 'c',
    Ğ: 'g',
    Ö: 'o',
    Ş: 's',
    Ü: 'u',
  };
  return name
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .toLowerCase();
}

export function normalizeServerName(name: string): string {
  return asciiFoldTr(name)
    .replace(/\b\d{1,3}\s*[-–]\s*\d{2,3}\b/g, ' ')
    .replace(
      /\b(metin2|mt2|pvp|pvm|serveri?|sunucusu|sunucu|online|global|official|remastered|orta|zor|kolay|emek|farm|wslik|ws'lik|oldschool|yeni|sezon|season)\b/gi,
      ' '
    )
    .replace(/[^a-z0-9]/g, '');
}

export function extractServerRootToken(name: string): string {
  let norm = normalizeServerName(name);
  if (norm.length >= 8 && norm.startsWith('metin2')) {
    norm = norm.slice(6);
  } else if (norm.length >= 5 && norm.startsWith('mt2')) {
    norm = norm.slice(3);
  } else if (norm.length >= 5 && norm.startsWith('m2')) {
    norm = norm.slice(2);
  }
  if (norm.length >= 8 && norm.endsWith('metin2')) {
    norm = norm.slice(0, -6);
  } else if (norm.length >= 5 && norm.endsWith('mt2')) {
    norm = norm.slice(0, -3);
  } else if (norm.length >= 4 && norm.endsWith('2')) {
    norm = norm.slice(0, -1);
  }
  return norm;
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
  const rootToken = extractServerRootToken(incoming.server_name);
  const incomingDomain = canonicalDomainFromUrl(incoming.website_url);
  const incomingDiscordCode = extractDiscordCodeFromUrl(incoming.discord_url);

  let exactCandidate: DiscoveryCandidate | null = null;
  let exactMatchReason: string | null = null;
  const suspectWarnings: DiscoveryDuplicateWarning[] = [];

  for (const cand of existingCandidates) {
    const candNorm = cand.normalized_name || normalizeServerName(cand.server_name);
    const candRoot = extractServerRootToken(cand.server_name);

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
    if (normName && candNorm && normName === candNorm) {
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
          reason: `Aynı sunucu adı ancak farklı açılış tarihi (${cand.opening_date} vs ${incoming.opening_date})`,
          similarity: 0.95,
        });
      }
    } else if (rootToken.length >= 4 && candRoot.length >= 4 && rootToken === candRoot) {
      // Root matches (e.g., LucasMetin2 vs Lucas2, DejaVu vs Dejavu2):
      // Only auto-merge if opening dates ALSO confirm or domain root matches; otherwise warn admin
      const sameDate =
        Boolean(incoming.opening_date) &&
        Boolean(cand.opening_date) &&
        incoming.opening_date === cand.opening_date;
      if (sameDate) {
        exactCandidate = cand;
        exactMatchReason = `Aynı kök isim (${rootToken}) ve aynı açılış tarihi (${incoming.opening_date})`;
        break;
      } else {
        suspectWarnings.push({
          candidate_id: cand.id,
          matched_name: cand.server_name,
          reason: `Aynı kök isim ("${rootToken}") — olası mükerrer (otomatik birleştirilmedi)`,
          similarity: 0.92,
        });
      }
    } else if (normName.length >= 4 && candNorm.length >= 4) {
      const sim = diceSimilarity(normName, candNorm);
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
    const srvRoot = extractServerRootToken(srv.name);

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
    } else if (rootToken.length >= 4 && srvRoot.length >= 4 && rootToken === srvRoot) {
      suspectWarnings.push({
        published_server_id: srv.id,
        matched_name: srv.name,
        reason: `Yayındaki "${srv.name}" sunucusuyla kök isim benzerliği`,
        similarity: 0.9,
      });
    }
  }

  return {
    exactCandidate,
    exactMatchReason,
    suspectWarnings: suspectWarnings.slice(0, 5),
    alreadyPublishedServer,
  };
}

export function detectDuplicateWarningsAmongCandidates(
  target: DiscoveryCandidate,
  allCandidates: DiscoveryCandidate[],
  publishedServers: Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>
): DiscoveryDuplicateWarning[] {
  const others = allCandidates.filter((c) => c.id !== target.id);
  const result = findCandidateMatches(
    {
      server_name: target.server_name,
      website_url: target.website_url,
      promotion_url: target.promotion_url,
      discord_url: target.discord_url,
      opening_date: target.opening_date,
      opening_time: target.opening_time,
      opening_date_confirmed: target.opening_date_confirmed,
      server_tags: target.server_tags,
      max_level: target.max_level,
      features: target.features,
      description: target.description,
      logo_url: target.logo_url,
      source_url: target.promotion_url || target.website_url || '',
    },
    others,
    publishedServers
  );

  const warnings: DiscoveryDuplicateWarning[] = [...result.suspectWarnings];
  if (result.exactCandidate) {
    warnings.unshift({
      candidate_id: result.exactCandidate.id,
      matched_name: result.exactCandidate.server_name,
      reason: result.exactMatchReason || 'Güçlü mükerrer eşleşmesi',
      similarity: 1,
    });
  }
  const deduped: DiscoveryDuplicateWarning[] = [];
  const seenKey = new Set<string>();
  for (const w of warnings) {
    const key = `${w.candidate_id || ''}:${w.published_server_id || ''}:${w.matched_name}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    deduped.push(w);
  }
  return deduped.slice(0, 5);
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
