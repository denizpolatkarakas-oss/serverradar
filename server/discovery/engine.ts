import {
  classifyOpeningStatusTrt,
  computeConfidenceScoreV2,
  computeIndependentSourceCount,
  evaluateRealServerEvidence,
} from './classifier.ts';
import {
  detectAndMergeConflicts,
  detectDuplicateWarningsAmongCandidates,
  extractDiscordCodeFromUrl,
  findCandidateMatches,
  normalizeServerName,
} from './dedupe.ts';
import {
  classifyServerTags,
  computeMissingFields,
  extractCandidateFromDetailHtml,
  extractDuckDuckGoDiscoveryLinks,
  parseDirectoryIndexHtml,
  parseRssOrAtomFeed,
  parseSitemapXml,
  verifyWebsiteReachability,
} from './extractor.ts';
import {
  canonicalDomainFromUrl,
  fetchRobotsPolicy,
  isPathAllowedByRobots,
  safeFetchExternal,
  validateExternalCrawlUrl,
  type RobotsPolicy,
} from './security.ts';
import type {
  DiscoveryCandidate,
  DiscoveryCandidateSource,
  DiscoveryScan,
  DiscoveryScanType,
  DiscoverySettings,
  DiscoverySource,
  DiscoveryStore,
  ExtractedCandidateSignal,
  PendingSignalTask,
  ScanCursorState,
  ScanCursorTask,
} from './types.ts';

// Cloudflare Workers Free enforces a strict 50-subrequest limit per invocation
// (counting BOTH external HTTP fetches AND Supabase PostgREST fetch calls).
// Keeping maxTotal=38 with finalizeReserve=6 guarantees we always have budget
// left to flush source updates, scan logs, and updateScan without ever hitting 50.
const WORKER_SAFE_MAX_SUBREQUESTS = 38;
const FINALIZE_RESERVE_SUBREQUESTS = 6;
const HARD_MAX_PAGES_PER_CHUNK = 3;

export class SubrequestBudget {
  readonly maxTotal: number;
  readonly reserve: number;
  private spentCount: number;

  constructor(
    initialSpent = 0,
    maxTotal = WORKER_SAFE_MAX_SUBREQUESTS,
    reserve = FINALIZE_RESERVE_SUBREQUESTS
  ) {
    this.spentCount = Math.max(0, initialSpent);
    this.maxTotal = maxTotal;
    this.reserve = reserve;
  }

  get spent(): number {
    return this.spentCount;
  }

  get remainingTotal(): number {
    return Math.max(0, this.maxTotal - this.spentCount);
  }

  get remainingWork(): number {
    return Math.max(0, this.maxTotal - this.reserve - this.spentCount);
  }

  canSpendWork(cost = 1): boolean {
    return this.spentCount + cost <= this.maxTotal - this.reserve;
  }

  trySpendWork(cost = 1): boolean {
    if (!this.canSpendWork(cost)) return false;
    this.spentCount += cost;
    return true;
  }

  record(cost = 1): void {
    this.spentCount += cost;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSourceSeedTask(source: DiscoverySource): ScanCursorTask {
  return {
    kind: 'source_seed',
    source_id: source.id,
    source_name: source.name,
    reliability_score: source.reliability_score,
    url: source.base_url,
  };
}

function buildSearchTasks(patterns: string[]): ScanCursorTask[] {
  const tasks: ScanCursorTask[] = [];
  for (const raw of patterns.slice(0, 4)) {
    const q = raw.trim();
    if (!q) continue;
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
    tasks.push({
      kind: 'search_query',
      source_id: null,
      source_name: 'Arama Keşfi',
      reliability_score: 55,
      url: ddgUrl,
      query: q,
    });
  }
  return tasks;
}

export interface ScanExecutionResult {
  conflict?: boolean;
  scan: DiscoveryScan;
  message: string;
  subrequestsUsed?: number;
}

interface PendingLogEntry {
  scan_id: number;
  source_id?: number | null;
  level: 'info' | 'warn' | 'error';
  url?: string | null;
  message: string;
  details?: Record<string, unknown>;
}

export async function startDiscoveryScan(
  store: DiscoveryStore,
  options: {
    scanType: DiscoveryScanType;
    triggerSource: string;
    targetSourceId?: number;
    resumeScanId?: number;
    initialSpentSubrequests?: number;
  }
): Promise<ScanExecutionResult> {
  const budget = new SubrequestBudget(options.initialSpentSubrequests ?? 1);

  const activeLock = await store.getActiveRunningScan(90 * 1000);
  budget.record(1);
  if (activeLock) {
    return {
      conflict: true,
      scan: activeLock,
      message: `Şu anda devam eden bir tarama var (#${activeLock.id}). Eşzamanlı tarama engellendi.`,
      subrequestsUsed: budget.spent,
    };
  }

  // Resume existing paused scan directly
  if (options.scanType === 'resume') {
    let targetScan: DiscoveryScan | null = null;
    if (options.resumeScanId) {
      targetScan = await store.getScanById(options.resumeScanId);
      budget.record(1);
    } else {
      const recent = await store.listScans(10);
      budget.record(1);
      targetScan =
        recent.find(
          (s) =>
            s.status === 'paused' &&
            ((s.cursor_state.queue?.length || 0) > 0 ||
              (s.cursor_state.pending_signals?.length || 0) > 0)
        ) || null;
    }

    if (
      !targetScan ||
      ((targetScan.cursor_state.queue?.length || 0) === 0 &&
        (targetScan.cursor_state.pending_signals?.length || 0) === 0)
    ) {
      throw new Error('Devam ettirilecek duraklatılmış bir tarama bulunamadı.');
    }

    return await stepDiscoveryScan(store, targetScan.id, {
      preloadedScan: targetScan,
      initialBudget: budget,
    });
  }

  const [settings, allSources] = await Promise.all([store.getSettings(), store.listSources()]);
  budget.record(2);

  const queue: ScanCursorTask[] = [];

  if (options.scanType === 'source') {
    if (!options.targetSourceId) {
      throw new Error('Tek kaynak taraması için kaynak kimliği gereklidir.');
    }
    const src = allSources.find((s) => s.id === options.targetSourceId);
    if (!src) {
      throw new Error('Seçilen keşif kaynağı bulunamadı.');
    }
    if (src.approval_status === 'rejected') {
      throw new Error('Reddedilmiş kaynaklar taranamaz.');
    }
    queue.push(buildSourceSeedTask(src));
  } else if (options.scanType === 'retry_failed') {
    const failed = allSources
      .filter((s) => s.approval_status === 'approved' && s.is_active && s.error_count > 0)
      .slice(0, settings.max_sources_per_scan);
    for (const src of failed) {
      queue.push(buildSourceSeedTask(src));
    }
    if (queue.length === 0) {
      throw new Error('Hata durumunda olan aktif kaynak bulunmuyor.');
    }
  } else if (options.scanType === 'search') {
    queue.push(...buildSearchTasks(settings.search_patterns));
    if (queue.length === 0) {
      throw new Error('Arama keşfi için tanımlı sorgu deseni bulunamadı.');
    }
  } else {
    const eligible = allSources
      .filter((s) => s.is_active && s.approval_status === 'approved')
      .sort((a, b) => {
        const ta = a.last_scanned_at ? new Date(a.last_scanned_at).getTime() : 0;
        const tb = b.last_scanned_at ? new Date(b.last_scanned_at).getTime() : 0;
        if (ta !== tb) return ta - tb;
        return b.reliability_score - a.reliability_score;
      })
      .slice(0, settings.max_sources_per_scan);

    for (const src of eligible) {
      queue.push(buildSourceSeedTask(src));
    }
  }

  const cursorState: ScanCursorState = {
    queue,
    pending_signals: [],
    visited_urls: [],
    touched_source_ids: [],
    failed_source_ids: [],
    robots_cache: {},
  };

  if (queue.length === 0) {
    const emptyScan = await store.createScan({
      scan_type: options.scanType,
      status: 'completed',
      trigger_source: options.triggerSource,
      target_source_id: options.targetSourceId ?? null,
      cursor_state: cursorState,
    });
    const finalized = (await store.updateScan(emptyScan.id, {
      completed_at: new Date().toISOString(),
      summary: 'Taranacak aktif ve onaylı kaynak bulunamadı.',
      notification_read: true,
    }))!;
    budget.record(2);
    return {
      scan: finalized,
      message: finalized.summary || 'Tarama tamamlandı.',
      subrequestsUsed: budget.spent,
    };
  }

  const scan = await store.createScan({
    scan_type: options.scanType,
    status: 'running',
    trigger_source: options.triggerSource,
    target_source_id: options.targetSourceId ?? null,
    cursor_state: cursorState,
  });
  budget.record(1);

  return await stepDiscoveryScan(store, scan.id, {
    preloadedScan: scan,
    preloadedSettings: settings,
    preloadedSources: allSources,
    initialBudget: budget,
    initialLogMessage: `Tarama başlatıldı (${options.scanType}, kuyrukta ${queue.length} başlangıç görevi).`,
  });
}

function buildSourceExtractedData(
  signal: ExtractedCandidateSignal,
  conflictedFields: string[]
): Record<string, unknown> {
  const verifiedFields: string[] = [];
  if (signal.website_url && !conflictedFields.includes('website_url')) verifiedFields.push('website_url');
  if (signal.discord_url && !conflictedFields.includes('discord_url')) verifiedFields.push('discord_url');
  if (signal.opening_date && !conflictedFields.includes('opening_date')) verifiedFields.push('opening_date');
  if (signal.opening_time && !conflictedFields.includes('opening_time')) verifiedFields.push('opening_time');
  if (signal.max_level && !conflictedFields.includes('max_level')) verifiedFields.push('max_level');
  if (signal.server_tags.some((t) => t && t !== 'Diğer')) verifiedFields.push('server_tags');

  return {
    server_name: signal.server_name,
    observed_title: signal.observed_title || signal.server_name,
    website_url: signal.website_url,
    promotion_url: signal.promotion_url,
    discord_url: signal.discord_url,
    opening_date: signal.opening_date,
    opening_time: signal.opening_time,
    server_tags: signal.server_tags,
    max_level: signal.max_level,
    has_registration_or_download: Boolean(signal.has_registration_or_download),
    content_fingerprint: signal.content_fingerprint || null,
    verified_fields: verifiedFields,
    conflicted_fields: conflictedFields,
  };
}

async function processPendingSignal(
  store: DiscoveryStore,
  scanId: number,
  pending: PendingSignalTask,
  matchPool: {
    candidates: DiscoveryCandidate[];
    publishedServers: Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>;
    existingSourceUrlsByCandidate: Record<number, string[]>;
    existingSourcesByCandidate?: Record<number, DiscoveryCandidateSource[]>;
  },
  reachabilityCache: Map<string, boolean>,
  timeoutMs: number,
  budget: SubrequestBudget,
  logsBuffer: PendingLogEntry[],
  reachabilityAttempts: { count: number }
): Promise<{ action: 'created' | 'updated' | 'skipped' }> {
  const signal = pending.signal;

  // V2 Real-server filter: reject guides, server files, scripts, costume packs, blogs, and weak/non-server signals
  const incomingEvidence = evaluateRealServerEvidence({
    server_name: signal.server_name,
    observed_title: signal.observed_title,
    website_url: signal.website_url,
    promotion_url: signal.promotion_url,
    discord_url: signal.discord_url,
    opening_date: signal.opening_date,
    max_level: signal.max_level,
    server_tags: signal.server_tags,
    description: signal.description,
    source_url: signal.source_url,
    has_registration_or_download: signal.has_registration_or_download,
  });

  if (incomingEvidence.candidate_kind === 'non_server') {
    logsBuffer.push({
      scan_id: scanId,
      source_id: pending.source_id,
      level: 'info',
      url: signal.source_url,
      message: `Gerçek sunucu dışı içerik elendi (${signal.server_name}): ${incomingEvidence.non_server_reason}`,
    });
    return { action: 'skipped' };
  }

  const match = findCandidateMatches(
    signal,
    matchPool.candidates,
    matchPool.publishedServers
  );

  // Already live in `servers` and not linked to a discovery candidate -> skip without re-queuing
  if (!match.exactCandidate && match.alreadyPublishedServer) {
    logsBuffer.push({
      scan_id: scanId,
      source_id: pending.source_id,
      level: 'info',
      url: signal.source_url,
      message: `Zaten yayındaki sunucu atlandı: ${signal.server_name} (yayın #${match.alreadyPublishedServer.id}).`,
    });
    return { action: 'skipped' };
  }

  // Only run live website reachability check if budget comfortably permits (max 2 per invocation)
  let websiteReachable = false;
  if (signal.website_url) {
    const cacheKey = signal.website_url.toLowerCase();
    if (reachabilityCache.has(cacheKey)) {
      websiteReachable = reachabilityCache.get(cacheKey)!;
    } else if (reachabilityAttempts.count < 2 && budget.canSpendWork(5)) {
      reachabilityAttempts.count += 1;
      websiteReachable = await verifyWebsiteReachability(
        signal.website_url,
        Math.min(timeoutMs, 3000),
        () => budget.trySpendWork(1)
      );
      reachabilityCache.set(cacheKey, websiteReachable);
    }
  }

  const nowIso = new Date().toISOString();

  if (match.exactCandidate) {
    const existing = match.exactCandidate;
    const knownUrls = matchPool.existingSourceUrlsByCandidate[existing.id] || [];
    const isNewSourceUrl = !knownUrls.includes(signal.source_url);
    const sourceCount = isNewSourceUrl ? existing.source_count + 1 : Math.max(1, existing.source_count);

    const conflicts = detectAndMergeConflicts(existing, signal, pending.source_name);
    const conflictedFields = conflicts.map((c) => c.field);
    const extractedData = buildSourceExtractedData(signal, conflictedFields);

    await store.upsertCandidateSource({
      candidate_id: existing.id,
      source_id: pending.source_id,
      source_name: pending.source_name,
      source_url: signal.source_url,
      extracted_data: extractedData,
    });
    budget.record(1);

    if (isNewSourceUrl) {
      matchPool.existingSourceUrlsByCandidate[existing.id] = [...knownUrls, signal.source_url];
    }
    if (matchPool.existingSourcesByCandidate) {
      const prevSources = matchPool.existingSourcesByCandidate[existing.id] || [];
      const synthetic: DiscoveryCandidateSource = {
        id: 0,
        candidate_id: existing.id,
        source_id: pending.source_id,
        source_name: pending.source_name,
        source_url: signal.source_url,
        extracted_data: extractedData,
        discovered_at: nowIso,
        last_checked_at: nowIso,
      };
      const idxSrc = prevSources.findIndex((s) => s.source_url === signal.source_url);
      if (idxSrc >= 0) prevSources[idxSrc] = synthetic;
      else prevSources.push(synthetic);
      matchPool.existingSourcesByCandidate[existing.id] = prevSources;
    }

    // Rejected-history suppression: never push back into 'new' or 'pending_approval'
    if (existing.status === 'rejected') {
      await store.updateCandidate(existing.id, {
        last_seen_at: nowIso,
        source_count: sourceCount,
        rejected_count: existing.rejected_count + 1,
      });
      budget.record(1);
      logsBuffer.push({
        scan_id: scanId,
        source_id: pending.source_id,
        level: 'info',
        url: signal.source_url,
        message: `Daha önce reddedilen aday bastırıldı (${existing.server_name}); tekrar kuyruğa eklenmedi.`,
      });
      return { action: 'skipped' };
    }

    if (existing.status === 'published') {
      await store.updateCandidate(existing.id, {
        last_seen_at: nowIso,
        source_count: sourceCount,
      });
      budget.record(1);
      return { action: 'skipped' };
    }

    const mergedTags = [...new Set([...existing.server_tags, ...signal.server_tags])].filter(
      (t) => t !== 'Diğer' || existing.server_tags.length === 0
    );
    const mergedFeatures = [...new Set([...existing.features, ...signal.features])].slice(0, 10);
    const mergedWarnings = [...existing.duplicate_warnings];
    for (const w of match.suspectWarnings) {
      if (!mergedWarnings.some((ew) => ew.matched_name === w.matched_name && ew.reason === w.reason)) {
        mergedWarnings.push(w);
      }
    }

    const nextWebsite = existing.website_url || signal.website_url;
    const nextPromo = existing.promotion_url || signal.promotion_url;
    const nextDiscord = existing.discord_url || signal.discord_url;
    const nextOpenDate = existing.opening_date || signal.opening_date;
    const nextOpenTime = existing.opening_time || signal.opening_time;
    const nextMaxLevel = existing.max_level || signal.max_level;
    const nextDesc =
      existing.description && existing.description.length >= (signal.description?.length || 0)
        ? existing.description
        : signal.description || existing.description;
    const nextLogo = existing.logo_url || signal.logo_url;
    const nextTags = mergedTags.length > 0 ? mergedTags : ['Diğer'];

    const poolSources = matchPool.existingSourcesByCandidate?.[existing.id];
    const independentSourceCount = computeIndependentSourceCount(poolSources, sourceCount);
    const mergedEvidence = evaluateRealServerEvidence({
      server_name: existing.server_name,
      observed_title: signal.observed_title,
      website_url: nextWebsite,
      promotion_url: nextPromo,
      discord_url: nextDiscord,
      opening_date: nextOpenDate,
      max_level: nextMaxLevel,
      server_tags: nextTags,
      description: nextDesc,
      has_registration_or_download:
        signal.has_registration_or_download ||
        existing.evidence_flags.includes('registration_or_launch_signals'),
    });

    const openingStatus = classifyOpeningStatusTrt({
      opening_date: nextOpenDate,
      opening_time: nextOpenTime,
      conflicts,
    });

    const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
      sourceReliability: pending.reliability_score,
      serverName: existing.server_name,
      websiteUrl: nextWebsite,
      websiteReachable: websiteReachable || existing.verification_status === 'verified',
      promotionUrl: nextPromo,
      openingDate: nextOpenDate,
      openingDateConfirmed: existing.opening_date_confirmed || signal.opening_date_confirmed,
      discordUrl: nextDiscord,
      maxLevel: nextMaxLevel,
      serverTags: nextTags,
      independentSourceCount,
      conflictsCount: conflicts.length,
      duplicateRiskCount: mergedWarnings.length,
      isRealServer: mergedEvidence.is_real_server,
      hasRegistrationOrDownload: mergedEvidence.evidence_flags.includes('registration_or_launch_signals'),
    });

    const missingFields = computeMissingFields({
      website_url: nextWebsite,
      discord_url: nextDiscord,
      opening_date: nextOpenDate,
      max_level: nextMaxLevel,
      description: nextDesc,
      logo_url: nextLogo,
    });

    const updated = await store.updateCandidate(existing.id, {
      canonical_domain: existing.canonical_domain || canonicalDomainFromUrl(nextWebsite),
      website_url: nextWebsite,
      promotion_url: nextPromo,
      discord_url: nextDiscord,
      discord_invite_code: existing.discord_invite_code || extractDiscordCodeFromUrl(nextDiscord),
      opening_date: nextOpenDate,
      opening_time: nextOpenTime,
      opening_date_confirmed: existing.opening_date_confirmed || signal.opening_date_confirmed,
      server_type: nextTags[0] || existing.server_type,
      server_tags: nextTags,
      max_level: nextMaxLevel,
      features: mergedFeatures,
      description: nextDesc,
      logo_url: nextLogo,
      confidence_score: score,
      confidence_tier: confidenceTier,
      verification_status: verificationStatus,
      is_real_server: mergedEvidence.is_real_server,
      candidate_kind: mergedEvidence.candidate_kind,
      non_server_reason: mergedEvidence.non_server_reason,
      opening_status: openingStatus,
      evidence_flags: mergedEvidence.evidence_flags,
      independent_source_count: independentSourceCount,
      missing_fields: missingFields,
      conflicts,
      duplicate_warnings: mergedWarnings.slice(0, 5),
      source_count: sourceCount,
      last_seen_at: nowIso,
    });
    budget.record(1);

    if (updated) {
      const idx = matchPool.candidates.findIndex((c) => c.id === existing.id);
      if (idx !== -1) matchPool.candidates[idx] = updated;
    }

    return { action: 'updated' };
  }

  // Create brand new discovery candidate (never auto-published!)
  const tags = signal.server_tags.length > 0 ? signal.server_tags : classifyServerTags(signal.server_name);
  const openingStatus = classifyOpeningStatusTrt({
    opening_date: signal.opening_date,
    opening_time: signal.opening_time,
    conflicts: [],
  });
  const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
    sourceReliability: pending.reliability_score,
    serverName: signal.server_name,
    websiteUrl: signal.website_url,
    websiteReachable,
    promotionUrl: signal.promotion_url,
    openingDate: signal.opening_date,
    openingDateConfirmed: signal.opening_date_confirmed,
    discordUrl: signal.discord_url,
    maxLevel: signal.max_level,
    serverTags: tags,
    independentSourceCount: 1,
    conflictsCount: 0,
    duplicateRiskCount: match.suspectWarnings.length,
    isRealServer: incomingEvidence.is_real_server,
    hasRegistrationOrDownload: Boolean(signal.has_registration_or_download),
  });

  const missingFields = computeMissingFields({
    website_url: signal.website_url,
    discord_url: signal.discord_url,
    opening_date: signal.opening_date,
    max_level: signal.max_level,
    description: signal.description,
    logo_url: signal.logo_url,
  });

  const created = await store.createCandidate({
    normalized_name: normalizeServerName(signal.server_name) || signal.server_name.toLowerCase(),
    canonical_domain: canonicalDomainFromUrl(signal.website_url),
    server_name: signal.server_name,
    website_url: signal.website_url,
    promotion_url: signal.promotion_url,
    discord_url: signal.discord_url,
    discord_invite_code: extractDiscordCodeFromUrl(signal.discord_url),
    opening_date: signal.opening_date,
    opening_time: signal.opening_time,
    opening_date_confirmed: signal.opening_date_confirmed,
    server_type: tags[0] || 'Emek',
    server_tags: tags,
    max_level: signal.max_level,
    features: signal.features,
    description: signal.description,
    logo_url: signal.logo_url,
    confidence_score: score,
    confidence_tier: confidenceTier,
    status: 'new',
    verification_status: verificationStatus,
    is_real_server: incomingEvidence.is_real_server,
    candidate_kind: incomingEvidence.candidate_kind,
    non_server_reason: incomingEvidence.non_server_reason,
    opening_status: openingStatus,
    evidence_flags: incomingEvidence.evidence_flags,
    missing_fields: missingFields,
    conflicts: [],
    duplicate_warnings: match.suspectWarnings,
    source_count: 1,
    independent_source_count: 1,
    first_discovered_at: nowIso,
    last_seen_at: nowIso,
    published_server_id: null,
    rejection_reason: null,
    rejected_count: 0,
    last_rejected_at: null,
    reviewed_by: null,
    reviewed_at: null,
  });
  budget.record(1);

  const extractedData = buildSourceExtractedData(signal, []);
  await store.upsertCandidateSource({
    candidate_id: created.id,
    source_id: pending.source_id,
    source_name: pending.source_name,
    source_url: signal.source_url,
    extracted_data: extractedData,
  });
  budget.record(1);

  matchPool.candidates.unshift(created);
  matchPool.existingSourceUrlsByCandidate[created.id] = [signal.source_url];
  if (matchPool.existingSourcesByCandidate) {
    matchPool.existingSourcesByCandidate[created.id] = [
      {
        id: 0,
        candidate_id: created.id,
        source_id: pending.source_id,
        source_name: pending.source_name,
        source_url: signal.source_url,
        extracted_data: extractedData,
        discovered_at: nowIso,
        last_checked_at: nowIso,
      },
    ];
  }
  return { action: 'created' };
}

export async function stepDiscoveryScan(
  store: DiscoveryStore,
  scanId: number,
  options: {
    maxPagesOverride?: number;
    preloadedScan?: DiscoveryScan;
    preloadedSettings?: DiscoverySettings;
    preloadedSources?: DiscoverySource[];
    initialBudget?: SubrequestBudget;
    initialLogMessage?: string;
  } = {}
): Promise<ScanExecutionResult> {
  const budget = options.initialBudget ?? new SubrequestBudget(1);

  let scan = options.preloadedScan ?? null;
  if (!scan) {
    scan = await store.getScanById(scanId);
    budget.record(1);
  }
  if (!scan) {
    throw new Error('Tarama kaydı bulunamadı.');
  }
  if (scan.status === 'completed') {
    return {
      scan,
      message: scan.summary || 'Tarama zaten tamamlanmış.',
      subrequestsUsed: budget.spent,
    };
  }

  // Protect against concurrent /step calls on an actively running scan
  if (!options.preloadedScan && scan.status === 'running') {
    const rawTs = String(scan.updated_at || '').trim();
    const normTs = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(rawTs)
      ? `${rawTs.replace(' ', 'T')}Z`
      : rawTs;
    const ageMs = Date.now() - new Date(normTs).getTime();
    if (Number.isFinite(ageMs) && ageMs < 90 * 1000) {
      return {
        conflict: true,
        scan,
        message: `Tarama #${scan.id} adımı şu anda başka bir istek tarafından işleniyor.`,
        subrequestsUsed: budget.spent,
      };
    }
  }

  const chunkStartMs = Date.now();
  const logsBuffer: PendingLogEntry[] = [];
  if (options.initialLogMessage) {
    logsBuffer.push({
      scan_id: scan.id,
      level: 'info',
      message: options.initialLogMessage,
    });
  }

  const cursor: ScanCursorState = {
    queue: [...(scan.cursor_state.queue || [])],
    pending_signals: [...(scan.cursor_state.pending_signals || [])],
    visited_urls: [...(scan.cursor_state.visited_urls || [])],
    touched_source_ids: [...(scan.cursor_state.touched_source_ids || [])],
    failed_source_ids: [...(scan.cursor_state.failed_source_ids || [])],
    robots_cache: { ...(scan.cursor_state.robots_cache || {}) },
  };

  const visitedSet = new Set(cursor.visited_urls);
  const touchedSourceSet = new Set(cursor.touched_source_ids);
  const failedSourceSet = new Set(cursor.failed_source_ids);
  const queuedPerSource = new Map<number, number>();
  for (const qItem of cursor.queue) {
    if (qItem.source_id != null) {
      queuedPerSource.set(qItem.source_id, (queuedPerSource.get(qItem.source_id) || 0) + 1);
    }
  }

  // Hydrate persistent robots cache across Worker invocations
  const robotsCache = new Map<string, RobotsPolicy>();
  for (const [origin, disallowedPrefixes] of Object.entries(cursor.robots_cache || {})) {
    robotsCache.set(origin, { disallowedPrefixes });
  }

  const reachabilityCache = new Map<string, boolean>();
  const reachabilityAttempts = { count: 0 };
  const lastDomainHit = new Map<string, number>();
  const deferredSourceUpdates = new Map<
    number,
    {
      last_scanned_at: string;
      last_success_at?: string;
      last_error: string | null;
      error_count: number;
    }
  >();

  let pagesProcessed = 0;
  let candidatesFound = scan.candidates_found;
  let candidatesUpdated = scan.candidates_updated;
  let duplicatesSkipped = scan.duplicates_skipped;
  let newSourcesDiscovered = scan.new_sources_discovered;
  let errorsCount = scan.errors_count;
  let pausedReason: string | null = null;

  try {
    // Acquire or refresh running lock if resuming from paused/stale state
    if (scan.status !== 'running' || !options.preloadedScan) {
      await store.updateScan(scan.id, { status: 'running' });
      budget.record(1);
    }

    let settings = options.preloadedSettings ?? null;
    let allSources = options.preloadedSources ?? null;
    if (!settings || !allSources) {
      const [loadedSettings, loadedSources] = await Promise.all([
        settings ? Promise.resolve(settings) : store.getSettings(),
        allSources ? Promise.resolve(allSources) : store.listSources(),
      ]);
      if (!settings) budget.record(1);
      if (!allSources) budget.record(1);
      settings = loadedSettings;
      allSources = loadedSources;
    }

    const maxPagesChunk = Math.min(
      Math.max(options.maxPagesOverride ?? settings.max_pages_per_chunk, 1),
      HARD_MAX_PAGES_PER_CHUNK
    );

    const knownDomains = new Set<string>();
    for (const s of allSources) {
      const dom = canonicalDomainFromUrl(s.base_url);
      if (dom) knownDomains.add(dom);
    }

    const matchPool = await store.findCandidateMatchPool();
    budget.record(3);

    const drainPendingSignals = async () => {
      while ((cursor.pending_signals?.length || 0) > 0 && budget.canSpendWork(3)) {
        const nextSig = cursor.pending_signals!.shift()!;
        try {
          const outcome = await processPendingSignal(
            store,
            scan.id,
            nextSig,
            matchPool,
            reachabilityCache,
            settings.request_timeout_ms,
            budget,
            logsBuffer,
            reachabilityAttempts
          );
          if (outcome.action === 'created') candidatesFound += 1;
          else if (outcome.action === 'updated') candidatesUpdated += 1;
          else duplicatesSkipped += 1;
        } catch (err) {
          // Put signal back if DB call failed or budget became tight so nothing is lost
          cursor.pending_signals!.unshift(nextSig);
          const msg = err instanceof Error ? err.message : String(err);
          errorsCount += 1;
          pausedReason = `Aday kaydı sırasında duraklatıldı (${msg}); kaldığı yerden devam ettirilebilir.`;
          logsBuffer.push({
            scan_id: scan.id,
            source_id: nextSig.source_id,
            level: 'warn',
            url: nextSig.signal.source_url,
            message: pausedReason,
          });
          return false;
        }
      }
      return true;
    };

    // Phase 1: Drain any pending extracted signals left over from an earlier chunk first
    const drainOk = await drainPendingSignals();

    // Phase 2: Process pages from queue while budget and chunk cap allow
    while (
      drainOk &&
      cursor.queue.length > 0 &&
      (cursor.pending_signals?.length || 0) === 0 &&
      pagesProcessed < maxPagesChunk &&
      budget.canSpendWork(6)
    ) {
      const task = cursor.queue.shift()!;
      if (visitedSet.has(task.url)) continue;

      const checkUrl = validateExternalCrawlUrl(task.url);
      if (!checkUrl.ok) {
        logsBuffer.push({
          scan_id: scan.id,
          source_id: task.source_id,
          level: 'warn',
          url: task.url,
          message: `Güvenlik filtresi URL'yi engelledi: ${checkUrl.reason}`,
        });
        continue;
      }

      // Polite per-domain delay (bounded for Worker responsiveness)
      const dom = checkUrl.url.hostname.toLowerCase();
      const prevHit = lastDomainHit.get(dom);
      if (prevHit && settings.per_domain_delay_ms > 0) {
        const waitMs = Math.min(Math.max(settings.per_domain_delay_ms - (Date.now() - prevHit), 0), 600);
        if (waitMs > 0) await sleep(waitMs);
      }
      lastDomainHit.set(dom, Date.now());

      // Check robots.txt using persisted cache first
      if (task.kind !== 'search_query') {
        const origin = checkUrl.url.origin;
        if (!robotsCache.has(origin) && !budget.canSpendWork(5)) {
          cursor.queue.unshift(task);
          pausedReason = 'Subrequest bütçe sınırı nedeniyle duraklatıldı; kaldığı yerden devam ettirilebilir.';
          break;
        }
        const policy = await fetchRobotsPolicy(
          task.url,
          robotsCache,
          Math.min(settings.request_timeout_ms, 3000),
          () => budget.trySpendWork(1)
        );
        if (!isPathAllowedByRobots(policy, checkUrl.url.pathname)) {
          visitedSet.add(task.url);
          logsBuffer.push({
            scan_id: scan.id,
            source_id: task.source_id,
            level: 'warn',
            url: task.url,
            message: 'robots.txt kuralı nedeniyle sayfa taraması atlandı.',
          });
          continue;
        }
      }

      if (!budget.canSpendWork(3)) {
        cursor.queue.unshift(task);
        pausedReason = 'Subrequest bütçe sınırı nedeniyle duraklatıldı; kaldığı yerden devam ettirilebilir.';
        break;
      }

      const fetchRes = await safeFetchExternal(task.url, {
        timeoutMs: settings.request_timeout_ms,
        onSubrequest: () => budget.trySpendWork(1),
      });

      if (fetchRes.error === 'SUBREQUEST_BUDGET_EXHAUSTED') {
        // Page was NOT fetched; put it back in queue and never count it as processed
        cursor.queue.unshift(task);
        pausedReason = 'Subrequest bütçe sınırı nedeniyle duraklatıldı; kaldığı yerden devam ettirilebilir.';
        break;
      }

      // Page was genuinely fetched: mark visited & count as processed
      visitedSet.add(task.url);
      pagesProcessed += 1;
      if (task.source_id != null) {
        touchedSourceSet.add(task.source_id);
      }

      if (!fetchRes.ok) {
        errorsCount += 1;
        if (task.source_id != null && task.kind === 'source_seed') {
          failedSourceSet.add(task.source_id);
          const existingSrc = allSources.find((s) => s.id === task.source_id);
          deferredSourceUpdates.set(task.source_id, {
            last_scanned_at: new Date().toISOString(),
            last_error: fetchRes.error || `HTTP ${fetchRes.status}`,
            error_count: (existingSrc?.error_count ?? 0) + 1,
          });
        }
        logsBuffer.push({
          scan_id: scan.id,
          source_id: task.source_id,
          level: fetchRes.blockedByChallenge ? 'warn' : 'error',
          url: task.url,
          message: fetchRes.error || `Sayfa alınamadı (HTTP ${fetchRes.status}).`,
        });
        continue;
      }

      if (task.source_id != null && task.kind === 'source_seed') {
        deferredSourceUpdates.set(task.source_id, {
          last_scanned_at: new Date().toISOString(),
          last_success_at: new Date().toISOString(),
          last_error: null,
          error_count: 0,
        });
      }

      const ct = fetchRes.contentType;
      const bodyTrim = fetchRes.body.trim();
      let extractedCandidates: ExtractedCandidateSignal[] = [];
      let detailLinks: string[] = [];
      let potentialSources: Array<{
        url: string;
        name: string;
        source_type: 'listing_site' | 'forum' | 'rss' | 'sitemap';
      }> = [];

      if (task.kind === 'search_query') {
        const searchHits = extractDuckDuckGoDiscoveryLinks(fetchRes.body);
        for (const hit of searchHits) {
          if (!visitedSet.has(hit.url) && !cursor.queue.some((q) => q.url === hit.url)) {
            cursor.queue.push({
              kind: 'detail_page',
              source_id: null,
              source_name: `Arama (${task.query || 'Metin2'})`,
              reliability_score: 60,
              url: hit.url,
            });
          }
        }
        logsBuffer.push({
          scan_id: scan.id,
          level: 'info',
          url: task.url,
          message: `Arama sorgusu "${task.query}" üzerinden ${searchHits.length} Metin2 bağlantısı sıraya alındı.`,
        });
      } else if (
        ct.includes('rss') ||
        ct.includes('atom') ||
        (ct.includes('xml') && /<(?:rss|feed)[\s>]/i.test(bodyTrim.slice(0, 500))) ||
        /^<\?xml[\s\S]{0,200}<(?:rss|feed)[\s>]/i.test(bodyTrim)
      ) {
        const rssResult = parseRssOrAtomFeed(fetchRes.body, fetchRes.finalUrl);
        extractedCandidates = rssResult.candidates;
        detailLinks = rssResult.detailLinks;
      } else if (
        (ct.includes('xml') && /<(?:urlset|sitemapindex)[\s>]/i.test(bodyTrim.slice(0, 500))) ||
        /<urlset[\s>]/i.test(bodyTrim.slice(0, 400))
      ) {
        const smResult = parseSitemapXml(fetchRes.body, fetchRes.finalUrl);
        detailLinks = smResult.urls;
      } else if (task.kind === 'detail_page') {
        const single = extractCandidateFromDetailHtml(fetchRes.body, fetchRes.finalUrl);
        if (single) extractedCandidates.push(single);
      } else {
        const indexResult = parseDirectoryIndexHtml(fetchRes.body, fetchRes.finalUrl);
        extractedCandidates = indexResult.candidates;
        detailLinks = indexResult.detailLinks;
        potentialSources = indexResult.potentialNewSources;
      }

      // Queue detail pages within per-source budget
      const maxPerSource = settings.max_pages_per_source;
      for (const link of detailLinks) {
        if (visitedSet.has(link)) continue;
        if (task.source_id != null) {
          const used = queuedPerSource.get(task.source_id) || 0;
          if (used >= maxPerSource) break;
          queuedPerSource.set(task.source_id, used + 1);
        }
        if (!cursor.queue.some((q) => q.url === link)) {
          cursor.queue.push({
            kind: 'detail_page',
            source_id: task.source_id,
            source_name: task.source_name,
            reliability_score: task.reliability_score,
            url: link,
          });
        }
      }

      // Save newly discovered potential sources (within budget, max 2 per chunk)
      if (settings.discover_new_sources && potentialSources.length > 0) {
        let addedSrc = 0;
        for (const pSrc of potentialSources) {
          if (addedSrc >= 2 || !budget.canSpendWork(3)) break;
          const domFound = canonicalDomainFromUrl(pSrc.url);
          if (!domFound || knownDomains.has(domFound)) continue;
          const valid = validateExternalCrawlUrl(pSrc.url);
          if (!valid.ok) continue;

          const createdSrc = await store.createSource({
            name: pSrc.name.slice(0, 80),
            base_url: pSrc.url,
            source_type: pSrc.source_type,
            is_active: false,
            requires_approval: true,
            approval_status: 'pending',
            reliability_score: 55,
            crawl_interval_hours: 24,
            discovered_from_url: fetchRes.finalUrl,
            notes: `Tarama sırasında otomatik keşfedildi (${task.source_name}).`,
          });
          budget.record(1);
          addedSrc += 1;

          if (createdSrc.created) {
            knownDomains.add(domFound);
            newSourcesDiscovered += 1;
            logsBuffer.push({
              scan_id: scan.id,
              source_id: createdSrc.source.id,
              level: 'info',
              url: pSrc.url,
              message: `Yeni potansiyel kaynak keşfedildi ve yönetici onayına sunuldu: ${pSrc.name}`,
            });
          }
        }
      }

      // Queue extracted candidates into persistent pending_signals and drain within budget
      for (const sig of extractedCandidates) {
        cursor.pending_signals!.push({
          signal: sig,
          source_id: task.source_id,
          source_name: task.source_name,
          reliability_score: task.reliability_score,
        });
      }

      logsBuffer.push({
        scan_id: scan.id,
        source_id: task.source_id,
        level: 'info',
        url: fetchRes.finalUrl,
        message: `Sayfa işlendi (${task.source_name}): ${extractedCandidates.length} aday sinyali, ${detailLinks.length} detay bağlantısı.`,
      });

      const okDrain = await drainPendingSignals();
      if (!okDrain) break;
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Beklenmeyen hata.';
    errorsCount += 1;
    pausedReason = `Tarama güvenli şekilde duraklatıldı (${errMsg}); kaldığı yerden devam ettirilebilir.`;
    logsBuffer.push({
      scan_id: scan.id,
      level: 'warn',
      message: pausedReason,
    });
  }

  // Persist robots_cache cleanly into cursor_state (capped at 25 origins)
  const serializedRobots: Record<string, string[]> = {};
  for (const [origin, policy] of [...robotsCache.entries()].slice(-25)) {
    serializedRobots[origin] = policy.disallowedPrefixes;
  }

  const nextCursor: ScanCursorState = {
    queue: cursor.queue,
    pending_signals: cursor.pending_signals || [],
    visited_urls: [...visitedSet].slice(-250),
    touched_source_ids: [...touchedSourceSet],
    failed_source_ids: [...failedSourceSet],
    robots_cache: serializedRobots,
  };

  // Flush deferred source health updates using reserved finalize budget
  for (const [sourceId, patch] of deferredSourceUpdates.entries()) {
    if (budget.remainingTotal <= 2) break;
    try {
      await store.updateSource(sourceId, patch);
      budget.record(1);
    } catch {
      // ignore non-fatal source stat update error during finalize
    }
  }

  const totalPages = scan.pages_checked + pagesProcessed;
  const elapsedChunk = Date.now() - chunkStartMs;
  const totalDuration = scan.duration_ms + elapsedChunk;
  const remainingQueue = nextCursor.queue.length;
  const remainingSignals = nextCursor.pending_signals?.length || 0;
  const isFinished = remainingQueue === 0 && remainingSignals === 0 && !pausedReason;

  const summaryText = isFinished
    ? `Tarama tamamlandı: ${touchedSourceSet.size} kaynak, ${totalPages} sayfa işlendi; ${candidatesFound} yeni aday, ${candidatesUpdated} güncelleme, ${duplicatesSkipped} mükerrer/bastırılmış atlandı.`
    : pausedReason
      ? `${pausedReason} (${totalPages} sayfa işlendi, ${remainingQueue} sayfa ve ${remainingSignals} aday sinyali kuyrukta).`
      : `Parça tamamlandı (${totalPages} sayfa işlendi; kuyrukta ${remainingQueue} sayfa, ${remainingSignals} aday sinyali bekliyor).`;

  if (isFinished) {
    logsBuffer.push({
      scan_id: scan.id,
      level: 'info',
      message: summaryText,
    });
  }

  // Single batched log insert (1 DB request instead of N!)
  if (logsBuffer.length > 0 && budget.remainingTotal >= 2) {
    try {
      await store.appendScanLogs(logsBuffer.slice(0, 30));
      budget.record(1);
    } catch {
      // never block updateScan if log flush fails
    }
  }

  const updatedScan = (await store.updateScan(scan.id, {
    status: isFinished ? 'completed' : 'paused',
    cursor_state: nextCursor,
    completed_at: isFinished ? new Date().toISOString() : null,
    duration_ms: totalDuration,
    sources_checked: touchedSourceSet.size,
    pages_checked: totalPages,
    candidates_found: candidatesFound,
    candidates_updated: candidatesUpdated,
    duplicates_skipped: duplicatesSkipped,
    new_sources_discovered: newSourcesDiscovered,
    errors_count: errorsCount,
    summary: summaryText,
    notification_read: !isFinished,
  }))!;
  budget.record(1);

  return {
    scan: updatedScan,
    message: summaryText,
    subrequestsUsed: budget.spent,
  };
}

export async function runCronDiscoveryScan(
  store: DiscoveryStore
): Promise<{ skipped?: boolean; reason?: string; scan?: DiscoveryScan; subrequestsUsed?: number }> {
  const budget = new SubrequestBudget(0);
  const readiness = await store.checkSchemaReady();
  budget.record(1);
  if (!readiness.ready) {
    return {
      skipped: true,
      reason: readiness.diagnostic || 'Keşif tabloları hazır değil.',
      subrequestsUsed: budget.spent,
    };
  }

  const settings = await store.getSettings();
  budget.record(1);
  if (!settings.cron_enabled) {
    return {
      skipped: true,
      reason: 'Otomatik günlük tarama (Cron) ayarlardan devre dışı bırakılmış.',
      subrequestsUsed: budget.spent,
    };
  }

  // Resume any paused scan first so multi-chunk scans complete cleanly across invocations
  const recent = await store.listScans(5);
  budget.record(1);
  const paused = recent.find(
    (s) =>
      s.status === 'paused' &&
      ((s.cursor_state.queue?.length || 0) > 0 ||
        (s.cursor_state.pending_signals?.length || 0) > 0)
  );

  const result = await startDiscoveryScan(store, {
    scanType: paused ? 'resume' : 'cron',
    triggerSource: 'cloudflare_cron',
    resumeScanId: paused?.id,
    initialSpentSubrequests: budget.spent,
  });

  if (result.conflict) {
    return {
      skipped: true,
      reason: result.message,
      scan: result.scan,
      subrequestsUsed: result.subrequestsUsed,
    };
  }
  return { scan: result.scan, subrequestsUsed: result.subrequestsUsed };
}

export async function recheckSingleCandidate(
  store: DiscoveryStore,
  candidateId: number
): Promise<{ candidate: DiscoveryCandidate; checkedUrls: string[]; notes: string }> {
  const budget = new SubrequestBudget(2, 30, 3);
  const existing = await store.getCandidateWithSources(candidateId);
  budget.record(2);
  if (!existing) {
    throw new Error('Keşif adayı bulunamadı.');
  }

  const settings = await store.getSettings();
  budget.record(1);
  const urlsToTry: string[] = [];
  if (existing.promotion_url) urlsToTry.push(existing.promotion_url);
  for (const s of existing.sources || []) {
    if (s.source_url && !urlsToTry.includes(s.source_url)) {
      urlsToTry.push(s.source_url);
    }
    if (urlsToTry.length >= 2) break;
  }

  let latestSignal: ExtractedCandidateSignal | null = null;
  const checkedUrls: string[] = [];

  for (const url of urlsToTry) {
    if (!budget.canSpendWork(2)) break;
    const valid = validateExternalCrawlUrl(url);
    if (!valid.ok) continue;
    checkedUrls.push(url);
    const res = await safeFetchExternal(url, {
      timeoutMs: settings.request_timeout_ms,
      onSubrequest: () => budget.trySpendWork(1),
    });
    if (!res.ok) continue;
    const sig = extractCandidateFromDetailHtml(res.body, res.finalUrl);
    if (sig) {
      latestSignal = sig;
      break;
    }
  }

  const targetWebsite = latestSignal?.website_url || existing.website_url;
  const websiteReachable = budget.canSpendWork(2)
    ? await verifyWebsiteReachability(targetWebsite, 3000, () => budget.trySpendWork(1))
    : false;

  let conflicts = [...existing.conflicts];
  let nextTags = [...existing.server_tags];
  let nextFeatures = [...existing.features];

  if (latestSignal) {
    conflicts = detectAndMergeConflicts(existing, latestSignal, 'Yeniden Doğrulama');
    nextTags = [...new Set([...existing.server_tags, ...latestSignal.server_tags])];
    nextFeatures = [...new Set([...existing.features, ...latestSignal.features])].slice(0, 10);
  }

  const nextDiscord = existing.discord_url || latestSignal?.discord_url || null;
  const nextOpenDate = existing.opening_date || latestSignal?.opening_date || null;
  const nextOpenTime = existing.opening_time || latestSignal?.opening_time || null;
  const nextMaxLevel = existing.max_level || latestSignal?.max_level || null;
  const nextDesc = existing.description || latestSignal?.description || null;
  const nextLogo = existing.logo_url || latestSignal?.logo_url || null;
  const nextTagList = nextTags.length ? nextTags : ['Diğer'];

  const evidence = evaluateRealServerEvidence({
    server_name: existing.server_name,
    observed_title: latestSignal?.observed_title,
    website_url: targetWebsite,
    promotion_url: existing.promotion_url,
    discord_url: nextDiscord,
    opening_date: nextOpenDate,
    max_level: nextMaxLevel,
    server_tags: nextTagList,
    description: nextDesc,
    has_registration_or_download:
      latestSignal?.has_registration_or_download ||
      existing.evidence_flags.includes('registration_or_launch_signals'),
  });

  const independentSourceCount = computeIndependentSourceCount(existing.sources, existing.source_count);
  const openingStatus = classifyOpeningStatusTrt({
    opening_date: nextOpenDate,
    opening_time: nextOpenTime,
    conflicts,
  });

  const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
    sourceReliability: 75,
    serverName: existing.server_name,
    websiteUrl: targetWebsite,
    websiteReachable,
    promotionUrl: existing.promotion_url,
    openingDate: nextOpenDate,
    openingDateConfirmed: existing.opening_date_confirmed || Boolean(latestSignal?.opening_date_confirmed),
    discordUrl: nextDiscord,
    maxLevel: nextMaxLevel,
    serverTags: nextTagList,
    independentSourceCount,
    conflictsCount: conflicts.length,
    duplicateRiskCount: existing.duplicate_warnings.length,
    isRealServer: evidence.is_real_server,
    hasRegistrationOrDownload: evidence.evidence_flags.includes('registration_or_launch_signals'),
  });

  const missingFields = computeMissingFields({
    website_url: targetWebsite,
    discord_url: nextDiscord,
    opening_date: nextOpenDate,
    max_level: nextMaxLevel,
    description: nextDesc,
    logo_url: nextLogo,
  });

  const updated = (await store.updateCandidate(existing.id, {
    website_url: targetWebsite,
    canonical_domain: canonicalDomainFromUrl(targetWebsite) || existing.canonical_domain,
    discord_url: nextDiscord,
    discord_invite_code: extractDiscordCodeFromUrl(nextDiscord),
    opening_date: nextOpenDate,
    opening_time: nextOpenTime,
    opening_date_confirmed: existing.opening_date_confirmed || Boolean(latestSignal?.opening_date_confirmed),
    server_tags: nextTagList,
    server_type: nextTagList[0] || existing.server_type,
    max_level: nextMaxLevel,
    features: nextFeatures,
    description: nextDesc,
    logo_url: nextLogo,
    confidence_score: score,
    confidence_tier: confidenceTier,
    verification_status: verificationStatus,
    is_real_server: evidence.is_real_server,
    candidate_kind: evidence.candidate_kind,
    non_server_reason: evidence.non_server_reason,
    opening_status: openingStatus,
    evidence_flags: evidence.evidence_flags,
    independent_source_count: independentSourceCount,
    missing_fields: missingFields,
    conflicts,
    last_seen_at: new Date().toISOString(),
  }))!;

  const notes = `${checkedUrls.length} kaynak bağlantısı ve web sitesi erişilebilirliği (${
    websiteReachable ? 'erişilebilir' : 'doğrulanamadı'
  }) V2 kurallarıyla yeniden kontrol edildi.`;

  return { candidate: updated, checkedUrls, notes };
}

export interface ReclassifyBatchResult {
  processed: number;
  total: number;
  offset: number;
  nextOffset: number;
  hasMore: boolean;
  summary: {
    realServerCount: number;
    nonServerCount: number;
    duplicateWarnedCount: number;
    conflictedCount: number;
    pastOpenedCount: number;
    strongCount: number;
  };
}

export async function reclassifyExistingCandidates(
  store: DiscoveryStore,
  options: { offset?: number; limit?: number } = {}
): Promise<ReclassifyBatchResult> {
  const offset = Math.max(0, Number(options.offset ?? 0));
  const limit = Math.min(10, Math.max(1, Number(options.limit ?? 8)));

  const matchPool = await store.findCandidateMatchPool();
  const sorted = [...matchPool.candidates].sort((a, b) => a.id - b.id);
  const activePool = sorted.filter((c) => c.status !== 'rejected');
  const batch = sorted.slice(offset, offset + limit);

  let realServerCount = 0;
  let nonServerCount = 0;
  let duplicateWarnedCount = 0;
  let conflictedCount = 0;
  let pastOpenedCount = 0;
  let strongCount = 0;

  for (const cand of batch) {
    const candSources = matchPool.existingSourcesByCandidate?.[cand.id] || [];
    const observedTitle = candSources.find(
      (s) => typeof s.extracted_data?.observed_title === 'string'
    )?.extracted_data.observed_title as string | undefined;
    const hasRegDl = candSources.some((s) => Boolean(s.extracted_data?.has_registration_or_download));

    const evidence = evaluateRealServerEvidence({
      server_name: cand.server_name,
      observed_title: observedTitle,
      website_url: cand.website_url,
      promotion_url: cand.promotion_url,
      discord_url: cand.discord_url,
      opening_date: cand.opening_date,
      max_level: cand.max_level,
      server_tags: cand.server_tags,
      description: cand.description,
      has_registration_or_download: hasRegDl,
    });

    const independentSourceCount = computeIndependentSourceCount(candSources, cand.source_count);
    const duplicateWarnings = detectDuplicateWarningsAmongCandidates(
      cand,
      cand.status === 'rejected' ? sorted : activePool,
      matchPool.publishedServers
    );

    const openingStatus = classifyOpeningStatusTrt({
      opening_date: cand.opening_date,
      opening_time: cand.opening_time,
      conflicts: cand.conflicts,
    });

    const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
      sourceReliability: 75,
      serverName: cand.server_name,
      websiteUrl: cand.website_url,
      websiteReachable: cand.verification_status === 'verified',
      promotionUrl: cand.promotion_url,
      openingDate: cand.opening_date,
      openingDateConfirmed: cand.opening_date_confirmed,
      discordUrl: cand.discord_url,
      maxLevel: cand.max_level,
      serverTags: cand.server_tags,
      independentSourceCount,
      conflictsCount: cand.conflicts.length,
      duplicateRiskCount: duplicateWarnings.length,
      isRealServer: evidence.is_real_server,
      hasRegistrationOrDownload: evidence.evidence_flags.includes('registration_or_launch_signals'),
    });

    const missingFields = computeMissingFields({
      website_url: cand.website_url,
      discord_url: cand.discord_url,
      opening_date: cand.opening_date,
      max_level: cand.max_level,
      description: cand.description,
      logo_url: cand.logo_url,
    });

    await store.updateCandidate(cand.id, {
      normalized_name: normalizeServerName(cand.server_name) || cand.normalized_name,
      confidence_score: score,
      confidence_tier: confidenceTier,
      verification_status: verificationStatus,
      is_real_server: evidence.is_real_server,
      candidate_kind: evidence.candidate_kind,
      non_server_reason: evidence.non_server_reason,
      opening_status: openingStatus,
      evidence_flags: evidence.evidence_flags,
      independent_source_count: independentSourceCount,
      duplicate_warnings: duplicateWarnings,
      missing_fields: missingFields,
    });

    if (evidence.is_real_server) realServerCount += 1;
    else nonServerCount += 1;
    if (duplicateWarnings.length > 0) duplicateWarnedCount += 1;
    if (cand.conflicts.length > 0 || verificationStatus === 'conflicted') conflictedCount += 1;
    if (openingStatus === 'past_opened') pastOpenedCount += 1;
    if (confidenceTier === 'strong' && verificationStatus !== 'conflicted') strongCount += 1;
  }

  const nextOffset = offset + batch.length;
  return {
    processed: batch.length,
    total: sorted.length,
    offset,
    nextOffset,
    hasMore: nextOffset < sorted.length,
    summary: {
      realServerCount,
      nonServerCount,
      duplicateWarnedCount,
      conflictedCount,
      pastOpenedCount,
      strongCount,
    },
  };
}
