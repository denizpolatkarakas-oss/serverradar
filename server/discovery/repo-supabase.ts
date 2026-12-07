import { parseIstanbulInputToUtcIso } from '../../shared/timezone.ts';
import { isAutoMetricsEnabled } from '../auto-metrics.ts';
import type { EntityId } from '../store-types.ts';
import { getSupabaseServerClient, type SupabaseRuntimeEnv } from '../supabase.ts';
import {
  classifyOpeningStatusTrt,
  computeConfidenceScoreV2,
  computeIndependentSourceCount,
  deriveCandidateV2Fallback,
  evaluateRealServerEvidence,
} from './classifier.ts';
import { detectAndMergeConflicts, extractDiscordCodeFromUrl } from './dedupe.ts';
import { computeMissingFields } from './extractor.ts';
import {
  allocateUniquePublishSlug,
  findDuplicatePublishedServer,
  isUuidString,
  prepareCandidatePublishData,
  sanitizeDiscoveryLogError,
  type ExistingServerSummary,
  type PublishCategoryRow,
} from './publish-helpers.ts';
import { canonicalDomainFromUrl } from './security.ts';
import type {
  DiscoveryCandidate,
  DiscoveryCandidateSource,
  DiscoveryOverviewStats,
  DiscoveryScan,
  DiscoveryScanLog,
  DiscoverySettings,
  DiscoverySource,
  DiscoveryStore,
  ScanCursorState,
} from './types.ts';

const V2_CANDIDATE_COLUMNS = [
  'confidence_tier',
  'is_real_server',
  'candidate_kind',
  'non_server_reason',
  'opening_status',
  'evidence_flags',
  'independent_source_count',
] as const;

function isMissingV2ColumnError(err: { message?: string; code?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42703' || err.code === 'PGRST204') return true;
  const msg = String(err.message || '').toLowerCase();
  return V2_CANDIDATE_COLUMNS.some((col) => msg.includes(col));
}

function stripV2Columns(obj: Record<string, unknown>): Record<string, unknown> {
  const clone = { ...obj };
  for (const col of V2_CANDIDATE_COLUMNS) {
    delete clone[col];
  }
  return clone;
}

function parseJson<T>(val: unknown, fallback: T): T {
  if (val == null) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

interface PgErrorLike {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

function formatPgError(err: PgErrorLike | null, op: string): string {
  if (!err) return `Supabase bilinmeyen hata (${op})`;
  const parts = [sanitizeDiscoveryLogError(err.message)];
  if (err.details) {
    parts.push(`details=${sanitizeDiscoveryLogError(err.details)}`);
  }
  if (err.hint) {
    parts.push(`hint=${sanitizeDiscoveryLogError(err.hint)}`);
  }
  return `Supabase (${op}${err.code ? ` code=${err.code}` : ''}): ${parts.join(' | ')}`;
}

function assertOk<T>(res: { data: T; error: PgErrorLike | null }, op: string): T {
  if (res.error) throw new Error(formatPgError(res.error, op));
  return res.data;
}

function mapSource(row: Record<string, unknown>): DiscoverySource {
  return {
    id: Number(row.id),
    name: String(row.name),
    base_url: String(row.base_url),
    source_type: row.source_type as DiscoverySource['source_type'],
    is_active: Boolean(row.is_active),
    requires_approval: Boolean(row.requires_approval),
    approval_status: (row.approval_status || 'approved') as DiscoverySource['approval_status'],
    reliability_score: Number(row.reliability_score ?? 75),
    crawl_interval_hours: Number(row.crawl_interval_hours ?? 24),
    discovered_from_url: row.discovered_from_url ? String(row.discovered_from_url) : null,
    last_scanned_at: row.last_scanned_at ? String(row.last_scanned_at) : null,
    last_success_at: row.last_success_at ? String(row.last_success_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
    error_count: Number(row.error_count ?? 0),
    notes: row.notes ? String(row.notes) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapCandidate(
  row: Record<string, unknown>,
  slugMap?: Map<number, string>,
  sources?: DiscoveryCandidateSource[]
): DiscoveryCandidate {
  const pubId = row.published_server_id != null ? Number(row.published_server_id) : null;
  const base = {
    id: Number(row.id),
    normalized_name: String(row.normalized_name || ''),
    canonical_domain: row.canonical_domain ? String(row.canonical_domain) : null,
    server_name: String(row.server_name || ''),
    website_url: row.website_url ? String(row.website_url) : null,
    promotion_url: row.promotion_url ? String(row.promotion_url) : null,
    discord_url: row.discord_url ? String(row.discord_url) : null,
    discord_invite_code: row.discord_invite_code ? String(row.discord_invite_code) : null,
    opening_date: row.opening_date ? String(row.opening_date) : null,
    opening_time: row.opening_time ? String(row.opening_time) : null,
    opening_date_confirmed: Boolean(row.opening_date_confirmed),
    server_type: row.server_type ? String(row.server_type) : null,
    server_tags: parseJson<string[]>(row.server_tags, []),
    max_level: row.max_level ? String(row.max_level) : null,
    features: parseJson<string[]>(row.features, []),
    description: row.description ? String(row.description) : null,
    logo_url: row.logo_url ? String(row.logo_url) : null,
    confidence_score: Number(row.confidence_score ?? 0),
    status: row.status as DiscoveryCandidate['status'],
    verification_status: (row.verification_status || 'unverified') as DiscoveryCandidate['verification_status'],
    missing_fields: parseJson<string[]>(row.missing_fields, []),
    conflicts: parseJson(row.conflicts, []),
    duplicate_warnings: parseJson(row.duplicate_warnings, []),
    source_count: Number(row.source_count ?? 1),
    first_discovered_at: String(row.first_discovered_at),
    last_seen_at: String(row.last_seen_at),
    published_server_id: pubId,
    published_server_slug: pubId && slugMap ? slugMap.get(pubId) ?? null : null,
    rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
    rejected_count: Number(row.rejected_count ?? 0),
    last_rejected_at: row.last_rejected_at ? String(row.last_rejected_at) : null,
    reviewed_by: row.reviewed_by != null ? String(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };

  const v2 = deriveCandidateV2Fallback(
    {
      ...base,
      confidence_tier: row.confidence_tier ? (String(row.confidence_tier) as DiscoveryCandidate['confidence_tier']) : null,
      is_real_server: typeof row.is_real_server === 'boolean' ? row.is_real_server : null,
      candidate_kind: row.candidate_kind ? (String(row.candidate_kind) as DiscoveryCandidate['candidate_kind']) : null,
      non_server_reason: row.non_server_reason !== undefined ? (row.non_server_reason ? String(row.non_server_reason) : null) : undefined,
      opening_status: row.opening_status ? (String(row.opening_status) as DiscoveryCandidate['opening_status']) : null,
      evidence_flags: row.evidence_flags !== undefined ? parseJson<string[]>(row.evidence_flags, []) : null,
      independent_source_count: row.independent_source_count != null ? Number(row.independent_source_count) : null,
    },
    sources
  );

  return {
    ...base,
    ...v2,
    sources,
  };
}

function mapCandidateSource(row: Record<string, unknown>): DiscoveryCandidateSource {
  return {
    id: Number(row.id),
    candidate_id: Number(row.candidate_id),
    source_id: row.source_id != null ? Number(row.source_id) : null,
    source_name: String(row.source_name || ''),
    source_url: String(row.source_url),
    extracted_data: parseJson<Record<string, unknown>>(row.extracted_data, {}),
    discovered_at: String(row.discovered_at),
    last_checked_at: String(row.last_checked_at),
  };
}

function parseTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  const raw = String(ts).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw;
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function mapScan(row: Record<string, unknown>): DiscoveryScan {
  const parsedCursor = parseJson<Partial<ScanCursorState>>(row.cursor_state, {});
  const cursor_state: ScanCursorState = {
    queue: Array.isArray(parsedCursor.queue) ? parsedCursor.queue : [],
    pending_signals: Array.isArray(parsedCursor.pending_signals) ? parsedCursor.pending_signals : [],
    visited_urls: Array.isArray(parsedCursor.visited_urls) ? parsedCursor.visited_urls : [],
    touched_source_ids: Array.isArray(parsedCursor.touched_source_ids) ? parsedCursor.touched_source_ids : [],
    failed_source_ids: Array.isArray(parsedCursor.failed_source_ids) ? parsedCursor.failed_source_ids : [],
    robots_cache:
      parsedCursor.robots_cache && typeof parsedCursor.robots_cache === 'object'
        ? parsedCursor.robots_cache
        : {},
  };
  return {
    id: Number(row.id),
    scan_type: row.scan_type as DiscoveryScan['scan_type'],
    status: row.status as DiscoveryScan['status'],
    trigger_source: row.trigger_source ? String(row.trigger_source) : null,
    target_source_id: row.target_source_id != null ? Number(row.target_source_id) : null,
    cursor_state,
    started_at: String(row.started_at),
    completed_at: row.completed_at ? String(row.completed_at) : null,
    duration_ms: Number(row.duration_ms ?? 0),
    sources_checked: Number(row.sources_checked ?? 0),
    pages_checked: Number(row.pages_checked ?? 0),
    candidates_found: Number(row.candidates_found ?? 0),
    candidates_updated: Number(row.candidates_updated ?? 0),
    duplicates_skipped: Number(row.duplicates_skipped ?? 0),
    new_sources_discovered: Number(row.new_sources_discovered ?? 0),
    errors_count: Number(row.errors_count ?? 0),
    summary: row.summary ? String(row.summary) : null,
    notification_read: Boolean(row.notification_read),
    updated_at: String(row.updated_at),
  };
}

function mapScanLog(row: Record<string, unknown>): DiscoveryScanLog {
  return {
    id: Number(row.id),
    scan_id: Number(row.scan_id),
    source_id: row.source_id != null ? Number(row.source_id) : null,
    level: (row.level || 'info') as DiscoveryScanLog['level'],
    url: row.url ? String(row.url) : null,
    message: String(row.message),
    details: parseJson<Record<string, unknown>>(row.details, {}),
    created_at: String(row.created_at),
  };
}

function mapSettings(row: Record<string, unknown>): DiscoverySettings {
  return {
    id: Number(row.id ?? 1),
    cron_enabled: Boolean(row.cron_enabled),
    cron_schedule: String(row.cron_schedule || '0 3 * * *'),
    max_sources_per_scan: Number(row.max_sources_per_scan ?? 6),
    max_pages_per_source: Number(row.max_pages_per_source ?? 8),
    max_pages_per_chunk: Number(row.max_pages_per_chunk ?? 2),
    request_timeout_ms: Number(row.request_timeout_ms ?? 6000),
    per_domain_delay_ms: Number(row.per_domain_delay_ms ?? 450),
    discover_new_sources: Boolean(row.discover_new_sources ?? true),
    search_patterns: parseJson<string[]>(row.search_patterns, []),
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

export function createSupabaseDiscoveryStore(
  getEnv?: () => SupabaseRuntimeEnv,
  options?: { autoMetricsEnabled?: boolean }
): DiscoveryStore {
  const client = () => getSupabaseServerClient(getEnv?.());
  const resolveAutoEnabled = () => options?.autoMetricsEnabled ?? isAutoMetricsEnabled();

  return {
    async checkSchemaReady() {
      const sb = client();
      const res = await sb.from('discovery_sources').select('id').limit(1);
      if (res.error) {
        return {
          ready: false,
          diagnostic:
            'Supabase veritabanında keşif tabloları henüz oluşturulmamış. Lütfen supabase/migration_discovery.sql dosyasını Supabase SQL Editor içinde çalıştırın.',
        };
      }
      return { ready: true };
    },

    async getSettings() {
      const sb = client();
      const existing = assertOk(
        await sb.from('discovery_settings').select('*').eq('id', 1).maybeSingle(),
        'getSettings'
      );
      if (existing) return mapSettings(existing as Record<string, unknown>);
      const inserted = assertOk(
        await sb.from('discovery_settings').insert({ id: 1 }).select('*').single(),
        'getSettings:init'
      );
      return mapSettings(inserted as Record<string, unknown>);
    },

    async updateSettings(patch) {
      const sb = client();
      const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (patch.cron_enabled !== undefined) payload.cron_enabled = patch.cron_enabled;
      if (patch.cron_schedule !== undefined) payload.cron_schedule = patch.cron_schedule;
      if (patch.max_sources_per_scan !== undefined) payload.max_sources_per_scan = patch.max_sources_per_scan;
      if (patch.max_pages_per_source !== undefined) payload.max_pages_per_source = patch.max_pages_per_source;
      if (patch.max_pages_per_chunk !== undefined) payload.max_pages_per_chunk = patch.max_pages_per_chunk;
      if (patch.request_timeout_ms !== undefined) payload.request_timeout_ms = patch.request_timeout_ms;
      if (patch.per_domain_delay_ms !== undefined) payload.per_domain_delay_ms = patch.per_domain_delay_ms;
      if (patch.discover_new_sources !== undefined) payload.discover_new_sources = patch.discover_new_sources;
      if (patch.search_patterns !== undefined) payload.search_patterns = patch.search_patterns;

      const updated = assertOk(
        await sb.from('discovery_settings').update(payload).eq('id', 1).select('*').single(),
        'updateSettings'
      );
      return mapSettings(updated as Record<string, unknown>);
    },

    async getOverviewStats(): Promise<DiscoveryOverviewStats> {
      const sb = client();
      const now = Date.now();
      const todayMs = now - 24 * 3600000;
      const weekMs = now - 7 * 86400000;

      const [
        allCandRes,
        sourcesRes,
        lastScanRes,
        unreadNotifRes,
      ] = await Promise.all([
        sb.from('discovery_candidates').select('*').limit(1000),
        sb.from('discovery_sources').select('is_active, approval_status, error_count'),
        sb.from('discovery_scans').select('*').order('started_at', { ascending: false }).limit(1).maybeSingle(),
        sb
          .from('discovery_scans')
          .select('*')
          .eq('status', 'completed')
          .eq('notification_read', false)
          .order('completed_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const rawCandRows = (assertOk(allCandRes, 'overview:cands') || []) as Array<Record<string, unknown>>;
      const mappedCands = rawCandRows.map((r) => mapCandidate(r));

      let realCandidatesCount = 0;
      let todayFound = 0;
      let weekFound = 0;
      let newCount = 0;
      let pendingApprovalCount = 0;
      let publishedCount = 0;
      let rejectedCount = 0;
      let strongVerifiedCount = 0;
      let reviewNeededCount = 0;
      let conflictedCount = 0;
      let duplicateCount = 0;
      let pastOpenedCount = 0;
      let nonServerCount = 0;

      for (const c of mappedCands) {
        if (c.status === 'new') newCount += 1;
        else if (c.status === 'pending_approval') pendingApprovalCount += 1;
        else if (c.status === 'published') publishedCount += 1;
        else if (c.status === 'rejected') rejectedCount += 1;

        if (c.is_real_server) {
          realCandidatesCount += 1;
          const discoveredMs = parseTimestampMs(c.first_discovered_at);
          if (discoveredMs >= todayMs) todayFound += 1;
          if (discoveredMs >= weekMs) weekFound += 1;
        }

        if (c.status !== 'rejected') {
          if (!c.is_real_server) {
            nonServerCount += 1;
          } else {
            if (c.confidence_tier === 'strong' && c.verification_status !== 'conflicted') {
              strongVerifiedCount += 1;
            }
            if (
              c.status !== 'published' &&
              (c.confidence_tier === 'review' ||
                c.confidence_tier === 'low' ||
                c.missing_fields.length > 0 ||
                c.verification_status === 'partial' ||
                c.verification_status === 'unverified')
            ) {
              reviewNeededCount += 1;
            }
          }
          if (c.verification_status === 'conflicted' || c.conflicts.length > 0) {
            conflictedCount += 1;
          }
          if (c.duplicate_warnings.length > 0) {
            duplicateCount += 1;
          }
          if (c.opening_status === 'past_opened') {
            pastOpenedCount += 1;
          }
        }
      }

      const sRows = (assertOk(sourcesRes, 'overview:sources') || []) as Array<{
        is_active: boolean;
        approval_status: string;
        error_count: number;
      }>;
      let activeSourcesCount = 0;
      let pendingSourcesCount = 0;
      let errorSourcesCount = 0;
      for (const s of sRows) {
        if (s.is_active && s.approval_status === 'approved') activeSourcesCount += 1;
        if (s.approval_status === 'pending') pendingSourcesCount += 1;
        if (s.error_count > 0) errorSourcesCount += 1;
      }

      const lastScanData = assertOk(lastScanRes, 'overview:lastScan');
      const unreadData = assertOk(unreadNotifRes, 'overview:unread');

      let lastScan = lastScanData ? mapScan(lastScanData as Record<string, unknown>) : null;
      if (lastScan && lastScan.status === 'running' && Date.now() - parseTimestampMs(lastScan.updated_at) > 90 * 1000) {
        const qLen = lastScan.cursor_state.queue.length;
        const pLen = lastScan.cursor_state.pending_signals?.length || 0;
        const pausedSummary = `Önceki tarama oturumu kesintiye uğradığı için güvenli şekilde duraklatıldı (${lastScan.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`;
        const { data: recovered } = await sb
          .from('discovery_scans')
          .update({
            status: 'paused',
            summary: pausedSummary,
            updated_at: new Date().toISOString(),
          })
          .eq('id', lastScan.id)
          .eq('status', 'running')
          .select('*')
          .maybeSingle();
        if (recovered) {
          lastScan = mapScan(recovered as Record<string, unknown>);
        }
      }

      return {
        totalCandidates: mappedCands.length,
        realCandidatesCount,
        todayFound,
        weekFound,
        newCount,
        pendingApprovalCount,
        publishedCount,
        rejectedCount,
        strongVerifiedCount,
        reviewNeededCount,
        conflictedCount,
        duplicateCount,
        pastOpenedCount,
        nonServerCount,
        scanErrorsCount: lastScan?.errors_count ?? 0,
        activeSourcesCount,
        pendingSourcesCount,
        errorSourcesCount,
        lastScan,
        unreadScanNotification: unreadData ? mapScan(unreadData as Record<string, unknown>) : null,
      };
    },

    async listSources() {
      const sb = client();
      const rows =
        assertOk(
          await sb.from('discovery_sources').select('*').order('created_at', { ascending: false }),
          'listSources'
        ) || [];
      return rows.map((r) => mapSource(r as Record<string, unknown>));
    },

    async getSourceById(id) {
      const sb = client();
      const row = assertOk(
        await sb.from('discovery_sources').select('*').eq('id', id).maybeSingle(),
        'getSourceById'
      );
      return row ? mapSource(row as Record<string, unknown>) : null;
    },

    async createSource(input) {
      const sb = client();
      const existing = assertOk(
        await sb.from('discovery_sources').select('*').eq('base_url', input.base_url).maybeSingle(),
        'createSource:check'
      );
      if (existing) {
        return { source: mapSource(existing as Record<string, unknown>), created: false };
      }

      const created = assertOk(
        await sb
          .from('discovery_sources')
          .insert({
            name: input.name,
            base_url: input.base_url,
            source_type: input.source_type,
            is_active: input.is_active ?? true,
            requires_approval: input.requires_approval ?? false,
            approval_status: input.approval_status ?? 'approved',
            reliability_score: input.reliability_score ?? 70,
            crawl_interval_hours: input.crawl_interval_hours ?? 24,
            discovered_from_url: input.discovered_from_url ?? null,
            notes: input.notes ?? null,
          })
          .select('*')
          .single(),
        'createSource:insert'
      );
      return { source: mapSource(created as Record<string, unknown>), created: true };
    },

    async updateSource(id, patch) {
      const sb = client();
      const payload: Record<string, unknown> = {
        ...patch,
        updated_at: new Date().toISOString(),
      };
      const updated = assertOk(
        await sb.from('discovery_sources').update(payload).eq('id', id).select('*').maybeSingle(),
        'updateSource'
      );
      return updated ? mapSource(updated as Record<string, unknown>) : null;
    },

    async deleteSource(id) {
      const sb = client();
      const res = await sb.from('discovery_sources').delete().eq('id', id).select('id');
      if (res.error) throw new Error(formatPgError(res.error, 'deleteSource'));
      return Boolean(res.data && res.data.length > 0);
    },

    async listCandidates(params) {
      const sb = client();
      let q = sb.from('discovery_candidates').select('*');
      if (params?.status && params.status !== 'all') {
        q = q.eq('status', params.status);
      }
      if (params?.q && params.q.trim()) {
        const term = params.q.trim().replace(/[%_]/g, '');
        q = q.or(`server_name.ilike.%${term}%,canonical_domain.ilike.%${term}%`);
      }
      q = q.order('last_seen_at', { ascending: false }).limit(params?.limit ?? 150);
      const rows = (assertOk(await q, 'listCandidates') || []) as Array<Record<string, unknown>>;

      const candIds = rows.map((r) => Number(r.id));
      const pubIds = rows
        .map((r) => (r.published_server_id != null ? Number(r.published_server_id) : null))
        .filter((x): x is number => x !== null);

      const [srcLinks, srvSlugs] = await Promise.all([
        candIds.length
          ? sb.from('discovery_candidate_sources').select('*').in('candidate_id', candIds)
          : Promise.resolve({ data: [], error: null }),
        pubIds.length
          ? sb.from('servers').select('id, slug').in('id', pubIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const slugMap = new Map<number, string>();
      for (const s of (assertOk(srvSlugs, 'listCandidates:slugs') || []) as Array<{ id: number; slug: string }>) {
        slugMap.set(Number(s.id), String(s.slug));
      }

      const sourceMap = new Map<number, DiscoveryCandidateSource[]>();
      for (const l of (assertOk(srcLinks, 'listCandidates:sources') || []) as Array<Record<string, unknown>>) {
        const cid = Number(l.candidate_id);
        const list = sourceMap.get(cid) || [];
        list.push(mapCandidateSource(l));
        sourceMap.set(cid, list);
      }

      return rows.map((r) => {
        const id = Number(r.id);
        const sources = sourceMap.get(id) || [];
        return mapCandidate(r, slugMap, sources);
      });
    },

    async getCandidatesByIds(ids) {
      if (!ids.length) return [];
      const sb = client();
      const rows = (assertOk(
        await sb.from('discovery_candidates').select('*').in('id', ids),
        'getCandidatesByIds'
      ) || []) as Array<Record<string, unknown>>;
      return rows.map((r) => mapCandidate(r));
    },

    async getCandidateWithSources(id) {
      const sb = client();
      const row = assertOk(
        await sb.from('discovery_candidates').select('*').eq('id', id).maybeSingle(),
        'getCandidateWithSources'
      );
      if (!row) return null;

      const [srcRows, srvRow] = await Promise.all([
        sb
          .from('discovery_candidate_sources')
          .select('*')
          .eq('candidate_id', id)
          .order('last_checked_at', { ascending: false }),
        row.published_server_id
          ? sb.from('servers').select('id, slug').eq('id', Number(row.published_server_id)).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      const slugMap = new Map<number, string>();
      if (srvRow.data) {
        slugMap.set(Number((srvRow.data as { id: number }).id), String((srvRow.data as { slug: string }).slug));
      }
      const sources = ((assertOk(srcRows, 'getCandidate:sources') || []) as Array<Record<string, unknown>>).map(
        mapCandidateSource
      );
      return mapCandidate(row as Record<string, unknown>, slugMap, sources);
    },

    async findCandidateMatchPool() {
      const sb = client();
      const [cRes, sResPrimary, csRes] = await Promise.all([
        sb
          .from('discovery_candidates')
          .select('*')
          .order('last_seen_at', { ascending: false })
          .limit(500),
        sb
          .from('servers')
          .select('id, name, slug, website_url, discord_url')
          .eq('listing_status', 'active')
          .limit(500),
        sb.from('discovery_candidate_sources').select('*').limit(2000),
      ]);
      const sRes =
        sResPrimary.error && (sResPrimary.error.code === '42703' || sResPrimary.error.code === 'PGRST204')
          ? await sb.from('servers').select('id, name, slug, website_url, discord_url').limit(500)
          : sResPrimary;
      const cRows = (assertOk(cRes, 'matchPool:cands') || []) as Array<Record<string, unknown>>;
      const sRows = (assertOk(sRes, 'matchPool:srvs') || []) as Array<{
        id: number;
        name: string;
        slug: string;
        website_url: string;
        discord_url: string;
      }>;
      const csRows = (assertOk(csRes, 'matchPool:candSources') || []) as Array<Record<string, unknown>>;
      const existingSourceUrlsByCandidate: Record<number, string[]> = {};
      const existingSourcesByCandidate: Record<number, DiscoveryCandidateSource[]> = {};
      for (const rawCs of csRows) {
        const mappedSrc = mapCandidateSource(rawCs);
        const cid = mappedSrc.candidate_id;
        if (!existingSourceUrlsByCandidate[cid]) existingSourceUrlsByCandidate[cid] = [];
        if (!existingSourcesByCandidate[cid]) existingSourcesByCandidate[cid] = [];
        existingSourceUrlsByCandidate[cid].push(mappedSrc.source_url);
        existingSourcesByCandidate[cid].push(mappedSrc);
      }

      return {
        candidates: cRows.map((r) => mapCandidate(r, undefined, existingSourcesByCandidate[Number(r.id)])),
        publishedServers: sRows.map((r) => ({
          id: Number(r.id),
          name: String(r.name),
          slug: String(r.slug),
          website_url: String(r.website_url || ''),
          discord_url: String(r.discord_url || ''),
        })),
        existingSourceUrlsByCandidate,
        existingSourcesByCandidate,
      };
    },

    async createCandidate(data) {
      const sb = client();
      let res = await sb.from('discovery_candidates').insert(data).select('*').single();
      if (res.error && isMissingV2ColumnError(res.error)) {
        res = await sb
          .from('discovery_candidates')
          .insert(stripV2Columns(data as unknown as Record<string, unknown>))
          .select('*')
          .single();
      }
      const created = assertOk(res, 'createCandidate');
      return mapCandidate(created as Record<string, unknown>);
    },

    async updateCandidate(id, patch) {
      const sb = client();
      const payload = { ...patch, updated_at: new Date().toISOString() };
      let res = await sb.from('discovery_candidates').update(payload).eq('id', id).select('*').maybeSingle();
      if (res.error && isMissingV2ColumnError(res.error)) {
        res = await sb
          .from('discovery_candidates')
          .update(stripV2Columns(payload as Record<string, unknown>))
          .eq('id', id)
          .select('*')
          .maybeSingle();
      }
      const updated = assertOk(res, 'updateCandidate');
      return updated ? mapCandidate(updated as Record<string, unknown>) : null;
    },

    async upsertCandidateSource(input) {
      const sb = client();
      const nowIso = new Date().toISOString();
      assertOk(
        await sb
          .from('discovery_candidate_sources')
          .upsert(
            {
              candidate_id: input.candidate_id,
              source_id: input.source_id,
              source_name: input.source_name,
              source_url: input.source_url,
              extracted_data: input.extracted_data,
              last_checked_at: nowIso,
            },
            { onConflict: 'candidate_id,source_url' }
          ),
        'upsertCandidateSource'
      );
    },

    async countCandidateSources(candidateId) {
      const sb = client();
      const res = await sb
        .from('discovery_candidate_sources')
        .select('id', { count: 'exact', head: true })
        .eq('candidate_id', candidateId);
      if (res.error) throw new Error(formatPgError(res.error, 'countCandidateSources'));
      return res.count ?? 1;
    },

    async mergeCandidates(primaryId, duplicateIds, adminId) {
      const uniqueDupIds = [...new Set(duplicateIds.filter((id) => Number.isInteger(id) && id > 0 && id !== primaryId))];
      if (uniqueDupIds.length === 0) {
        throw new Error('Birleştirilecek geçerli mükerrer aday kimliği belirtilmedi.');
      }

      const primary = await this.getCandidateWithSources(primaryId);
      if (!primary) throw new Error('Ana keşif adayı bulunamadı.');

      let working: DiscoveryCandidate = { ...primary };
      let mergedSources = [...(primary.sources || [])];
      let conflicts = [...primary.conflicts];
      let tags = [...primary.server_tags];
      let features = [...primary.features];
      const nowIso = new Date().toISOString();

      for (const dupId of uniqueDupIds) {
        const dup = await this.getCandidateWithSources(dupId);
        if (!dup) continue;
        if (dup.status === 'published') {
          throw new Error(`Yayına alınmış aday (#${dup.id} - ${dup.server_name}) mükerrer olarak kapatılamaz.`);
        }

        for (const src of dup.sources || []) {
          await this.upsertCandidateSource({
            candidate_id: primaryId,
            source_id: src.source_id,
            source_name: src.source_name,
            source_url: src.source_url,
            extracted_data: src.extracted_data,
          });
          if (!mergedSources.some((ms) => ms.source_url === src.source_url)) {
            mergedSources.push({ ...src, candidate_id: primaryId });
          }
        }

        conflicts = detectAndMergeConflicts(
          { ...working, conflicts },
          {
            server_name: dup.server_name,
            website_url: dup.website_url,
            promotion_url: dup.promotion_url,
            discord_url: dup.discord_url,
            opening_date: dup.opening_date,
            opening_time: dup.opening_time,
            opening_date_confirmed: dup.opening_date_confirmed,
            server_tags: dup.server_tags,
            max_level: dup.max_level,
            features: dup.features,
            description: dup.description,
            logo_url: dup.logo_url,
            source_url: dup.promotion_url || dup.website_url || `Aday #${dup.id}`,
          },
          `Birleştirilen Aday (#${dup.id} ${dup.server_name})`
        );

        working = {
          ...working,
          website_url: working.website_url || dup.website_url,
          promotion_url: working.promotion_url || dup.promotion_url,
          discord_url: working.discord_url || dup.discord_url,
          opening_date: working.opening_date || dup.opening_date,
          opening_time: working.opening_time || dup.opening_time,
          opening_date_confirmed: working.opening_date_confirmed || dup.opening_date_confirmed,
          max_level: working.max_level || dup.max_level,
          description:
            working.description && working.description.length >= (dup.description?.length || 0)
              ? working.description
              : dup.description || working.description,
          logo_url: working.logo_url || dup.logo_url,
        };
        tags = [...new Set([...tags, ...dup.server_tags])].filter((t) => t !== 'Diğer' || tags.length === 0);
        features = [...new Set([...features, ...dup.features])].slice(0, 10);

        await this.updateCandidate(dup.id, {
          status: 'rejected',
          rejection_reason: `Mükerrer kayıt (#${primary.id} - ${primary.server_name}) ile birleştirildi.`,
          reviewed_by: adminId,
          reviewed_at: nowIso,
        });
      }

      const nextTags = tags.length > 0 ? tags : ['Diğer'];
      const filteredWarnings = working.duplicate_warnings.filter(
        (w) => !w.candidate_id || (!uniqueDupIds.includes(w.candidate_id) && w.candidate_id !== primaryId)
      );
      const sourceCount = Math.max(mergedSources.length, working.source_count);
      const independentSourceCount = computeIndependentSourceCount(mergedSources, sourceCount);
      const evidence = evaluateRealServerEvidence({
        server_name: working.server_name,
        website_url: working.website_url,
        promotion_url: working.promotion_url,
        discord_url: working.discord_url,
        opening_date: working.opening_date,
        max_level: working.max_level,
        server_tags: nextTags,
        description: working.description,
        has_registration_or_download: working.evidence_flags.includes('registration_or_launch_signals'),
      });
      const openingStatus = classifyOpeningStatusTrt({
        opening_date: working.opening_date,
        opening_time: working.opening_time,
        conflicts,
      });
      const { score, confidenceTier, verificationStatus } = computeConfidenceScoreV2({
        sourceReliability: 75,
        serverName: working.server_name,
        websiteUrl: working.website_url,
        websiteReachable: working.verification_status === 'verified',
        promotionUrl: working.promotion_url,
        openingDate: working.opening_date,
        openingDateConfirmed: working.opening_date_confirmed,
        discordUrl: working.discord_url,
        maxLevel: working.max_level,
        serverTags: nextTags,
        independentSourceCount,
        conflictsCount: conflicts.length,
        duplicateRiskCount: filteredWarnings.length,
        isRealServer: evidence.is_real_server,
        hasRegistrationOrDownload: evidence.evidence_flags.includes('registration_or_launch_signals'),
      });
      const missingFields = computeMissingFields({
        website_url: working.website_url,
        discord_url: working.discord_url,
        opening_date: working.opening_date,
        max_level: working.max_level,
        description: working.description,
        logo_url: working.logo_url,
      });

      await this.updateCandidate(primaryId, {
        canonical_domain: working.canonical_domain || canonicalDomainFromUrl(working.website_url),
        website_url: working.website_url,
        promotion_url: working.promotion_url,
        discord_url: working.discord_url,
        discord_invite_code: working.discord_invite_code || extractDiscordCodeFromUrl(working.discord_url),
        opening_date: working.opening_date,
        opening_time: working.opening_time,
        opening_date_confirmed: working.opening_date_confirmed,
        server_tags: nextTags,
        server_type: nextTags[0] || working.server_type,
        max_level: working.max_level,
        features,
        description: working.description,
        logo_url: working.logo_url,
        source_count: sourceCount,
        independent_source_count: independentSourceCount,
        confidence_score: score,
        confidence_tier: confidenceTier,
        verification_status: verificationStatus,
        is_real_server: evidence.is_real_server,
        candidate_kind: evidence.candidate_kind,
        non_server_reason: evidence.non_server_reason,
        opening_status: openingStatus,
        evidence_flags: evidence.evidence_flags,
        conflicts,
        duplicate_warnings: filteredWarnings,
        missing_fields: missingFields,
        last_seen_at: nowIso,
      });

      return (await this.getCandidateWithSources(primaryId))!;
    },

    async publishCandidateToServers(candidateId, adminId, overrides) {
      const sb = client();
      const candRow = assertOk(
        await sb.from('discovery_candidates').select('*').eq('id', candidateId).maybeSingle(),
        'publish:getCand'
      );
      if (!candRow) throw new Error('Keşif adayı bulunamadı.');

      const cand = mapCandidate(candRow as Record<string, unknown>);
      if (cand.published_server_id) {
        const srv = assertOk(
          await sb.from('servers').select('id, slug').eq('id', cand.published_server_id).maybeSingle(),
          'publish:existingSrv'
        );
        if (srv) {
          return {
            serverId: Number((srv as { id: number }).id),
            slug: String((srv as { slug: string }).slug),
            alreadyPublished: true,
          };
        }
      }

      const [catsRes, srvsPrimary] = await Promise.all([
        sb.from('categories').select('id, name'),
        sb.from('servers').select('id, name, slug, website_url, listing_status').limit(5000),
      ]);
      const srvsRes =
        srvsPrimary.error && (srvsPrimary.error.code === '42703' || srvsPrimary.error.code === 'PGRST204')
          ? await sb.from('servers').select('id, name, slug, website_url').limit(5000)
          : srvsPrimary;

      const catRows = (assertOk(catsRes, 'publish:cats') || []) as PublishCategoryRow[];
      const existingServers = (assertOk(srvsRes, 'publish:servers') || []).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: Number(row.id),
          name: String(row.name || ''),
          slug: String(row.slug || ''),
          website_url: String(row.website_url || ''),
          listing_status: row.listing_status != null ? String(row.listing_status) : 'active',
        } satisfies ExistingServerSummary;
      });

      const prepared = prepareCandidatePublishData(cand, overrides, catRows);
      const duplicate = findDuplicatePublishedServer(
        prepared.name,
        prepared.websiteUrl,
        existingServers
      );
      if (duplicate) {
        return {
          serverId: duplicate.id,
          slug: duplicate.slug,
          alreadyPublished: true,
          duplicateOfName: duplicate.name,
        };
      }

      const usedSlugs = new Set(existingServers.map((s) => s.slug.toLowerCase()));
      const uniqueSlug = allocateUniquePublishSlug(prepared.name, usedSlugs, cand.id);
      const initialStage = resolveAutoEnabled() ? 0 : -1;
      const listingStartsAt = new Date().toISOString();
      const listingEndsAt = new Date(Date.now() + 14 * 86400000).toISOString();
      const ownerUuid = isUuidString(adminId) ? String(adminId).trim() : null;

      const buildPayload = (slugValue: string): Record<string, unknown> => ({
        owner_id: ownerUuid,
        category_id: prepared.categoryId,
        name: prepared.name,
        slug: slugValue,
        short_description: prepared.shortDesc,
        description: prepared.description,
        server_type: prepared.serverType,
        level_range: prepared.levelRange,
        rates: { exp: '%100', drop: '%100', yang: '%100' },
        opening_date: prepared.openingDateIso,
        status: prepared.status,
        is_featured: prepared.isFeatured,
        is_sponsored: false,
        cover_image: prepared.coverImage,
        logo_variant: 'dragon',
        screenshots: [prepared.coverImage],
        website_url: prepared.websiteUrl,
        discord_url: prepared.discordUrl,
        social_links: {},
        auto_boost_stage: initialStage,
        auto_votes: 0,
        auto_views: 0,
        listing_status: 'active',
        published_at: listingStartsAt,
        listing_starts_at: listingStartsAt,
        listing_ends_at: listingEndsAt,
        expired_at: null,
        is_demo: false,
      });

      const insertWithFallback = async (slugValue: string) => {
        const payload = buildPayload(slugValue);
        let insRes = await sb.from('servers').insert(payload).select('id, slug').single();
        if (insRes.error && (insRes.error.code === '42703' || insRes.error.code === 'PGRST204')) {
          const {
            listing_status: _ls,
            published_at: _pa,
            listing_starts_at: _lsa,
            listing_ends_at: _lea,
            expired_at: _ea,
            ...withoutListingPayload
          } = payload;
          insRes = await sb.from('servers').insert(withoutListingPayload).select('id, slug').single();
          if (insRes.error && (insRes.error.code === '42703' || insRes.error.code === 'PGRST204')) {
            const {
              auto_boost_stage: _abs,
              auto_votes: _av,
              auto_views: _avw,
              ...fallbackPayload
            } = withoutListingPayload;
            insRes = await sb.from('servers').insert(fallbackPayload).select('id, slug').single();
          }
        }
        return insRes;
      };

      let insRes = await insertWithFallback(uniqueSlug);
      if (insRes.error && insRes.error.code === '23505') {
        const retrySlug = `${uniqueSlug.slice(0, 56)}-${cand.id}-${Date.now().toString(36)}`;
        insRes = await insertWithFallback(retrySlug);
      }
      const inserted = assertOk(insRes, 'publish:insertServer') as { id: number; slug: string };

      const nowIso = listingStartsAt;
      try {
        assertOk(
          await sb
            .from('discovery_candidates')
            .update({
              server_name: prepared.name,
              server_type: prepared.serverType,
              max_level: prepared.levelRange,
              opening_date: prepared.rawOpenDate,
              description: prepared.description,
              website_url: prepared.websiteUrl,
              discord_url: prepared.candidateDiscordUrl,
              logo_url: prepared.candidateLogoUrl,
              status: 'published',
              published_server_id: Number(inserted.id),
              reviewed_by: ownerUuid,
              reviewed_at: nowIso,
              updated_at: nowIso,
            })
            .eq('id', candidateId),
          'publish:updateCand'
        );
      } catch (updateErr) {
        const rollbackRes = await sb.from('servers').delete().eq('id', Number(inserted.id));
        if (rollbackRes.error) {
          console.error('[DiscoveryPublish] Rollback delete failed:', {
            candidateId,
            serverId: inserted.id,
            error: formatPgError(rollbackRes.error, 'publish:rollbackServer'),
          });
        }
        throw updateErr;
      }

      return { serverId: Number(inserted.id), slug: String(inserted.slug) };
    },

    async bulkPublishCandidates(candidateIds, adminId) {
      const sb = client();
      const published: Array<{ id: number; serverName: string; serverId: number; slug: string }> = [];
      const skipped: Array<{ id: number; serverName?: string; reason: string; serverId?: number; slug?: string }> = [];
      const failed: Array<{ id: number; serverName?: string; reason: string }> = [];

      if (candidateIds.length === 0) {
        return { published, skipped, failed };
      }

      // Single 3-query preflight keeps Cloudflare Worker subrequest usage minimal (2 per published item)
      const [candRes, catsRes, srvsPrimary] = await Promise.all([
        sb.from('discovery_candidates').select('*').in('id', candidateIds),
        sb.from('categories').select('id, name'),
        sb.from('servers').select('id, name, slug, website_url, listing_status').limit(5000),
      ]);
      const srvsRes =
        srvsPrimary.error && (srvsPrimary.error.code === '42703' || srvsPrimary.error.code === 'PGRST204')
          ? await sb.from('servers').select('id, name, slug, website_url').limit(5000)
          : srvsPrimary;

      const candRows = (assertOk(candRes, 'bulkPublish:getCands') || []) as Array<Record<string, unknown>>;
      const catRows = (assertOk(catsRes, 'bulkPublish:cats') || []) as PublishCategoryRow[];
      const existingServers: ExistingServerSummary[] = (
        assertOk(srvsRes, 'bulkPublish:servers') || []
      ).map((r) => {
        const row = r as Record<string, unknown>;
        return {
          id: Number(row.id),
          name: String(row.name || ''),
          slug: String(row.slug || ''),
          website_url: String(row.website_url || ''),
          listing_status: row.listing_status != null ? String(row.listing_status) : 'active',
        };
      });

      const candMap = new Map<number, DiscoveryCandidate>();
      for (const row of candRows) {
        const mapped = mapCandidate(row);
        candMap.set(mapped.id, mapped);
      }
      const serverById = new Map<number, ExistingServerSummary>();
      const usedSlugs = new Set<string>();
      for (const srv of existingServers) {
        serverById.set(srv.id, srv);
        if (srv.slug) usedSlugs.add(srv.slug.toLowerCase());
      }

      const ownerUuid = isUuidString(adminId) ? String(adminId).trim() : null;
      const initialStage = resolveAutoEnabled() ? 0 : -1;

      for (const id of candidateIds) {
        const cand = candMap.get(id);
        if (!cand) {
          skipped.push({ id, reason: 'Aday bulunamadı.' });
          continue;
        }

        if (cand.published_server_id) {
          const existingSrv = serverById.get(cand.published_server_id);
          if (existingSrv) {
            skipped.push({
              id,
              serverName: cand.server_name,
              serverId: existingSrv.id,
              slug: existingSrv.slug,
              reason: 'Zaten yayında.',
            });
            continue;
          }
        }
        if (cand.status === 'published' && cand.published_server_id) {
          skipped.push({
            id,
            serverName: cand.server_name,
            reason: 'Zaten yayında.',
          });
          continue;
        }

        if (!cand.is_real_server) {
          skipped.push({
            id,
            serverName: cand.server_name,
            reason: 'Gerçek sunucu olarak doğrulanmadığı için toplu yayına alınmadı.',
          });
          continue;
        }

        let prepared;
        try {
          prepared = prepareCandidatePublishData(cand, undefined, catRows);
        } catch (prepErr) {
          const reason = sanitizeDiscoveryLogError(prepErr);
          console.warn('[DiscoveryBulkPublish] Aday doğrulama hatası:', {
            candidateId: id,
            serverName: cand.server_name,
            reason,
          });
          failed.push({ id, serverName: cand.server_name, reason });
          continue;
        }

        const duplicate = findDuplicatePublishedServer(
          prepared.name,
          prepared.websiteUrl,
          existingServers
        );
        if (duplicate) {
          skipped.push({
            id,
            serverName: cand.server_name,
            serverId: duplicate.id,
            slug: duplicate.slug,
            reason: `Mükerrer sunucu: "${duplicate.name}" zaten yayında.`,
          });
          continue;
        }

        const uniqueSlug = allocateUniquePublishSlug(prepared.name, usedSlugs, cand.id);
        const listingStartsAt = new Date().toISOString();
        const listingEndsAt = new Date(Date.now() + 14 * 86400000).toISOString();

        const buildPayload = (slugValue: string): Record<string, unknown> => ({
          owner_id: ownerUuid,
          category_id: prepared.categoryId,
          name: prepared.name,
          slug: slugValue,
          short_description: prepared.shortDesc,
          description: prepared.description,
          server_type: prepared.serverType,
          level_range: prepared.levelRange,
          rates: { exp: '%100', drop: '%100', yang: '%100' },
          opening_date: prepared.openingDateIso,
          status: prepared.status,
          is_featured: false,
          is_sponsored: false,
          cover_image: prepared.coverImage,
          logo_variant: 'dragon',
          screenshots: [prepared.coverImage],
          website_url: prepared.websiteUrl,
          discord_url: prepared.discordUrl,
          social_links: {},
          auto_boost_stage: initialStage,
          auto_votes: 0,
          auto_views: 0,
          listing_status: 'active',
          published_at: listingStartsAt,
          listing_starts_at: listingStartsAt,
          listing_ends_at: listingEndsAt,
          expired_at: null,
          is_demo: false,
        });

        const insertWithFallback = async (slugValue: string) => {
          const payload = buildPayload(slugValue);
          let insRes = await sb.from('servers').insert(payload).select('id, slug').single();
          if (insRes.error && (insRes.error.code === '42703' || insRes.error.code === 'PGRST204')) {
            const {
              listing_status: _ls,
              published_at: _pa,
              listing_starts_at: _lsa,
              listing_ends_at: _lea,
              expired_at: _ea,
              ...withoutListingPayload
            } = payload;
            insRes = await sb.from('servers').insert(withoutListingPayload).select('id, slug').single();
            if (insRes.error && (insRes.error.code === '42703' || insRes.error.code === 'PGRST204')) {
              const {
                auto_boost_stage: _abs,
                auto_votes: _av,
                auto_views: _avw,
                ...fallbackPayload
              } = withoutListingPayload;
              insRes = await sb.from('servers').insert(fallbackPayload).select('id, slug').single();
            }
          }
          return insRes;
        };

        try {
          let insRes = await insertWithFallback(uniqueSlug);
          if (insRes.error && insRes.error.code === '23505') {
            const retrySlug = `${uniqueSlug.slice(0, 56)}-${cand.id}-${Date.now().toString(36)}`;
            insRes = await insertWithFallback(retrySlug);
          }
          const inserted = assertOk(insRes, 'bulkPublish:insertServer') as { id: number; slug: string };

          try {
            assertOk(
              await sb
                .from('discovery_candidates')
                .update({
                  server_name: prepared.name,
                  server_type: prepared.serverType,
                  max_level: prepared.levelRange,
                  opening_date: prepared.rawOpenDate,
                  description: prepared.description,
                  website_url: prepared.websiteUrl,
                  discord_url: prepared.candidateDiscordUrl,
                  logo_url: prepared.candidateLogoUrl,
                  status: 'published',
                  published_server_id: Number(inserted.id),
                  reviewed_by: ownerUuid,
                  reviewed_at: listingStartsAt,
                  updated_at: listingStartsAt,
                })
                .eq('id', cand.id),
              'bulkPublish:updateCand'
            );
          } catch (candUpdateErr) {
            const rollbackRes = await sb.from('servers').delete().eq('id', Number(inserted.id));
            if (rollbackRes.error) {
              console.error('[DiscoveryBulkPublish] Rollback delete failed:', {
                candidateId: cand.id,
                serverId: inserted.id,
                error: formatPgError(rollbackRes.error, 'bulkPublish:rollbackServer'),
              });
            }
            throw candUpdateErr;
          }

          const newSrvSummary: ExistingServerSummary = {
            id: Number(inserted.id),
            name: prepared.name,
            slug: String(inserted.slug),
            website_url: prepared.websiteUrl,
            listing_status: 'active',
          };
          existingServers.push(newSrvSummary);
          serverById.set(newSrvSummary.id, newSrvSummary);
          usedSlugs.add(newSrvSummary.slug.toLowerCase());

          published.push({
            id: cand.id,
            serverName: prepared.name,
            serverId: Number(inserted.id),
            slug: String(inserted.slug),
          });
        } catch (dbErr) {
          const reason = sanitizeDiscoveryLogError(dbErr);
          console.error('[DiscoveryBulkPublish] Aday yayınlama veritabanı hatası:', {
            candidateId: cand.id,
            serverName: prepared.name,
            error: reason,
          });
          failed.push({
            id: cand.id,
            serverName: prepared.name,
            reason,
          });
        }
      }

      return { published, skipped, failed };
    },

    async getActiveRunningScan(staleAfterMs = 90 * 1000) {
      const sb = client();
      const row = assertOk(
        await sb
          .from('discovery_scans')
          .select('*')
          .eq('status', 'running')
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        'getActiveRunningScan'
      );
      if (!row) return null;
      const scan = mapScan(row as Record<string, unknown>);
      const ageMs = Date.now() - parseTimestampMs(scan.updated_at);
      if (ageMs > staleAfterMs) {
        const qLen = scan.cursor_state.queue.length;
        const pLen = scan.cursor_state.pending_signals?.length || 0;
        // Recover stale lock safely as paused while preserving cursor_state intact
        await sb
          .from('discovery_scans')
          .update({
            status: 'paused',
            summary: `Önceki tarama oturumu kesintiye uğradığı için güvenli şekilde duraklatıldı (${scan.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', scan.id)
          .eq('status', 'running');
        return null;
      }
      return scan;
    },

    async createScan(input) {
      const sb = client();
      const created = assertOk(
        await sb
          .from('discovery_scans')
          .insert({
            scan_type: input.scan_type,
            status: input.status,
            trigger_source: input.trigger_source,
            target_source_id: input.target_source_id ?? null,
            cursor_state: input.cursor_state,
          })
          .select('*')
          .single(),
        'createScan'
      );
      return mapScan(created as Record<string, unknown>);
    },

    async getScanById(id) {
      const sb = client();
      const row = assertOk(
        await sb.from('discovery_scans').select('*').eq('id', id).maybeSingle(),
        'getScanById'
      );
      if (!row) return null;
      const scan = mapScan(row as Record<string, unknown>);
      if (scan.status === 'running' && Date.now() - parseTimestampMs(scan.updated_at) > 90 * 1000) {
        const qLen = scan.cursor_state.queue.length;
        const pLen = scan.cursor_state.pending_signals?.length || 0;
        const { data: recovered } = await sb
          .from('discovery_scans')
          .update({
            status: 'paused',
            summary: `Önceki tarama oturumu kesintiye uğradığı için güvenli şekilde duraklatıldı (${scan.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', scan.id)
          .eq('status', 'running')
          .select('*')
          .maybeSingle();
        if (recovered) return mapScan(recovered as Record<string, unknown>);
      }
      return scan;
    },

    async updateScan(id, patch) {
      const sb = client();
      const updated = assertOk(
        await sb
          .from('discovery_scans')
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select('*')
          .maybeSingle(),
        'updateScan'
      );
      return updated ? mapScan(updated as Record<string, unknown>) : null;
    },

    async listScans(limit = 30) {
      const sb = client();
      const rows =
        assertOk(
          await sb
            .from('discovery_scans')
            .select('*')
            .order('started_at', { ascending: false })
            .limit(limit),
          'listScans'
        ) || [];
      const scans = rows.map((r) => mapScan(r as Record<string, unknown>));
      const now = Date.now();
      for (let i = 0; i < scans.length; i += 1) {
        const sc = scans[i];
        if (sc.status === 'running' && now - parseTimestampMs(sc.updated_at) > 90 * 1000) {
          const qLen = sc.cursor_state.queue.length;
          const pLen = sc.cursor_state.pending_signals?.length || 0;
          const { data: recovered } = await sb
            .from('discovery_scans')
            .update({
              status: 'paused',
              summary: `Önceki tarama oturumu kesintiye uğradığı için güvenli şekilde duraklatıldı (${sc.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`,
              updated_at: new Date().toISOString(),
            })
            .eq('id', sc.id)
            .eq('status', 'running')
            .select('*')
            .maybeSingle();
          if (recovered) {
            scans[i] = mapScan(recovered as Record<string, unknown>);
          }
        }
      }
      return scans;
    },

    async markScanNotificationsRead() {
      const sb = client();
      assertOk(
        await sb
          .from('discovery_scans')
          .update({ notification_read: true })
          .eq('notification_read', false),
        'markScanNotificationsRead'
      );
    },

    async appendScanLog(input) {
      const sb = client();
      await sb.from('discovery_scan_logs').insert({
        scan_id: input.scan_id,
        source_id: input.source_id ?? null,
        level: input.level,
        url: input.url ?? null,
        message: input.message.slice(0, 500),
        details: input.details ?? {},
      });
    },

    async appendScanLogs(entries) {
      if (entries.length === 0) return;
      const sb = client();
      await sb.from('discovery_scan_logs').insert(
        entries.map((input) => ({
          scan_id: input.scan_id,
          source_id: input.source_id ?? null,
          level: input.level,
          url: input.url ?? null,
          message: input.message.slice(0, 500),
          details: input.details ?? {},
        }))
      );
    },

    async listScanLogs(scanId, limit = 100) {
      const sb = client();
      const rows =
        assertOk(
          await sb
            .from('discovery_scan_logs')
            .select('*')
            .eq('scan_id', scanId)
            .order('id', { ascending: false })
            .limit(limit),
          'listScanLogs'
        ) || [];
      return rows.map((r) => mapScanLog(r as Record<string, unknown>));
    },
  };
}
