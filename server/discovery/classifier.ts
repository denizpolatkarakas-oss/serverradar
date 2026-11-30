import { canonicalDomainFromUrl } from './security.ts';
import type {
  DiscoveryCandidateKind,
  DiscoveryCandidateSource,
  DiscoveryConfidenceTier,
  DiscoveryFieldConflict,
  DiscoveryOpeningStatus,
  DiscoveryVerificationStatus,
} from './types.ts';

const TRT_OFFSET_MS = 3 * 60 * 60 * 1000;

const NON_SERVER_PATTERNS: Array<{ reason: string; pattern: RegExp }> = [
  {
    reason: 'Metin2 rehber, görev veya wiki anlatımı tespit edildi',
    pattern:
      /\b(rehber|rehberi|görev(?:leri|i)?|gorev(?:leri|i)?|nasıl yapılır|nasil yapilir|kılavuz|klavuz|nereden düşer|nereden duser|drop listesi|efsun oranları|başlangıç rehberi|oyun rehberi|wiki|sözlük|sozluk|taktik|taktikleri|level kasma|yang kasma)\b/i,
  },
  {
    reason: 'Server files, script, panel veya teknik geliştirici aracı tespit edildi',
    pattern:
      /\b(server\s*files|files\s*satılık|files\s*paylaşım|altyapı\s*files|source\s*dosyaları|martysama|dump_proto|autopatcher|oto\s*patcher|panel\s*script|web\s*panel|admin\s*panel|c\+\+\s*sistem|python\s*quest|quest\s*yazım|pack\s*açıcı|freebsd\s*kurulum|mysql\s*hata|warez|hile|botu|efsun\s*botu|balık\s*botu)\b/i,
  },
  {
    reason: 'Kostüm, eşya, harita veya grafik paket tanıtımı tespit edildi',
    pattern:
      /\b(kostüm\s*set|kostum\s*set|zırh\s*seti|silah\s*seti|binek\s*paketi|pet\s*paketi|3d\s*model|map\s*tasarım|obje\s*paketi|ui\s*tasarım|logo\s*psd|index\s*tasarım)\b/i,
  },
  {
    reason: 'Haber, yama notu veya sunucu açılışı dışı blog içeriği tespit edildi',
    pattern:
      /\b(yama\s*notları|patch\s*notes|bakım\s*çalışması|resmi\s*tr\s*güncelleme|metin2\s*nedir|tarihçesi|nesne\s*market\s*indirimi|haberleri)\b/i,
  },
];

const SERVER_TITLE_REJECT_REGEX =
  /^(rehber|görevler|server files|files|panel|script|kostüm|pack|haber|blog|wiki|duyuru|metin2 nedir|efsun|hile|bot)\b/i;

const REGISTRATION_OR_DOWNLOAD_REGEX =
  /\b(kayıt\s*ol|kayit\s*ol|üye\s*ol|oyunu\s*indir|pack\s*indir|full\s*client|hemen\s*indir|hemen\s*oyna|açılış|acilis|açılıyor|aciliyor|lonca\s*turnuva|ödül|odul|nesne\s*market|legal\s*satış)\b/i;

const GUIDE_OR_TECH_HOSTS = new Set([
  'github.com',
  'gist.github.com',
  'gitlab.com',
  'bitbucket.org',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'tr-wiki.metin2.gameforge.com',
  'board.tr.metin2.gameforge.com',
  'gameforge.com',
]);

export interface ServerEvidenceEvaluation {
  is_real_server: boolean;
  candidate_kind: DiscoveryCandidateKind;
  non_server_reason: string | null;
  evidence_flags: string[];
}

export function evaluateRealServerEvidence(input: {
  server_name: string;
  observed_title?: string | null;
  website_url?: string | null;
  promotion_url?: string | null;
  discord_url?: string | null;
  opening_date?: string | null;
  max_level?: string | null;
  server_tags?: string[];
  description?: string | null;
  source_url?: string | null;
  has_registration_or_download?: boolean;
}): ServerEvidenceEvaluation {
  const name = (input.server_name || '').trim();
  const title = (input.observed_title || '').trim();
  const desc = (input.description || '').trim();
  const combined = `${name} ${title} ${desc}`;
  const lowerCombined = combined.toLowerCase();

  const evidence_flags: string[] = [];
  const webDomain = canonicalDomainFromUrl(input.website_url);
  if (input.website_url && webDomain && !GUIDE_OR_TECH_HOSTS.has(webDomain)) {
    evidence_flags.push('official_website');
  }
  if (input.discord_url && /discord\.(?:gg|com\/invite)\//i.test(input.discord_url)) {
    evidence_flags.push('discord_invite');
  }
  if (input.promotion_url) {
    evidence_flags.push('promotion_page');
  }
  if (input.has_registration_or_download || REGISTRATION_OR_DOWNLOAD_REGEX.test(combined)) {
    evidence_flags.push('registration_or_launch_signals');
  }
  if (input.opening_date) {
    evidence_flags.push('opening_date');
  }
  if (input.max_level) {
    evidence_flags.push('level_range');
  }
  const hasSpecificTag = (input.server_tags || []).some((t) => t && t !== 'Diğer');
  if (hasSpecificTag) {
    evidence_flags.push('server_type');
  }

  // Check explicit non-server red flags first
  let matchedNonServerReason: string | null = null;
  if (SERVER_TITLE_REJECT_REGEX.test(name) || SERVER_TITLE_REJECT_REGEX.test(title)) {
    matchedNonServerReason = 'Başlık doğrudan rehber, files, script veya içerik paketi niteliğinde';
  }
  if (!matchedNonServerReason) {
    for (const rule of NON_SERVER_PATTERNS) {
      if (rule.pattern.test(`${name} ${title}`)) {
        matchedNonServerReason = rule.reason;
        break;
      }
      if (rule.pattern.test(desc)) {
        // Description mentions guide/files/costumes; only allow if strong independent server proof exists
        const hasStrongServerProof =
          evidence_flags.includes('official_website') &&
          (evidence_flags.includes('opening_date') ||
            evidence_flags.includes('discord_invite') ||
            evidence_flags.includes('level_range'));
        if (!hasStrongServerProof) {
          matchedNonServerReason = rule.reason;
          break;
        }
      }
    }
  }

  // Also reject tech/repo URLs posing as server website
  if (!matchedNonServerReason && webDomain && GUIDE_OR_TECH_HOSTS.has(webDomain)) {
    matchedNonServerReason = `Resmi sunucu sitesi yerine teknik/rehber alanı (${webDomain}) tespit edildi`;
  }

  // Also reject overly long sentence-like titles typical of blog articles
  if (!matchedNonServerReason && name.split(/\s+/).length >= 6 && !/\b(mt2|2)\b/i.test(name)) {
    matchedNonServerReason = 'Sunucu adı yerine makale/rehber cümle başlığı tespit edildi';
  }

  // Reject generic Metin2 news/blog phrasing
  if (
    !matchedNonServerReason &&
    /(?:metin2|pvp)\s+(?:nedir|tarih|rehberi|güncelleme|yama|nasıl oynanır)/i.test(lowerCombined)
  ) {
    matchedNonServerReason = 'Genel Metin2 bilgilendirme veya haber içeriği tespit edildi';
  }

  if (matchedNonServerReason) {
    return {
      is_real_server: false,
      candidate_kind: 'non_server',
      non_server_reason: matchedNonServerReason,
      evidence_flags,
    };
  }

  // Must have verifiable server evidence beyond simply mentioning "Metin2" or "PvP"
  const concreteEvidenceCount =
    (evidence_flags.includes('official_website') ? 2 : 0) +
    (evidence_flags.includes('discord_invite') ? 2 : 0) +
    (evidence_flags.includes('opening_date') ? 1 : 0) +
    (evidence_flags.includes('level_range') ? 1 : 0) +
    (evidence_flags.includes('registration_or_launch_signals') ? 1 : 0) +
    (evidence_flags.includes('server_type') ? 1 : 0) +
    (evidence_flags.includes('promotion_page') ? 1 : 0);

  const hasConcreteAnchor =
    evidence_flags.includes('official_website') ||
    evidence_flags.includes('discord_invite') ||
    evidence_flags.includes('opening_date') ||
    (evidence_flags.includes('promotion_page') &&
      (evidence_flags.includes('level_range') ||
        evidence_flags.includes('registration_or_launch_signals')));

  if (!hasConcreteAnchor || concreteEvidenceCount < 2) {
    return {
      is_real_server: false,
      candidate_kind: 'non_server',
      non_server_reason:
        'Gerçek Metin2 sunucusuna dair yeterli doğrulanabilir kanıt (resmi site, Discord, açılış tarihi veya seviye/kayıt bilgisi) bulunamadı',
      evidence_flags,
    };
  }

  if (
    !evidence_flags.includes('official_website') &&
    !evidence_flags.includes('discord_invite') &&
    concreteEvidenceCount < 3
  ) {
    return {
      is_real_server: true,
      candidate_kind: 'uncertain',
      non_server_reason: null,
      evidence_flags,
    };
  }

  return {
    is_real_server: true,
    candidate_kind: 'real_server',
    non_server_reason: null,
    evidence_flags,
  };
}

export function getTrtNowParts(nowMs = Date.now()): { date: string; time: string } {
  const trtDate = new Date(nowMs + TRT_OFFSET_MS);
  const y = trtDate.getUTCFullYear();
  const m = String(trtDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(trtDate.getUTCDate()).padStart(2, '0');
  const hh = String(trtDate.getUTCHours()).padStart(2, '0');
  const mm = String(trtDate.getUTCMinutes()).padStart(2, '0');
  return {
    date: `${y}-${m}-${d}`,
    time: `${hh}:${mm}`,
  };
}

export function classifyOpeningStatusTrt(input: {
  opening_date: string | null | undefined;
  opening_time?: string | null;
  conflicts?: DiscoveryFieldConflict[];
  nowMs?: number;
}): DiscoveryOpeningStatus {
  const hasDateConflict = (input.conflicts || []).some((c) => c.field === 'opening_date');
  if (hasDateConflict) {
    return 'date_conflict';
  }

  const rawDate = (input.opening_date || '').trim();
  if (!rawDate || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    return 'unknown';
  }

  const trt = getTrtNowParts(input.nowMs);
  if (rawDate > trt.date) {
    return 'upcoming';
  }
  if (rawDate < trt.date) {
    return 'past_opened';
  }

  // rawDate === trt.date
  const rawTime = (input.opening_time || '').trim();
  if (/^\d{2}:\d{2}$/.test(rawTime) && trt.time >= rawTime) {
    return 'opened';
  }
  return 'opening_today';
}

export function computeIndependentSourceCount(
  sources: DiscoveryCandidateSource[] | undefined,
  fallbackCount = 1
): number {
  if (!sources || sources.length === 0) {
    return Math.max(1, fallbackCount);
  }
  const seenKeys = new Set<string>();
  const seenFingerprints = new Set<string>();

  for (const s of sources) {
    const dom = canonicalDomainFromUrl(s.source_url) || s.source_name.toLowerCase().trim() || 'unknown';
    const ed = (s.extracted_data || {}) as Record<string, unknown>;
    const fp =
      typeof ed.content_fingerprint === 'string' && ed.content_fingerprint
        ? ed.content_fingerprint
        : [
            String(ed.server_name || '').toLowerCase().trim(),
            String(ed.opening_date || '').trim(),
            canonicalDomainFromUrl(typeof ed.website_url === 'string' ? ed.website_url : null) || '',
            String(ed.max_level || '').trim(),
          ].join('|');

    // If two different directory domains copied the exact same payload fingerprint,
    // only count distinct non-empty fingerprints once when domains mirror each other;
    // independent sources have either unique domains with their own details or distinct corroboration.
    if (fp && fp !== '|||' && seenFingerprints.has(fp) && seenKeys.size >= 1) {
      // Check if this source adds any distinct detail vs previous sources
      const hasDistinctDetail =
        Boolean(ed.discord_url) || Boolean(ed.opening_time) || Boolean(ed.description);
      if (!hasDistinctDetail) continue;
    }
    if (fp && fp !== '|||') seenFingerprints.add(fp);
    seenKeys.add(dom);
  }

  return Math.max(1, seenKeys.size);
}

export function getConfidenceTier(score: number): DiscoveryConfidenceTier {
  if (score >= 85) return 'strong';
  if (score >= 65) return 'high';
  if (score >= 40) return 'review';
  return 'low';
}

export function computeConfidenceScoreV2(input: {
  sourceReliability: number;
  serverName: string;
  websiteUrl: string | null;
  websiteReachable: boolean;
  promotionUrl: string | null;
  openingDate: string | null;
  openingDateConfirmed: boolean;
  discordUrl: string | null;
  maxLevel: string | null;
  serverTags: string[];
  independentSourceCount: number;
  conflictsCount: number;
  duplicateRiskCount: number;
  isRealServer: boolean;
  hasRegistrationOrDownload?: boolean;
}): {
  score: number;
  confidenceTier: DiscoveryConfidenceTier;
  verificationStatus: DiscoveryVerificationStatus;
} {
  let score = 0;

  // 1. Official website verification (0-22 pts)
  const webDomain = canonicalDomainFromUrl(input.websiteUrl);
  if (input.websiteUrl && input.websiteReachable) {
    score += 22;
  } else if (input.websiteUrl && webDomain && !GUIDE_OR_TECH_HOSTS.has(webDomain)) {
    score += 11;
  }

  // 2. Discord verification (0-14 pts)
  if (input.discordUrl) {
    score += 12;
    if (input.websiteUrl) score += 2;
  }

  // 3. Dedicated promotion / registration / download evidence (0-12 pts)
  if (input.promotionUrl && input.hasRegistrationOrDownload) {
    score += 12;
  } else if (input.promotionUrl || input.hasRegistrationOrDownload) {
    score += 9;
  }

  // 4. Opening date consistency across independent sources (0-16 pts)
  const hasOpeningDate = Boolean(input.openingDate);
  if (input.conflictsCount === 0) {
    if (input.openingDateConfirmed && input.independentSourceCount >= 2) {
      score += 16;
    } else if (input.openingDateConfirmed) {
      score += 11;
    } else if (hasOpeningDate && input.independentSourceCount >= 2) {
      score += 10;
    } else if (hasOpeningDate) {
      score += 6;
    }
  }

  // 5. Server name and domain consistency (0-10 pts)
  const cleanNameToken = input.serverName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(?:metin2|mt2)$/i, '');
  if (webDomain && cleanNameToken.length >= 3 && webDomain.replace(/[^a-z0-9]/g, '').includes(cleanNameToken)) {
    score += 10;
  } else if (webDomain) {
    score += 4;
  }

  // 6. Server type & level specs (0-10 pts)
  if (input.maxLevel) score += 5;
  if (input.serverTags.some((t) => t && t !== 'Diğer')) score += 5;

  // 7. Source quality & independence (0-16 pts)
  score += Math.round(Math.min(Math.max(input.sourceReliability, 0), 100) * 0.1);
  if (input.independentSourceCount >= 3) {
    score += 6;
  } else if (input.independentSourceCount === 2) {
    score += 4;
  }

  // 8. Penalties
  if (input.conflictsCount > 0) {
    score -= Math.min(input.conflictsCount * 15, 30);
  }
  if (input.duplicateRiskCount > 0) {
    score -= Math.min(input.duplicateRiskCount * 6, 12);
  }

  let bounded = Math.max(0, Math.min(100, score));

  // Hard rules:
  // - Non-server content cannot exceed 25
  // - Conflicted records can NEVER be strong/high verified (cap <= 64)
  if (!input.isRealServer) {
    bounded = Math.min(bounded, 25);
  }
  if (input.conflictsCount > 0) {
    bounded = Math.min(bounded, 64);
  }

  const confidenceTier = getConfidenceTier(bounded);

  let verificationStatus: DiscoveryVerificationStatus = 'unverified';
  if (input.conflictsCount > 0) {
    verificationStatus = 'conflicted';
  } else if (
    input.isRealServer &&
    bounded >= 65 &&
    (input.websiteReachable || input.independentSourceCount >= 2) &&
    (hasOpeningDate || Boolean(input.discordUrl))
  ) {
    verificationStatus = 'verified';
  } else if (bounded >= 40 && input.isRealServer) {
    verificationStatus = 'partial';
  }

  return { score: bounded, confidenceTier, verificationStatus };
}

export function deriveCandidateV2Fallback(
  cand: {
    server_name: string;
    website_url: string | null;
    promotion_url: string | null;
    discord_url: string | null;
    opening_date: string | null;
    opening_time: string | null;
    opening_date_confirmed: boolean;
    server_tags: string[];
    max_level: string | null;
    description: string | null;
    confidence_score: number;
    verification_status: DiscoveryVerificationStatus;
    conflicts: DiscoveryFieldConflict[];
    source_count: number;
    confidence_tier?: DiscoveryConfidenceTier | null;
    is_real_server?: boolean | null;
    candidate_kind?: DiscoveryCandidateKind | null;
    non_server_reason?: string | null;
    opening_status?: DiscoveryOpeningStatus | null;
    evidence_flags?: string[] | null;
    independent_source_count?: number | null;
  },
  sources?: DiscoveryCandidateSource[]
): {
  confidence_tier: DiscoveryConfidenceTier;
  is_real_server: boolean;
  candidate_kind: DiscoveryCandidateKind;
  non_server_reason: string | null;
  opening_status: DiscoveryOpeningStatus;
  evidence_flags: string[];
  independent_source_count: number;
} {
  const firstObservedTitle =
    sources?.find((s) => typeof s.extracted_data?.observed_title === 'string')
      ?.extracted_data.observed_title as string | undefined;
  const hasRegSignal = Boolean(
    sources?.some((s) => Boolean(s.extracted_data?.has_registration_or_download))
  );

  const evidence = evaluateRealServerEvidence({
    server_name: cand.server_name,
    observed_title: firstObservedTitle,
    website_url: cand.website_url,
    promotion_url: cand.promotion_url,
    discord_url: cand.discord_url,
    opening_date: cand.opening_date,
    max_level: cand.max_level,
    server_tags: cand.server_tags,
    description: cand.description,
    has_registration_or_download: hasRegSignal,
  });

  const openingStatus =
    cand.opening_status ||
    classifyOpeningStatusTrt({
      opening_date: cand.opening_date,
      opening_time: cand.opening_time,
      conflicts: cand.conflicts,
    });

  const independentCount =
    typeof cand.independent_source_count === 'number' && cand.independent_source_count > 0
      ? cand.independent_source_count
      : computeIndependentSourceCount(sources, cand.source_count);

  const isReal =
    typeof cand.is_real_server === 'boolean' ? cand.is_real_server : evidence.is_real_server;

  const candidateKind = cand.candidate_kind || evidence.candidate_kind;
  const nonServerReason =
    cand.non_server_reason !== undefined ? cand.non_server_reason : evidence.non_server_reason;
  const evidenceFlags =
    Array.isArray(cand.evidence_flags) && cand.evidence_flags.length > 0
      ? cand.evidence_flags
      : evidence.evidence_flags;
  const confidenceTier = cand.confidence_tier || getConfidenceTier(cand.confidence_score);

  return {
    confidence_tier: confidenceTier,
    is_real_server: isReal,
    candidate_kind: candidateKind,
    non_server_reason: nonServerReason,
    opening_status: openingStatus,
    evidence_flags: evidenceFlags,
    independent_source_count: independentCount,
  };
}

