import type { EntityId } from '../store-types.ts';

export type DiscoverySourceType =
  | 'listing_site'
  | 'forum'
  | 'rss'
  | 'sitemap'
  | 'announcement'
  | 'blog'
  | 'discord_directory'
  | 'search_discovery';

export type DiscoveryApprovalStatus = 'pending' | 'approved' | 'rejected';
export type DiscoveryCandidateStatus = 'new' | 'pending_approval' | 'published' | 'rejected';
export type DiscoveryVerificationStatus = 'unverified' | 'partial' | 'verified' | 'conflicted';
export type DiscoveryCandidateKind = 'real_server' | 'non_server' | 'uncertain';
export type DiscoveryOpeningStatus =
  | 'upcoming'
  | 'opening_today'
  | 'opened'
  | 'past_opened'
  | 'unknown'
  | 'date_conflict';
export type DiscoveryConfidenceTier = 'strong' | 'high' | 'review' | 'low';
export type DiscoveryScanType = 'manual' | 'source' | 'cron' | 'resume' | 'retry_failed' | 'search';
export type DiscoveryScanStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed';

export interface DiscoverySource {
  id: number;
  name: string;
  base_url: string;
  source_type: DiscoverySourceType;
  is_active: boolean;
  requires_approval: boolean;
  approval_status: DiscoveryApprovalStatus;
  reliability_score: number;
  crawl_interval_hours: number;
  discovered_from_url: string | null;
  last_scanned_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  error_count: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface DiscoveryFieldConflictValue {
  value: string;
  source_url: string;
  source_name: string;
}

export interface DiscoveryFieldConflict {
  field: 'opening_date' | 'opening_time' | 'website_url' | 'discord_url' | 'server_type' | 'max_level';
  values: DiscoveryFieldConflictValue[];
}

export interface DiscoveryDuplicateWarning {
  candidate_id?: number;
  published_server_id?: number;
  matched_name: string;
  reason: string;
  similarity: number;
}

export interface DiscoveryCandidateSource {
  id: number;
  candidate_id: number;
  source_id: number | null;
  source_name: string;
  source_url: string;
  extracted_data: Record<string, unknown>;
  discovered_at: string;
  last_checked_at: string;
}

export interface DiscoveryCandidate {
  id: number;
  normalized_name: string;
  canonical_domain: string | null;
  server_name: string;
  website_url: string | null;
  promotion_url: string | null;
  discord_url: string | null;
  discord_invite_code: string | null;
  opening_date: string | null;
  opening_time: string | null;
  opening_date_confirmed: boolean;
  server_type: string | null;
  server_tags: string[];
  max_level: string | null;
  features: string[];
  description: string | null;
  logo_url: string | null;
  confidence_score: number;
  confidence_tier: DiscoveryConfidenceTier;
  status: DiscoveryCandidateStatus;
  verification_status: DiscoveryVerificationStatus;
  is_real_server: boolean;
  candidate_kind: DiscoveryCandidateKind;
  non_server_reason: string | null;
  opening_status: DiscoveryOpeningStatus;
  evidence_flags: string[];
  missing_fields: string[];
  conflicts: DiscoveryFieldConflict[];
  duplicate_warnings: DiscoveryDuplicateWarning[];
  source_count: number;
  independent_source_count: number;
  first_discovered_at: string;
  last_seen_at: string;
  published_server_id: number | null;
  published_server_slug?: string | null;
  rejection_reason: string | null;
  rejected_count: number;
  last_rejected_at: string | null;
  reviewed_by: EntityId | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  sources?: DiscoveryCandidateSource[];
}

export interface ScanCursorTask {
  kind: 'source_seed' | 'detail_page' | 'search_query';
  source_id: number | null;
  source_name: string;
  reliability_score: number;
  url: string;
  query?: string;
}

export interface PendingSignalTask {
  signal: ExtractedCandidateSignal;
  source_id: number | null;
  source_name: string;
  reliability_score: number;
}

export interface ScanCursorState {
  queue: ScanCursorTask[];
  pending_signals?: PendingSignalTask[];
  visited_urls: string[];
  touched_source_ids: number[];
  failed_source_ids: number[];
  robots_cache?: Record<string, string[]>;
  pending_before_scan?: number;
}

export interface DiscoveryScan {
  id: number;
  scan_type: DiscoveryScanType;
  status: DiscoveryScanStatus;
  trigger_source: string | null;
  target_source_id: number | null;
  cursor_state: ScanCursorState;
  started_at: string;
  completed_at: string | null;
  duration_ms: number;
  sources_checked: number;
  pages_checked: number;
  candidates_found: number;
  candidates_updated: number;
  duplicates_skipped: number;
  new_sources_discovered: number;
  errors_count: number;
  summary: string | null;
  notification_read: boolean;
  updated_at: string;
}

export interface DiscoveryScanLog {
  id: number;
  scan_id: number;
  source_id: number | null;
  level: 'info' | 'warn' | 'error';
  url: string | null;
  message: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface DiscoverySettings {
  id: number;
  cron_enabled: boolean;
  cron_schedule: string;
  max_sources_per_scan: number;
  max_pages_per_source: number;
  max_pages_per_chunk: number;
  request_timeout_ms: number;
  per_domain_delay_ms: number;
  discover_new_sources: boolean;
  search_patterns: string[];
  updated_at: string;
}

export interface DiscoveryOverviewStats {
  totalCandidates: number;
  realCandidatesCount: number;
  todayFound: number;
  weekFound: number;
  newCount: number;
  pendingApprovalCount: number;
  publishedCount: number;
  rejectedCount: number;
  strongVerifiedCount: number;
  reviewNeededCount: number;
  conflictedCount: number;
  duplicateCount: number;
  pastOpenedCount: number;
  nonServerCount: number;
  scanErrorsCount: number;
  activeSourcesCount: number;
  pendingSourcesCount: number;
  errorSourcesCount: number;
  lastScan: DiscoveryScan | null;
  unreadScanNotification: DiscoveryScan | null;
}

export interface ExtractedCandidateSignal {
  server_name: string;
  observed_title?: string | null;
  website_url: string | null;
  promotion_url: string | null;
  discord_url: string | null;
  opening_date: string | null;
  opening_time: string | null;
  opening_date_confirmed: boolean;
  server_tags: string[];
  max_level: string | null;
  features: string[];
  description: string | null;
  logo_url: string | null;
  source_url: string;
  website_reachable?: boolean;
  has_registration_or_download?: boolean;
  content_fingerprint?: string | null;
}

export interface DiscoveryStore {
  checkSchemaReady(): Promise<{ ready: boolean; diagnostic?: string }>;
  getSettings(): Promise<DiscoverySettings>;
  updateSettings(patch: Partial<DiscoverySettings>): Promise<DiscoverySettings>;

  getOverviewStats(): Promise<DiscoveryOverviewStats>;

  listSources(): Promise<DiscoverySource[]>;
  getSourceById(id: number): Promise<DiscoverySource | null>;
  createSource(input: {
    name: string;
    base_url: string;
    source_type: DiscoverySourceType;
    is_active?: boolean;
    requires_approval?: boolean;
    approval_status?: DiscoveryApprovalStatus;
    reliability_score?: number;
    crawl_interval_hours?: number;
    discovered_from_url?: string | null;
    notes?: string | null;
  }): Promise<{ source: DiscoverySource; created: boolean }>;
  updateSource(
    id: number,
    patch: Partial<{
      name: string;
      base_url: string;
      source_type: DiscoverySourceType;
      is_active: boolean;
      requires_approval: boolean;
      approval_status: DiscoveryApprovalStatus;
      reliability_score: number;
      crawl_interval_hours: number;
      last_scanned_at: string | null;
      last_success_at: string | null;
      last_error: string | null;
      error_count: number;
      notes: string | null;
    }>
  ): Promise<DiscoverySource | null>;
  deleteSource(id: number): Promise<boolean>;

  listCandidates(params?: {
    status?: DiscoveryCandidateStatus | 'all';
    q?: string;
    limit?: number;
  }): Promise<DiscoveryCandidate[]>;
  getCandidatesByIds(ids: number[]): Promise<DiscoveryCandidate[]>;
  getCandidateWithSources(id: number): Promise<DiscoveryCandidate | null>;
  findCandidateMatchPool(): Promise<{
    candidates: DiscoveryCandidate[];
    publishedServers: Array<{ id: number; name: string; slug: string; website_url: string; discord_url: string }>;
    existingSourceUrlsByCandidate: Record<number, string[]>;
    existingSourcesByCandidate?: Record<number, DiscoveryCandidateSource[]>;
  }>;
  createCandidate(
    data: Omit<DiscoveryCandidate, 'id' | 'created_at' | 'updated_at' | 'sources' | 'published_server_slug'>
  ): Promise<DiscoveryCandidate>;
  updateCandidate(
    id: number,
    patch: Partial<
      Omit<DiscoveryCandidate, 'id' | 'created_at' | 'updated_at' | 'sources' | 'published_server_slug'>
    >
  ): Promise<DiscoveryCandidate | null>;
  upsertCandidateSource(input: {
    candidate_id: number;
    source_id: number | null;
    source_name: string;
    source_url: string;
    extracted_data: Record<string, unknown>;
  }): Promise<void>;
  countCandidateSources(candidateId: number): Promise<number>;
  mergeCandidates(
    primaryId: number,
    duplicateIds: number[],
    adminId: EntityId
  ): Promise<DiscoveryCandidate>;
  publishCandidateToServers(
    candidateId: number,
    adminId: EntityId,
    overrides?: Partial<{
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
    }>
  ): Promise<{ serverId: number; slug: string; alreadyPublished?: boolean; duplicateOfName?: string }>;
  bulkPublishCandidates(
    candidateIds: number[],
    adminId: EntityId
  ): Promise<{
    published: Array<{ id: number; serverName: string; serverId: number; slug: string }>;
    skipped: Array<{ id: number; serverName?: string; reason: string; serverId?: number; slug?: string }>;
    failed: Array<{ id: number; serverName?: string; reason: string }>;
  }>;

  getActiveRunningScan(staleAfterMs?: number): Promise<DiscoveryScan | null>;
  createScan(input: {
    scan_type: DiscoveryScanType;
    status: DiscoveryScanStatus;
    trigger_source: string | null;
    target_source_id?: number | null;
    cursor_state: ScanCursorState;
  }): Promise<DiscoveryScan>;
  getScanById(id: number): Promise<DiscoveryScan | null>;
  updateScan(
    id: number,
    patch: Partial<Omit<DiscoveryScan, 'id' | 'started_at'>>
  ): Promise<DiscoveryScan | null>;
  listScans(limit?: number): Promise<DiscoveryScan[]>;
  markScanNotificationsRead(): Promise<void>;
  appendScanLog(input: {
    scan_id: number;
    source_id?: number | null;
    level: 'info' | 'warn' | 'error';
    url?: string | null;
    message: string;
    details?: Record<string, unknown>;
  }): Promise<void>;
  appendScanLogs(
    entries: Array<{
      scan_id: number;
      source_id?: number | null;
      level: 'info' | 'warn' | 'error';
      url?: string | null;
      message: string;
      details?: Record<string, unknown>;
    }>
  ): Promise<void>;
  listScanLogs(scanId: number, limit?: number): Promise<DiscoveryScanLog[]>;
}
