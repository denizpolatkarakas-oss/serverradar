import { slugifyTr } from '../auth.ts';
import { db } from '../db.ts';
import type { EntityId } from '../store-types.ts';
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

function mapCandidate(row: Record<string, unknown>): DiscoveryCandidate {
  return {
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

export function createSqliteDiscoveryStore(): DiscoveryStore {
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
      const cRows = db.prepare('SELECT status FROM discovery_candidates').all() as Array<{ status: string }>;
      const todayCount = (
        db
          .prepare("SELECT COUNT(*) as c FROM discovery_candidates WHERE first_discovered_at >= datetime('now', '-1 day')")
          .get() as { c: number }
      ).c;
      const weekCount = (
        db
          .prepare("SELECT COUNT(*) as c FROM discovery_candidates WHERE first_discovered_at >= datetime('now', '-7 days')")
          .get() as { c: number }
      ).c;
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

      return {
        totalCandidates: cRows.length,
        todayFound: todayCount,
        weekFound: weekCount,
        newCount: cRows.filter((r) => r.status === 'new').length,
        pendingApprovalCount: cRows.filter((r) => r.status === 'pending_approval').length,
        publishedCount: cRows.filter((r) => r.status === 'published').length,
        rejectedCount: cRows.filter((r) => r.status === 'rejected').length,
        activeSourcesCount: sRows.filter((s) => Boolean(s.is_active) && s.approval_status === 'approved').length,
        pendingSourcesCount: sRows.filter((s) => s.approval_status === 'pending').length,
        errorSourcesCount: sRows.filter((s) => s.error_count > 0).length,
        lastScan: lastScanRow ? recoverSqliteStaleScan(mapScan(lastScanRow)) : null,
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

      const candidates = rows.map(mapCandidate);
      for (const c of candidates) {
        const srcRows = db
          .prepare('SELECT * FROM discovery_candidate_sources WHERE candidate_id = ? ORDER BY last_checked_at DESC')
          .all(c.id) as Array<Record<string, unknown>>;
        c.sources = srcRows.map(mapCandidateSource);
      }
      return candidates;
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
      const cand = mapCandidate(row);
      const srcRows = db
        .prepare('SELECT * FROM discovery_candidate_sources WHERE candidate_id = ? ORDER BY last_checked_at DESC')
        .all(id) as Array<Record<string, unknown>>;
      cand.sources = srcRows.map(mapCandidateSource);
      return cand;
    },

    async findCandidateMatchPool() {
      const cRows = db
        .prepare('SELECT * FROM discovery_candidates ORDER BY last_seen_at DESC LIMIT 500')
        .all() as Array<Record<string, unknown>>;
      const sRows = db
        .prepare('SELECT id, name, slug, website_url, discord_url FROM servers LIMIT 500')
        .all() as Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>;
      const csRows = db
        .prepare('SELECT candidate_id, source_url FROM discovery_candidate_sources LIMIT 2000')
        .all() as Array<{ candidate_id: number; source_url: string }>;
      const existingSourceUrlsByCandidate: Record<number, string[]> = {};
      for (const cs of csRows) {
        const cid = Number(cs.candidate_id);
        if (!existingSourceUrlsByCandidate[cid]) existingSourceUrlsByCandidate[cid] = [];
        existingSourceUrlsByCandidate[cid].push(String(cs.source_url));
      }
      return {
        candidates: cRows.map(mapCandidate),
        publishedServers: sRows,
        existingSourceUrlsByCandidate,
      };
    },

    async createCandidate(data) {
      const res = db
        .prepare(`
          INSERT INTO discovery_candidates (
            normalized_name, canonical_domain, server_name, website_url, promotion_url,
            discord_url, discord_invite_code, opening_date, opening_time, opening_date_confirmed,
            server_type, server_tags, max_level, features, description, logo_url,
            confidence_score, status, verification_status, missing_fields, conflicts,
            duplicate_warnings, source_count, first_discovered_at, last_seen_at,
            published_server_id, rejection_reason, rejected_count, last_rejected_at,
            reviewed_by, reviewed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          data.status,
          data.verification_status,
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
          features = ?, description = ?, logo_url = ?, confidence_score = ?, status = ?,
          verification_status = ?, missing_fields = ?, conflicts = ?, duplicate_warnings = ?,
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
        m.status,
        m.verification_status,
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

    async publishCandidateToServers(candidateId, adminId, overrides) {
      const cand = await this.getCandidateWithSources(candidateId);
      if (!cand) throw new Error('Keşif adayı bulunamadı.');
      if (cand.published_server_id) {
        const srv = db
          .prepare('SELECT id, slug FROM servers WHERE id = ?')
          .get(cand.published_server_id) as { id: number; slug: string } | undefined;
        if (srv) return { serverId: srv.id, slug: srv.slug, alreadyPublished: true };
      }

      const name = (overrides?.server_name ?? cand.server_name).trim();
      const serverType = (overrides?.server_type ?? cand.server_type ?? 'Emek').trim();
      const levelRange = (overrides?.max_level ?? cand.max_level ?? '1-105').trim();
      const rawOpenDate = overrides?.opening_date ?? cand.opening_date;
      const openingDateIso = rawOpenDate
        ? new Date(rawOpenDate).toISOString()
        : new Date().toISOString();
      const description =
        (overrides?.description ?? cand.description)?.trim() ||
        `${name} Metin2 sunucusu otonom keşif sistemi üzerinden doğrulanarak eklenmiştir.`;
      const shortDesc = description.slice(0, 180);
      const websiteUrl = (overrides?.website_url ?? cand.website_url ?? cand.promotion_url ?? '').trim();
      const discordUrl = (overrides?.discord_url ?? cand.discord_url ?? 'https://discord.com').trim();
      const coverImage =
        (overrides?.logo_url ?? cand.logo_url)?.trim() ||
        '/src/assets/images/server_cover_dragon_1796015545008.jpg';

      if (!websiteUrl) {
        throw new Error('Yayınlamak için geçerli bir web sitesi veya tanıtım bağlantısı gereklidir.');
      }

      let status: 'online' | 'upcoming' | 'closed' = overrides?.status ?? 'upcoming';
      if (!overrides?.status && rawOpenDate) {
        status = new Date(openingDateIso).getTime() > Date.now() ? 'upcoming' : 'online';
      }

      const baseSlug = slugifyTr(name);
      let uniqueSlug = baseSlug;
      for (let i = 2; i < 50; i += 1) {
        const ex = db.prepare('SELECT id FROM servers WHERE slug = ?').get(uniqueSlug);
        if (!ex) break;
        uniqueSlug = `${baseSlug}-${i}`;
      }

      const catRows = db.prepare('SELECT id, name FROM categories').all() as Array<{ id: number; name: string }>;
      const matchedCat =
        catRows.find((c) => c.name.toLowerCase() === serverType.toLowerCase()) ||
        catRows.find((c) => serverType.toLowerCase().includes(c.name.toLowerCase())) ||
        null;

      const res = db
        .prepare(`
          INSERT INTO servers (
            owner_id, category_id, name, slug, short_description, description,
            server_type, level_range, rates, opening_date, status, is_featured, is_sponsored,
            cover_image, logo_variant, screenshots, website_url, discord_url, social_links, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'dragon', ?, ?, ?, '{}', 0)
        `)
        .run(
          Number(adminId),
          matchedCat?.id ?? null,
          name,
          uniqueSlug,
          shortDesc,
          description,
          serverType,
          levelRange,
          JSON.stringify({ exp: '%100', drop: '%100', yang: '%100' }),
          openingDateIso,
          status,
          overrides?.is_featured ? 1 : 0,
          coverImage,
          JSON.stringify([coverImage]),
          websiteUrl,
          discordUrl
        );

      const serverId = Number(res.lastInsertRowid);
      const nowIso = new Date().toISOString();
      await this.updateCandidate(candidateId, {
        server_name: name,
        server_type: serverType,
        max_level: levelRange,
        opening_date: rawOpenDate || null,
        description,
        website_url: websiteUrl,
        discord_url: overrides?.discord_url ?? cand.discord_url,
        logo_url: overrides?.logo_url ?? cand.logo_url,
        status: 'published',
        published_server_id: serverId,
        reviewed_by: Number(adminId),
        reviewed_at: nowIso,
      });

      return { serverId, slug: uniqueSlug };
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
