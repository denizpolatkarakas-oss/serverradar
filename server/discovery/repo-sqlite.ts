import { isAutoMetricsEnabled } from '../auto-metrics.ts';
import { db } from '../db.ts';
import type { EntityId } from '../store-types.ts';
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
  sources?: DiscoveryCandidateSource[]
): DiscoveryCandidate {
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
    published_server_id: row.published_server_id != null ? Number(row.published_server_id) : null,
    published_server_slug: row.published_server_slug ? String(row.published_server_slug) : null,
    rejection_reason: row.rejection_reason ? String(row.rejection_reason) : null,
    rejected_count: Number(row.rejected_count ?? 0),
    last_rejected_at: row.last_rejected_at ? String(row.last_rejected_at) : null,
    reviewed_by: row.reviewed_by != null ? Number(row.reviewed_by) : null,
    reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };

  const v2 = deriveCandidateV2Fallback(
    {
      ...base,
      confidence_tier: row.confidence_tier
        ? (String(row.confidence_tier) as DiscoveryCandidate['confidence_tier'])
        : null,
      is_real_server:
        row.is_real_server !== undefined && row.is_real_server !== null
          ? Boolean(row.is_real_server)
          : null,
      candidate_kind: row.candidate_kind
        ? (String(row.candidate_kind) as DiscoveryCandidate['candidate_kind'])
        : null,
      non_server_reason:
        row.non_server_reason !== undefined
          ? row.non_server_reason
            ? String(row.non_server_reason)
            : null
          : undefined,
      opening_status: row.opening_status
        ? (String(row.opening_status) as DiscoveryCandidate['opening_status'])
        : null,
      evidence_flags:
        row.evidence_flags !== undefined ? parseJson<string[]>(row.evidence_flags, []) : null,
      independent_source_count:
        row.independent_source_count != null ? Number(row.independent_source_count) : null,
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

function recoverSqliteStaleScan(scan: DiscoveryScan, staleAfterMs = 90 * 1000): DiscoveryScan {
  if (scan.status !== 'running') return scan;
  if (Date.now() - parseTimestampMs(scan.updated_at) <= staleAfterMs) return scan;
  const qLen = scan.cursor_state.queue.length;
  const pLen = scan.cursor_state.pending_signals?.length || 0;
  const summary = `Önceki tarama oturumu kesintiye uğradığı için güvenli şekilde duraklatıldı (${scan.pages_checked} sayfa işlendi; kuyrukta ${qLen} sayfa, ${pLen} aday sinyali bekliyor).`;
  const nowIso = new Date().toISOString();
  db.prepare(
    "UPDATE discovery_scans SET status = 'paused', summary = ?, updated_at = ? WHERE id = ? AND status = 'running'"
  ).run(summary, nowIso, scan.id);
  const refreshed = db.prepare('SELECT * FROM discovery_scans WHERE id = ?').get(scan.id) as
    | Record<string, unknown>
    | undefined;
  return refreshed ? mapScan(refreshed) : { ...scan, status: 'paused', summary, updated_at: nowIso };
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

export function createSqliteDiscoveryStore(options?: {
  autoMetricsEnabled?: boolean;
}): DiscoveryStore {
  const resolveAutoEnabled = () => options?.autoMetricsEnabled ?? isAutoMetricsEnabled();
  return {
    async checkSchemaReady() {
      return { ready: true };
    },

    async getSettings() {
      const row = db.prepare('SELECT * FROM discovery_settings WHERE id = 1').get() as Record<string, unknown> | undefined;
      if (!row) {
        db.prepare('INSERT INTO discovery_settings (id) VALUES (1)').run();
        return mapSettings(db.prepare('SELECT * FROM discovery_settings WHERE id = 1').get() as Record<string, unknown>);
      }
      return mapSettings(row);
    },

    async updateSettings(patch) {
      const cur = await this.getSettings();
      const next = {
        cron_enabled: patch.cron_enabled ?? cur.cron_enabled,
        cron_schedule: patch.cron_schedule ?? cur.cron_schedule,
        max_sources_per_scan: patch.max_sources_per_scan ?? cur.max_sources_per_scan,
        max_pages_per_source: patch.max_pages_per_source ?? cur.max_pages_per_source,
        max_pages_per_chunk: patch.max_pages_per_chunk ?? cur.max_pages_per_chunk,
        request_timeout_ms: patch.request_timeout_ms ?? cur.request_timeout_ms,
        per_domain_delay_ms: patch.per_domain_delay_ms ?? cur.per_domain_delay_ms,
        discover_new_sources: patch.discover_new_sources ?? cur.discover_new_sources,
        search_patterns: patch.search_patterns ?? cur.search_patterns,
      };
      db.prepare(`
        UPDATE discovery_settings SET
          cron_enabled = ?, cron_schedule = ?, max_sources_per_scan = ?, max_pages_per_source = ?,
          max_pages_per_chunk = ?, request_timeout_ms = ?, per_domain_delay_ms = ?,
          discover_new_sources = ?, search_patterns = ?, updated_at = datetime('now')
        WHERE id = 1
      `).run(
        next.cron_enabled ? 1 : 0,
        next.cron_schedule,
        next.max_sources_per_scan,
        next.max_pages_per_source,
        next.max_pages_per_chunk,
        next.request_timeout_ms,
        next.per_domain_delay_ms,
        next.discover_new_sources ? 1 : 0,
        JSON.stringify(next.search_patterns)
      );
      return this.getSettings();
    },

    async getOverviewStats(): Promise<DiscoveryOverviewStats> {
      const rawRows = db.prepare('SELECT * FROM discovery_candidates').all() as Array<Record<string, unknown>>;
      const mappedCands = rawRows.map((r) => mapCandidate(r));

      const now = Date.now();
      const todayMs = now - 24 * 3600000;
      const weekMs = now - 7 * 86400000;

      let realCandidatesCount = 0;
      let todayFound = 0;
      let weekFound = 0;
      let strongVerifiedCount = 0;
      let reviewNeededCount = 0;
      let conflictedCount = 0;
      let duplicateCount = 0;
      let pastOpenedCount = 0;
      let nonServerCount = 0;

      for (const c of mappedCands) {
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

      const sRows = db
        .prepare('SELECT is_active, approval_status, error_count FROM discovery_sources')
        .all() as Array<{ is_active: number; approval_status: string; error_count: number }>;
      const lastScanRow = db
        .prepare('SELECT * FROM discovery_scans ORDER BY started_at DESC, id DESC LIMIT 1')
        .get() as Record<string, unknown> | undefined;
      const unreadRow = db
        .prepare(
          "SELECT * FROM discovery_scans WHERE status = 'completed' AND notification_read = 0 ORDER BY id DESC LIMIT 1"
        )
        .get() as Record<string, unknown> | undefined;

      const lastScan = lastScanRow ? recoverSqliteStaleScan(mapScan(lastScanRow)) : null;

      return {
        totalCandidates: mappedCands.length,
        realCandidatesCount,
        todayFound,
        weekFound,
        newCount: mappedCands.filter((r) => r.status === 'new').length,
        pendingApprovalCount: mappedCands.filter((r) => r.status === 'pending_approval').length,
        publishedCount: mappedCands.filter((r) => r.status === 'published').length,
        rejectedCount: mappedCands.filter((r) => r.status === 'rejected').length,
        strongVerifiedCount,
        reviewNeededCount,
        conflictedCount,
        duplicateCount,
        pastOpenedCount,
        nonServerCount,
        scanErrorsCount: lastScan?.errors_count ?? 0,
        activeSourcesCount: sRows.filter((s) => Boolean(s.is_active) && s.approval_status === 'approved').length,
        pendingSourcesCount: sRows.filter((s) => s.approval_status === 'pending').length,
        errorSourcesCount: sRows.filter((s) => s.error_count > 0).length,
        lastScan,
        unreadScanNotification: unreadRow ? mapScan(unreadRow) : null,
      };
    },

    async listSources() {
      const rows = db.prepare('SELECT * FROM discovery_sources ORDER BY id DESC').all() as Array<
        Record<string, unknown>
      >;
      return rows.map(mapSource);
    },

    async getSourceById(id) {
      const row = db.prepare('SELECT * FROM discovery_sources WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      return row ? mapSource(row) : null;
    },

    async createSource(input) {
      const existing = db
        .prepare('SELECT * FROM discovery_sources WHERE base_url = ?')
        .get(input.base_url) as Record<string, unknown> | undefined;
      if (existing) {
        return { source: mapSource(existing), created: false };
      }
      const res = db
        .prepare(`
          INSERT INTO discovery_sources (
            name, base_url, source_type, is_active, requires_approval, approval_status,
            reliability_score, crawl_interval_hours, discovered_from_url, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.name,
          input.base_url,
          input.source_type,
          (input.is_active ?? true) ? 1 : 0,
          (input.requires_approval ?? false) ? 1 : 0,
          input.approval_status ?? 'approved',
          input.reliability_score ?? 70,
          input.crawl_interval_hours ?? 24,
          input.discovered_from_url ?? null,
          input.notes ?? null
        );
      const created = db
        .prepare('SELECT * FROM discovery_sources WHERE id = ?')
        .get(Number(res.lastInsertRowid)) as Record<string, unknown>;
      return { source: mapSource(created), created: true };
    },

    async updateSource(id, patch) {
      const existing = await this.getSourceById(id);
      if (!existing) return null;
      const merged = { ...existing, ...patch };
      db.prepare(`
        UPDATE discovery_sources SET
          name = ?, base_url = ?, source_type = ?, is_active = ?, requires_approval = ?,
          approval_status = ?, reliability_score = ?, crawl_interval_hours = ?,
          last_scanned_at = ?, last_success_at = ?, last_error = ?, error_count = ?, notes = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        merged.name,
        merged.base_url,
        merged.source_type,
        merged.is_active ? 1 : 0,
        merged.requires_approval ? 1 : 0,
        merged.approval_status,
        merged.reliability_score,
        merged.crawl_interval_hours,
        merged.last_scanned_at,
        merged.last_success_at,
        merged.last_error,
        merged.error_count,
        merged.notes,
        id
      );
      return this.getSourceById(id);
    },

    async deleteSource(id) {
      const res = db.prepare('DELETE FROM discovery_sources WHERE id = ?').run(id);
      return res.changes > 0;
    },

    async listCandidates(params) {
      const clauses: string[] = [];
      const args: Array<string | number> = [];
      if (params?.status && params.status !== 'all') {
        clauses.push('dc.status = ?');
        args.push(params.status);
      }
      if (params?.q && params.q.trim()) {
        clauses.push('(dc.server_name LIKE ? OR dc.canonical_domain LIKE ?)');
        const like = `%${params.q.trim()}%`;
        args.push(like, like);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT dc.*, s.slug AS published_server_slug
           FROM discovery_candidates dc
           LEFT JOIN servers s ON s.id = dc.published_server_id
           ${where}
           ORDER BY dc.last_seen_at DESC, dc.id DESC
           LIMIT ?`
        )
        .all(...args, params?.limit ?? 150) as Array<Record<string, unknown>>;

      return rows.map((r) => {
        const id = Number(r.id);
        const srcRows = db
          .prepare('SELECT * FROM discovery_candidate_sources WHERE candidate_id = ? ORDER BY last_checked_at DESC')
          .all(id) as Array<Record<string, unknown>>;
        return mapCandidate(r, srcRows.map(mapCandidateSource));
      });
    },

    async getCandidatesByIds(ids) {
      if (!ids.length) return [];
      const placeholders = ids.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT dc.*, s.slug AS published_server_slug
           FROM discovery_candidates dc
           LEFT JOIN servers s ON s.id = dc.published_server_id
           WHERE dc.id IN (${placeholders})`
        )
        .all(...ids) as Array<Record<string, unknown>>;
      return rows.map((r) => mapCandidate(r));
    },

    async getCandidateWithSources(id) {
      const row = db
        .prepare(
          `SELECT dc.*, s.slug AS published_server_slug
           FROM discovery_candidates dc
           LEFT JOIN servers s ON s.id = dc.published_server_id
           WHERE dc.id = ?`
        )
        .get(id) as Record<string, unknown> | undefined;
      if (!row) return null;
      const srcRows = db
        .prepare('SELECT * FROM discovery_candidate_sources WHERE candidate_id = ? ORDER BY last_checked_at DESC')
        .all(id) as Array<Record<string, unknown>>;
      return mapCandidate(row, srcRows.map(mapCandidateSource));
    },

    async findCandidateMatchPool() {
      const cRows = db
        .prepare('SELECT * FROM discovery_candidates ORDER BY last_seen_at DESC LIMIT 500')
        .all() as Array<Record<string, unknown>>;
      const sRows = db
        .prepare(
          "SELECT id, name, slug, website_url, discord_url FROM servers WHERE COALESCE(listing_status, 'active') = 'active' LIMIT 500"
        )
        .all() as Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>;
      const csRows = db
        .prepare('SELECT * FROM discovery_candidate_sources LIMIT 2000')
        .all() as Array<Record<string, unknown>>;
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
        candidates: cRows.map((r) => mapCandidate(r, existingSourcesByCandidate[Number(r.id)])),
        publishedServers: sRows,
        existingSourceUrlsByCandidate,
        existingSourcesByCandidate,
      };
    },

    async createCandidate(data) {
      const res = db
        .prepare(`
          INSERT INTO discovery_candidates (
            normalized_name, canonical_domain, server_name, website_url, promotion_url,
            discord_url, discord_invite_code, opening_date, opening_time, opening_date_confirmed,
            server_type, server_tags, max_level, features, description, logo_url,
            confidence_score, confidence_tier, status, verification_status, is_real_server,
            candidate_kind, non_server_reason, opening_status, evidence_flags,
            independent_source_count, missing_fields, conflicts, duplicate_warnings,
            source_count, first_discovered_at, last_seen_at,
            published_server_id, rejection_reason, rejected_count, last_rejected_at,
            reviewed_by, reviewed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          data.normalized_name,
          data.canonical_domain,
          data.server_name,
          data.website_url,
          data.promotion_url,
          data.discord_url,
          data.discord_invite_code,
          data.opening_date,
          data.opening_time,
          data.opening_date_confirmed ? 1 : 0,
          data.server_type,
          JSON.stringify(data.server_tags),
          data.max_level,
          JSON.stringify(data.features),
          data.description,
          data.logo_url,
          data.confidence_score,
          data.confidence_tier,
          data.status,
          data.verification_status,
          data.is_real_server ? 1 : 0,
          data.candidate_kind,
          data.non_server_reason,
          data.opening_status,
          JSON.stringify(data.evidence_flags || []),
          data.independent_source_count ?? 1,
          JSON.stringify(data.missing_fields),
          JSON.stringify(data.conflicts),
          JSON.stringify(data.duplicate_warnings),
          data.source_count,
          data.first_discovered_at,
          data.last_seen_at,
          data.published_server_id,
          data.rejection_reason,
          data.rejected_count,
          data.last_rejected_at,
          data.reviewed_by != null ? Number(data.reviewed_by) : null,
          data.reviewed_at
        );
      return (await this.getCandidateWithSources(Number(res.lastInsertRowid)))!;
    },

    async updateCandidate(id, patch) {
      const cur = await this.getCandidateWithSources(id);
      if (!cur) return null;
      const m = { ...cur, ...patch };
      db.prepare(`
        UPDATE discovery_candidates SET
          normalized_name = ?, canonical_domain = ?, server_name = ?, website_url = ?, promotion_url = ?,
          discord_url = ?, discord_invite_code = ?, opening_date = ?, opening_time = ?,
          opening_date_confirmed = ?, server_type = ?, server_tags = ?, max_level = ?,
          features = ?, description = ?, logo_url = ?, confidence_score = ?, confidence_tier = ?,
          status = ?, verification_status = ?, is_real_server = ?, candidate_kind = ?,
          non_server_reason = ?, opening_status = ?, evidence_flags = ?, independent_source_count = ?,
          missing_fields = ?, conflicts = ?, duplicate_warnings = ?,
          source_count = ?, last_seen_at = ?, published_server_id = ?, rejection_reason = ?,
          rejected_count = ?, last_rejected_at = ?, reviewed_by = ?, reviewed_at = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `).run(
        m.normalized_name,
        m.canonical_domain,
        m.server_name,
        m.website_url,
        m.promotion_url,
        m.discord_url,
        m.discord_invite_code,
        m.opening_date,
        m.opening_time,
        m.opening_date_confirmed ? 1 : 0,
        m.server_type,
        JSON.stringify(m.server_tags),
        m.max_level,
        JSON.stringify(m.features),
        m.description,
        m.logo_url,
        m.confidence_score,
        m.confidence_tier,
        m.status,
        m.verification_status,
        m.is_real_server ? 1 : 0,
        m.candidate_kind,
        m.non_server_reason,
        m.opening_status,
        JSON.stringify(m.evidence_flags || []),
        m.independent_source_count ?? 1,
        JSON.stringify(m.missing_fields),
        JSON.stringify(m.conflicts),
        JSON.stringify(m.duplicate_warnings),
        m.source_count,
        m.last_seen_at,
        m.published_server_id,
        m.rejection_reason,
        m.rejected_count,
        m.last_rejected_at,
        m.reviewed_by != null ? Number(m.reviewed_by) : null,
        m.reviewed_at,
        id
      );
      return this.getCandidateWithSources(id);
    },

    async upsertCandidateSource(input) {
      db.prepare(`
        INSERT INTO discovery_candidate_sources (
          candidate_id, source_id, source_name, source_url, extracted_data, last_checked_at
        ) VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(candidate_id, source_url) DO UPDATE SET
          source_id = excluded.source_id,
          source_name = excluded.source_name,
          extracted_data = excluded.extracted_data,
          last_checked_at = datetime('now')
      `).run(
        input.candidate_id,
        input.source_id,
        input.source_name,
        input.source_url,
        JSON.stringify(input.extracted_data)
      );
    },

    async countCandidateSources(candidateId) {
      return (
        db
          .prepare('SELECT COUNT(*) as c FROM discovery_candidate_sources WHERE candidate_id = ?')
          .get(candidateId) as { c: number }
      ).c;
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
      const cand = await this.getCandidateWithSources(candidateId);
      if (!cand) throw new Error('Keşif adayı bulunamadı.');
      if (cand.published_server_id) {
        const srv = db
          .prepare('SELECT id, slug FROM servers WHERE id = ?')
          .get(cand.published_server_id) as { id: number; slug: string } | undefined;
        if (srv) return { serverId: srv.id, slug: srv.slug, alreadyPublished: true };
      }

      const catRows: PublishCategoryRow[] = (
        db.prepare('SELECT id, name FROM categories').all() as Array<Record<string, unknown>>
      ).map((r) => ({ id: Number(r.id), name: String(r.name || '') }));
      const existingServers: ExistingServerSummary[] = (
        db
          .prepare("SELECT id, name, slug, website_url, COALESCE(listing_status, 'active') AS listing_status FROM servers")
          .all() as Array<Record<string, unknown>>
      ).map((row) => ({
        id: Number(row.id),
        name: String(row.name || ''),
        slug: String(row.slug || ''),
        website_url: String(row.website_url || ''),
        listing_status: row.listing_status != null ? String(row.listing_status) : 'active',
      }));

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
      const numericAdminId =
        Number.isInteger(Number(adminId)) && Number(adminId) > 0 ? Number(adminId) : null;

      db.exec('BEGIN IMMEDIATE');
      let serverId = 0;
      try {
        const res = db
          .prepare(`
            INSERT INTO servers (
              owner_id, category_id, name, slug, short_description, description,
              server_type, level_range, rates, opening_date, status, is_featured, is_sponsored,
              cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
              auto_boost_stage, auto_votes, auto_views,
              listing_status, published_at, listing_starts_at, listing_ends_at, expired_at, is_demo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'dragon', ?, ?, ?, '{}', ?, 0, 0, 'active', ?, ?, ?, NULL, 0)
          `)
          .run(
            numericAdminId,
            prepared.categoryId,
            prepared.name,
            uniqueSlug,
            prepared.shortDesc,
            prepared.description,
            prepared.serverType,
            prepared.levelRange,
            JSON.stringify({ exp: '%100', drop: '%100', yang: '%100' }),
            prepared.openingDateIso,
            prepared.status,
            prepared.isFeatured ? 1 : 0,
            prepared.coverImage,
            JSON.stringify([prepared.coverImage]),
            prepared.websiteUrl,
            prepared.discordUrl,
            initialStage,
            listingStartsAt,
            listingStartsAt,
            listingEndsAt
          );

        serverId = Number(res.lastInsertRowid);
        db.prepare(`
          UPDATE discovery_candidates SET
            server_name = ?,
            server_type = ?,
            max_level = ?,
            opening_date = ?,
            description = ?,
            website_url = ?,
            discord_url = ?,
            logo_url = ?,
            status = 'published',
            published_server_id = ?,
            reviewed_by = ?,
            reviewed_at = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(
          prepared.name,
          prepared.serverType,
          prepared.levelRange,
          prepared.rawOpenDate,
          prepared.description,
          prepared.websiteUrl,
          prepared.candidateDiscordUrl,
          prepared.candidateLogoUrl,
          serverId,
          numericAdminId,
          listingStartsAt,
          candidateId
        );
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }

      return { serverId, slug: uniqueSlug };
    },

    async bulkPublishCandidates(candidateIds, adminId) {
      const published: Array<{ id: number; serverName: string; serverId: number; slug: string }> = [];
      const skipped: Array<{ id: number; serverName?: string; reason: string; serverId?: number; slug?: string }> = [];
      const failed: Array<{ id: number; serverName?: string; reason: string }> = [];

      if (candidateIds.length === 0) {
        return { published, skipped, failed };
      }

      const cands = await this.getCandidatesByIds(candidateIds);
      const candMap = new Map<number, DiscoveryCandidate>(cands.map((c) => [c.id, c]));

      const catRows: PublishCategoryRow[] = (
        db.prepare('SELECT id, name FROM categories').all() as Array<Record<string, unknown>>
      ).map((r) => ({ id: Number(r.id), name: String(r.name || '') }));
      const existingServers: ExistingServerSummary[] = (
        db
          .prepare("SELECT id, name, slug, website_url, COALESCE(listing_status, 'active') AS listing_status FROM servers")
          .all() as Array<Record<string, unknown>>
      ).map((row) => ({
        id: Number(row.id),
        name: String(row.name || ''),
        slug: String(row.slug || ''),
        website_url: String(row.website_url || ''),
        listing_status: row.listing_status != null ? String(row.listing_status) : 'active',
      }));

      const serverById = new Map<number, ExistingServerSummary>();
      const usedSlugs = new Set<string>();
      for (const srv of existingServers) {
        serverById.set(srv.id, srv);
        if (srv.slug) usedSlugs.add(srv.slug.toLowerCase());
      }

      const numericAdminId =
        Number.isInteger(Number(adminId)) && Number(adminId) > 0 ? Number(adminId) : null;
      const initialStage = resolveAutoEnabled() ? 0 : -1;

      const insertStmt = db.prepare(`
        INSERT INTO servers (
          owner_id, category_id, name, slug, short_description, description,
          server_type, level_range, rates, opening_date, status, is_featured, is_sponsored,
          cover_image, logo_variant, screenshots, website_url, discord_url, social_links,
          auto_boost_stage, auto_votes, auto_views,
          listing_status, published_at, listing_starts_at, listing_ends_at, expired_at, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 'dragon', ?, ?, ?, '{}', ?, 0, 0, 'active', ?, ?, ?, NULL, 0)
      `);

      const updateCandStmt = db.prepare(`
        UPDATE discovery_candidates SET
          server_name = ?,
          server_type = ?,
          max_level = ?,
          opening_date = ?,
          description = ?,
          website_url = ?,
          discord_url = ?,
          logo_url = ?,
          status = 'published',
          published_server_id = ?,
          reviewed_by = ?,
          reviewed_at = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `);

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

        try {
          db.exec('BEGIN IMMEDIATE');
          const res = insertStmt.run(
            numericAdminId,
            prepared.categoryId,
            prepared.name,
            uniqueSlug,
            prepared.shortDesc,
            prepared.description,
            prepared.serverType,
            prepared.levelRange,
            JSON.stringify({ exp: '%100', drop: '%100', yang: '%100' }),
            prepared.openingDateIso,
            prepared.status,
            prepared.coverImage,
            JSON.stringify([prepared.coverImage]),
            prepared.websiteUrl,
            prepared.discordUrl,
            initialStage,
            listingStartsAt,
            listingStartsAt,
            listingEndsAt
          );
          const serverId = Number(res.lastInsertRowid);

          updateCandStmt.run(
            prepared.name,
            prepared.serverType,
            prepared.levelRange,
            prepared.rawOpenDate,
            prepared.description,
            prepared.websiteUrl,
            prepared.candidateDiscordUrl,
            prepared.candidateLogoUrl,
            serverId,
            numericAdminId,
            listingStartsAt,
            cand.id
          );
          db.exec('COMMIT');

          const newSrvSummary: ExistingServerSummary = {
            id: serverId,
            name: prepared.name,
            slug: uniqueSlug,
            website_url: prepared.websiteUrl,
            listing_status: 'active',
          };
          existingServers.push(newSrvSummary);
          serverById.set(newSrvSummary.id, newSrvSummary);
          usedSlugs.add(uniqueSlug.toLowerCase());

          published.push({
            id: cand.id,
            serverName: prepared.name,
            serverId,
            slug: uniqueSlug,
          });
        } catch (dbErr) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore rollback error
          }
          const reason = sanitizeDiscoveryLogError(dbErr);
          console.error('[DiscoveryBulkPublish] Aday yayınlama SQLite hatası:', {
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
      const row = db
        .prepare("SELECT * FROM discovery_scans WHERE status = 'running' ORDER BY id DESC LIMIT 1")
        .get() as Record<string, unknown> | undefined;
      if (!row) return null;
      const scan = mapScan(row);
      const recovered = recoverSqliteStaleScan(scan, staleAfterMs);
      if (recovered.status !== 'running') {
        return null;
      }
      return recovered;
    },

    async createScan(input) {
      const res = db
        .prepare(`
          INSERT INTO discovery_scans (scan_type, status, trigger_source, target_source_id, cursor_state)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(
          input.scan_type,
          input.status,
          input.trigger_source,
          input.target_source_id ?? null,
          JSON.stringify(input.cursor_state)
        );
      return (await this.getScanById(Number(res.lastInsertRowid)))!;
    },

    async getScanById(id) {
      const row = db.prepare('SELECT * FROM discovery_scans WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      return row ? recoverSqliteStaleScan(mapScan(row)) : null;
    },

    async updateScan(id, patch) {
      const curRow = db.prepare('SELECT * FROM discovery_scans WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      if (!curRow) return null;
      const cur = mapScan(curRow);
      const m = { ...cur, ...patch };
      db.prepare(`
        UPDATE discovery_scans SET
          status = ?, cursor_state = ?, completed_at = ?, duration_ms = ?,
          sources_checked = ?, pages_checked = ?, candidates_found = ?,
          candidates_updated = ?, duplicates_skipped = ?, new_sources_discovered = ?,
          errors_count = ?, summary = ?, notification_read = ?, updated_at = ?
        WHERE id = ?
      `).run(
        m.status,
        JSON.stringify(m.cursor_state),
        m.completed_at,
        m.duration_ms,
        m.sources_checked,
        m.pages_checked,
        m.candidates_found,
        m.candidates_updated,
        m.duplicates_skipped,
        m.new_sources_discovered,
        m.errors_count,
        m.summary,
        m.notification_read ? 1 : 0,
        new Date().toISOString(),
        id
      );
      const nextRow = db.prepare('SELECT * FROM discovery_scans WHERE id = ?').get(id) as
        | Record<string, unknown>
        | undefined;
      return nextRow ? mapScan(nextRow) : null;
    },

    async listScans(limit = 30) {
      const rows = db
        .prepare('SELECT * FROM discovery_scans ORDER BY id DESC LIMIT ?')
        .all(limit) as Array<Record<string, unknown>>;
      return rows.map((r) => recoverSqliteStaleScan(mapScan(r)));
    },

    async markScanNotificationsRead() {
      db.prepare('UPDATE discovery_scans SET notification_read = 1 WHERE notification_read = 0').run();
    },

    async appendScanLog(input) {
      db.prepare(`
        INSERT INTO discovery_scan_logs (scan_id, source_id, level, url, message, details)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        input.scan_id,
        input.source_id ?? null,
        input.level,
        input.url ?? null,
        input.message.slice(0, 500),
        JSON.stringify(input.details ?? {})
      );
    },

    async appendScanLogs(entries) {
      if (entries.length === 0) return;
      const stmt = db.prepare(`
        INSERT INTO discovery_scan_logs (scan_id, source_id, level, url, message, details)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const input of entries) {
        stmt.run(
          input.scan_id,
          input.source_id ?? null,
          input.level,
          input.url ?? null,
          input.message.slice(0, 500),
          JSON.stringify(input.details ?? {})
        );
      }
    },

    async listScanLogs(scanId, limit = 100) {
      const rows = db
        .prepare('SELECT * FROM discovery_scan_logs WHERE scan_id = ? ORDER BY id DESC LIMIT ?')
        .all(scanId, limit) as Array<Record<string, unknown>>;
      return rows.map(mapScanLog);
    },
  };
}
