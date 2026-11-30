import {
  detectAndMergeConflicts,
  extractDiscordCodeFromUrl,
  findCandidateMatches,
  normalizeServerName,
} from './dedupe.ts';
import {
  classifyServerTags,
  computeConfidenceScore,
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
  DiscoveryScan,
  DiscoveryScanType,
  DiscoverySettings,
  DiscoverySource,
  DiscoveryStore,
  ExtractedCandidateSignal,
  ScanCursorState,
  ScanCursorTask,
} from './types.ts';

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
}

export async function startDiscoveryScan(
  store: DiscoveryStore,
  options: {
    scanType: DiscoveryScanType;
    triggerSource: string;
    targetSourceId?: number;
    resumeScanId?: number;
  }
): Promise<ScanExecutionResult> {
  const activeLock = await store.getActiveRunningScan();
  if (activeLock) {
    return {
      conflict: true,
      scan: activeLock,
      message: `Şu anda devam eden bir tarama var (#${activeLock.id}). Eşzamanlı tarama engellendi.`,
    };
  }

  // Resume existing paused scan
  if (options.scanType === 'resume') {
    let targetScan: DiscoveryScan | null = null;
    if (options.resumeScanId) {
      targetScan = await store.getScanById(options.resumeScanId);
    } else {
      const recent = await store.listScans(10);
      targetScan = recent.find((s) => s.status === 'paused') || null;
    }

    if (!targetScan || targetScan.cursor_state.queue.length === 0) {
      throw new Error('Devam ettirilecek duraklatılmış bir tarama bulunamadı.');
    }

    return await stepDiscoveryScan(store, targetScan.id);
  }

  const settings = await store.getSettings();
  const allSources = await store.listSources();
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
    // manual or cron: pick active approved sources sorted by staleness then reliability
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
    visited_urls: [],
    touched_source_ids: [],
    failed_source_ids: [],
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
    return { scan: finalized, message: finalized.summary || 'Tarama tamamlandı.' };
  }

  const scan = await store.createScan({
    scan_type: options.scanType,
    status: 'running',
    trigger_source: options.triggerSource,
    target_source_id: options.targetSourceId ?? null,
    cursor_state: cursorState,
  });

  await store.appendScanLog({
    scan_id: scan.id,
    level: 'info',
    message: `Tarama başlatıldı (${options.scanType}, kuyrukta ${queue.length} başlangıç görevi).`,
  });

  return await stepDiscoveryScan(store, scan.id);
}

async function processExtractedSignal(
  store: DiscoveryStore,
  scanId: number,
  signal: ExtractedCandidateSignal,
  task: ScanCursorTask,
  matchPool: {
    candidates: DiscoveryCandidate[];
    publishedServers: Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>;
  },
  reachabilityCache: Map<string, boolean>,
  timeoutMs: number
): Promise<{ action: 'created' | 'updated' | 'skipped' }> {
  const match = findCandidateMatches(signal, matchPool.candidates, matchPool.publishedServers);

  // Already live in `servers` and not linked to a discovery candidate -> skip without re-queuing
  if (!match.exactCandidate && match.alreadyPublishedServer) {
    await store.appendScanLog({
      scan_id: scanId,
      source_id: task.source_id,
      level: 'info',
      url: signal.source_url,
      message: `Zaten yayındaki sunucu atlandı: ${signal.server_name} (yayın #${match.alreadyPublishedServer.id}).`,
    });
    return { action: 'skipped' };
  }

  // Verify website reachability (cached per URL in this chunk to stay within Worker subrequest budget)
  let websiteReachable = false;
  if (signal.website_url) {
    const cacheKey = signal.website_url.toLowerCase();
    if (reachabilityCache.has(cacheKey)) {
      websiteReachable = reachabilityCache.get(cacheKey)!;
    } else if (reachabilityCache.size < 8) {
      websiteReachable = await verifyWebsiteReachability(signal.website_url, Math.min(timeoutMs, 3500));
      reachabilityCache.set(cacheKey, websiteReachable);
    }
  }

  const nowIso = new Date().toISOString();

  if (match.exactCandidate) {
    const existing = match.exactCandidate;

    await store.upsertCandidateSource({
      candidate_id: existing.id,
      source_id: task.source_id,
      source_name: task.source_name,
      source_url: signal.source_url,
      extracted_data: {
        server_name: signal.server_name,
        website_url: signal.website_url,
        discord_url: signal.discord_url,
        opening_date: signal.opening_date,
        opening_time: signal.opening_time,
        server_tags: signal.server_tags,
        max_level: signal.max_level,
      },
    });

    const sourceCount = await store.countCandidateSources(existing.id);

    // Rejected-history suppression: never push back into 'new' or 'pending_approval' automatically
    if (existing.status === 'rejected') {
      await store.updateCandidate(existing.id, {
        last_seen_at: nowIso,
        source_count: sourceCount,
        rejected_count: existing.rejected_count + 1,
      });
      await store.appendScanLog({
        scan_id: scanId,
        source_id: task.source_id,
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
      return { action: 'skipped' };
    }

    const conflicts = detectAndMergeConflicts(existing, signal, task.source_name);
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

    const { score, verificationStatus } = computeConfidenceScore({
      sourceReliability: task.reliability_score,
      websiteUrl: nextWebsite,
      websiteReachable: websiteReachable || existing.verification_status === 'verified',
      promotionUrl: nextPromo,
      openingDateConfirmed: existing.opening_date_confirmed || signal.opening_date_confirmed,
      hasOpeningDate: Boolean(nextOpenDate),
      discordUrl: nextDiscord,
      sourceCount,
      conflictsCount: conflicts.length,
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
      verification_status: verificationStatus,
      missing_fields: missingFields,
      conflicts,
      duplicate_warnings: mergedWarnings.slice(0, 5),
      source_count: sourceCount,
      last_seen_at: nowIso,
    });

    if (updated) {
      const idx = matchPool.candidates.findIndex((c) => c.id === existing.id);
      if (idx !== -1) matchPool.candidates[idx] = updated;
    }

    return { action: 'updated' };
  }

  // Create brand new discovery candidate (never auto-published!)
  const tags = signal.server_tags.length > 0 ? signal.server_tags : classifyServerTags(signal.server_name);
  const { score, verificationStatus } = computeConfidenceScore({
    sourceReliability: task.reliability_score,
    websiteUrl: signal.website_url,
    websiteReachable,
    promotionUrl: signal.promotion_url,
    openingDateConfirmed: signal.opening_date_confirmed,
    hasOpeningDate: Boolean(signal.opening_date),
    discordUrl: signal.discord_url,
    sourceCount: 1,
    conflictsCount: 0,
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
    status: 'new',
    verification_status: verificationStatus,
    missing_fields: missingFields,
    conflicts: [],
    duplicate_warnings: match.suspectWarnings,
    source_count: 1,
    first_discovered_at: nowIso,
    last_seen_at: nowIso,
    published_server_id: null,
    rejection_reason: null,
    rejected_count: 0,
    last_rejected_at: null,
    reviewed_by: null,
    reviewed_at: null,
  });

  await store.upsertCandidateSource({
    candidate_id: created.id,
    source_id: task.source_id,
    source_name: task.source_name,
    source_url: signal.source_url,
    extracted_data: {
      server_name: signal.server_name,
      website_url: signal.website_url,
      discord_url: signal.discord_url,
      opening_date: signal.opening_date,
      opening_time: signal.opening_time,
      server_tags: signal.server_tags,
      max_level: signal.max_level,
    },
  });

  matchPool.candidates.unshift(created);
  return { action: 'created' };
}

export async function stepDiscoveryScan(
  store: DiscoveryStore,
  scanId: number,
  options: { maxPagesOverride?: number } = {}
): Promise<ScanExecutionResult> {
  const scan = await store.getScanById(scanId);
  if (!scan) {
    throw new Error('Tarama kaydı bulunamadı.');
  }
  if (scan.status === 'completed') {
    return { scan, message: scan.summary || 'Tarama zaten tamamlanmış.' };
  }

  const chunkStartMs = Date.now();
  await store.updateScan(scan.id, { status: 'running' });

  const settings: DiscoverySettings = await store.getSettings();
  const maxPagesChunk = Math.min(
    Math.max(options.maxPagesOverride ?? settings.max_pages_per_chunk, 1),
    10
  );

  const cursor: ScanCursorState = {
    queue: [...(scan.cursor_state.queue || [])],
    visited_urls: [...(scan.cursor_state.visited_urls || [])],
    touched_source_ids: [...(scan.cursor_state.touched_source_ids || [])],
    failed_source_ids: [...(scan.cursor_state.failed_source_ids || [])],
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

  const allSources = await store.listSources();
  const knownDomains = new Set<string>();
  for (const s of allSources) {
    const dom = canonicalDomainFromUrl(s.base_url);
    if (dom) knownDomains.add(dom);
  }

  const matchPool = await store.findCandidateMatchPool();
  const robotsCache = new Map<string, RobotsPolicy>();
  const reachabilityCache = new Map<string, boolean>();
  const lastDomainHit = new Map<string, number>();

  let pagesProcessed = 0;
  let candidatesFound = scan.candidates_found;
  let candidatesUpdated = scan.candidates_updated;
  let duplicatesSkipped = scan.duplicates_skipped;
  let newSourcesDiscovered = scan.new_sources_discovered;
  let errorsCount = scan.errors_count;

  try {
    while (cursor.queue.length > 0 && pagesProcessed < maxPagesChunk) {
      const task = cursor.queue.shift()!;
      if (visitedSet.has(task.url)) continue;

      const checkUrl = validateExternalCrawlUrl(task.url);
      if (!checkUrl.ok) {
        await store.appendScanLog({
          scan_id: scan.id,
          source_id: task.source_id,
          level: 'warn',
          url: task.url,
          message: `Güvenlik filtresi URL'yi engelledi: ${checkUrl.reason}`,
        });
        continue;
      }

      visitedSet.add(task.url);

      // Per-domain polite delay (capped so chunks finish within Worker limits)
      const dom = checkUrl.url.hostname.toLowerCase();
      const prevHit = lastDomainHit.get(dom);
      if (prevHit && settings.per_domain_delay_ms > 0) {
        const waitMs = Math.min(Math.max(settings.per_domain_delay_ms - (Date.now() - prevHit), 0), 750);
        if (waitMs > 0) await sleep(waitMs);
      }
      lastDomainHit.set(dom, Date.now());

      // Check robots.txt before crawling directory / page (except direct search pattern probe)
      if (task.kind !== 'search_query') {
        const policy = await fetchRobotsPolicy(task.url, robotsCache, Math.min(settings.request_timeout_ms, 3000));
        if (!isPathAllowedByRobots(policy, checkUrl.url.pathname)) {
          await store.appendScanLog({
            scan_id: scan.id,
            source_id: task.source_id,
            level: 'warn',
            url: task.url,
            message: 'robots.txt kuralı nedeniyle sayfa taraması atlandı.',
          });
          continue;
        }
      }

      pagesProcessed += 1;
      if (task.source_id != null) {
        touchedSourceSet.add(task.source_id);
      }

      const fetchRes = await safeFetchExternal(task.url, {
        timeoutMs: settings.request_timeout_ms,
      });

      if (!fetchRes.ok) {
        errorsCount += 1;
        if (task.source_id != null && task.kind === 'source_seed') {
          failedSourceSet.add(task.source_id);
          const existingSrc = allSources.find((s) => s.id === task.source_id);
          await store.updateSource(task.source_id, {
            last_scanned_at: new Date().toISOString(),
            last_error: fetchRes.error || `HTTP ${fetchRes.status}`,
            error_count: (existingSrc?.error_count ?? 0) + 1,
          });
        }
        await store.appendScanLog({
          scan_id: scan.id,
          source_id: task.source_id,
          level: fetchRes.blockedByChallenge ? 'warn' : 'error',
          url: task.url,
          message: fetchRes.error || `Sayfa alınamadı (HTTP ${fetchRes.status}).`,
        });
        continue;
      }

      // Successful fetch
      if (task.source_id != null && task.kind === 'source_seed') {
        await store.updateSource(task.source_id, {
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
          if (!visitedSet.has(hit.url)) {
            cursor.queue.push({
              kind: 'detail_page',
              source_id: null,
              source_name: `Arama (${task.query || 'Metin2'})`,
              reliability_score: 60,
              url: hit.url,
            });
          }
        }
        await store.appendScanLog({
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
        if (single) {
          extractedCandidates.push(single);
        }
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

      // Register newly discovered potential Metin2 sources (always requires admin approval!)
      if (settings.discover_new_sources && potentialSources.length > 0) {
        for (const pSrc of potentialSources) {
          const dom = canonicalDomainFromUrl(pSrc.url);
          if (!dom || knownDomains.has(dom)) continue;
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

          if (createdSrc.created) {
            knownDomains.add(dom);
            newSourcesDiscovered += 1;
            await store.appendScanLog({
              scan_id: scan.id,
              source_id: createdSrc.source.id,
              level: 'info',
              url: pSrc.url,
              message: `Yeni potansiyel kaynak keşfedildi ve yönetici onayına sunuldu: ${pSrc.name}`,
            });
          }
        }
      }

      // Process extracted server candidates
      for (const sig of extractedCandidates) {
        const outcome = await processExtractedSignal(
          store,
          scan.id,
          sig,
          task,
          matchPool,
          reachabilityCache,
          settings.request_timeout_ms
        );
        if (outcome.action === 'created') candidatesFound += 1;
        else if (outcome.action === 'updated') candidatesUpdated += 1;
        else duplicatesSkipped += 1;
      }

      await store.appendScanLog({
        scan_id: scan.id,
        source_id: task.source_id,
        level: 'info',
        url: fetchRes.finalUrl,
        message: `Sayfa işlendi (${task.source_name}): ${extractedCandidates.length} aday sinyali, ${detailLinks.length} detay bağlantısı.`,
      });
    }

    const nextCursor: ScanCursorState = {
      queue: cursor.queue,
      visited_urls: [...visitedSet].slice(-250),
      touched_source_ids: [...touchedSourceSet],
      failed_source_ids: [...failedSourceSet],
    };

    const elapsedChunk = Date.now() - chunkStartMs;
    const totalDuration = scan.duration_ms + elapsedChunk;
    const totalPages = scan.pages_checked + pagesProcessed;
    const isFinished = nextCursor.queue.length === 0;

    const summaryText = isFinished
      ? `Tarama tamamlandı: ${touchedSourceSet.size} kaynak, ${totalPages} sayfa tarandı; ${candidatesFound} yeni aday, ${candidatesUpdated} güncelleme, ${duplicatesSkipped} mükerrer/bastırılmış atlandı.`
      : `Adım tamamlandı (${totalPages} sayfa işlendi, kuyrukta ${nextCursor.queue.length} sayfa kaldı).`;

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

    if (isFinished) {
      await store.appendScanLog({
        scan_id: scan.id,
        level: 'info',
        message: summaryText,
      });
    }

    return { scan: updatedScan, message: summaryText };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Tarama sırasında beklenmeyen hata oluştu.';
    await store.appendScanLog({
      scan_id: scan.id,
      level: 'error',
      message: errMsg,
    });
    const failedScan = (await store.updateScan(scan.id, {
      status: 'failed',
      completed_at: new Date().toISOString(),
      duration_ms: scan.duration_ms + (Date.now() - chunkStartMs),
      errors_count: errorsCount + 1,
      summary: `Tarama hata ile durdu: ${errMsg}`,
      notification_read: false,
    }))!;
    return { scan: failedScan, message: failedScan.summary || errMsg };
  }
}

export async function runCronDiscoveryScan(
  store: DiscoveryStore
): Promise<{ skipped?: boolean; reason?: string; scan?: DiscoveryScan }> {
  const readiness = await store.checkSchemaReady();
  if (!readiness.ready) {
    return { skipped: true, reason: readiness.diagnostic || 'Keşif tabloları hazır değil.' };
  }

  const settings = await store.getSettings();
  if (!settings.cron_enabled) {
    return { skipped: true, reason: 'Otomatik günlük tarama (Cron) ayarlardan devre dışı bırakılmış.' };
  }

  // If a paused scan remains from an earlier run, resume it; otherwise start a fresh cron scan
  const recent = await store.listScans(5);
  const paused = recent.find((s) => s.status === 'paused' && s.cursor_state.queue.length > 0);
  const result = await startDiscoveryScan(store, {
    scanType: paused ? 'resume' : 'cron',
    triggerSource: 'cloudflare_cron',
    resumeScanId: paused?.id,
  });

  if (result.conflict) {
    return { skipped: true, reason: result.message, scan: result.scan };
  }
  return { scan: result.scan };
}

export async function recheckSingleCandidate(
  store: DiscoveryStore,
  candidateId: number
): Promise<{ candidate: DiscoveryCandidate; checkedUrls: string[]; notes: string }> {
  const existing = await store.getCandidateWithSources(candidateId);
  if (!existing) {
    throw new Error('Keşif adayı bulunamadı.');
  }

  const settings = await store.getSettings();
  const urlsToTry: string[] = [];
  if (existing.promotion_url) urlsToTry.push(existing.promotion_url);
  for (const s of existing.sources || []) {
    if (s.source_url && !urlsToTry.includes(s.source_url)) {
      urlsToTry.push(s.source_url);
    }
    if (urlsToTry.length >= 3) break;
  }

  let latestSignal: ExtractedCandidateSignal | null = null;
  const checkedUrls: string[] = [];

  for (const url of urlsToTry) {
    const valid = validateExternalCrawlUrl(url);
    if (!valid.ok) continue;
    checkedUrls.push(url);
    const res = await safeFetchExternal(url, { timeoutMs: settings.request_timeout_ms });
    if (!res.ok) continue;
    const sig = extractCandidateFromDetailHtml(res.body, res.finalUrl);
    if (sig) {
      latestSignal = sig;
      break;
    }
  }

  const targetWebsite = latestSignal?.website_url || existing.website_url;
  const websiteReachable = await verifyWebsiteReachability(targetWebsite, 3500);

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

  const { score, verificationStatus } = computeConfidenceScore({
    sourceReliability: 75,
    websiteUrl: targetWebsite,
    websiteReachable,
    promotionUrl: existing.promotion_url,
    openingDateConfirmed: existing.opening_date_confirmed || Boolean(latestSignal?.opening_date_confirmed),
    hasOpeningDate: Boolean(nextOpenDate),
    discordUrl: nextDiscord,
    sourceCount: Math.max(1, existing.source_count),
    conflictsCount: conflicts.length,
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
    server_tags: nextTags.length ? nextTags : ['Diğer'],
    server_type: nextTags[0] || existing.server_type,
    max_level: nextMaxLevel,
    features: nextFeatures,
    description: nextDesc,
    logo_url: nextLogo,
    confidence_score: score,
    verification_status: verificationStatus,
    missing_fields: missingFields,
    conflicts,
    last_seen_at: new Date().toISOString(),
  }))!;

  const notes = `${checkedUrls.length} kaynak bağlantısı ve web sitesi erişilebilirliği (${
    websiteReachable ? 'erişilebilir' : 'doğrulanamadı'
  }) yeniden kontrol edildi.`;

  return { candidate: updated, checkedUrls, notes };
}
