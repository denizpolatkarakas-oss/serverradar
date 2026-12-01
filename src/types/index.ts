export type EntityId = string | number;
export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type ServerStatus = 'online' | 'upcoming' | 'closed';
export type SubmissionApprovalStatus = 'pending' | 'approved' | 'rejected';
export type CampaignStatus = 'pending_payment' | 'active' | 'paused' | 'rejected' | 'expired';
export type PaymentStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface UserProfile {
  id: EntityId;
  email: string;
  username: string;
  full_name: string;
  role: UserRole;
  discord_tag: string | null;
  status: UserStatus;
  created_at: string;
}

export interface Category {
  id: EntityId;
  name: string;
  slug: string;
  description: string;
  sort_order: number;
  server_count?: number;
}

export interface ServerRates {
  exp: string;
  drop: string;
  yang: string;
}

export interface ServerSocialLinks {
  youtube?: string;
  instagram?: string;
  tiktok?: string;
}

export interface ServerItem {
  id: EntityId;
  owner_id: EntityId | null;
  category_id: EntityId | null;
  name: string;
  slug: string;
  short_description: string;
  description: string;
  server_type: string;
  level_range: string;
  rates: ServerRates;
  opening_date: string;
  status: ServerStatus;
  is_featured: boolean;
  is_sponsored: boolean;
  cover_image: string;
  logo_variant: string;
  screenshots: string[];
  website_url: string;
  discord_url: string;
  social_links: ServerSocialLinks;
  votes: number;
  detail_views: number;
  is_demo: boolean;
  created_at: string;
}

export interface ServerSubmission {
  id: EntityId;
  user_id: EntityId;
  username?: string;
  user_email?: string;
  approved_server_id: EntityId | null;
  name: string;
  slug: string;
  category_id: EntityId | null;
  server_type: string;
  level_range: string;
  rates: ServerRates;
  opening_date: string;
  status: ServerStatus;
  short_description: string;
  description: string;
  cover_image: string;
  logo_variant: string;
  screenshots: string[];
  website_url: string;
  discord_url: string;
  social_links: ServerSocialLinks;
  approval_status: SubmissionApprovalStatus;
  admin_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdvertisingPackage {
  id: EntityId;
  name: string;
  slug: string;
  price_tl: number;
  duration_days: number;
  placement: 'listing_highlight' | 'featured_grid' | 'premium_spotlight' | 'homepage_banner';
  description: string;
  features: string[];
  is_active: boolean;
  sort_order: number;
}

export interface AdvertisingCampaign {
  id: EntityId;
  user_id: EntityId | null;
  username?: string;
  package_id: EntityId;
  package_name?: string;
  price_tl?: number;
  server_id: EntityId | null;
  server_name: string;
  placement: string;
  placement_slot?: string | null;
  device_target?: 'all' | 'desktop' | 'mobile';
  banner_title: string;
  banner_subtitle: string;
  banner_image: string;
  image_asset_id?: number | null;
  image_approval_status?: 'pending' | 'approved' | 'rejected';
  image_rejection_reason?: string | null;
  rejection_reason?: string | null;
  target_url: string;
  status: CampaignStatus;
  starts_at: string | null;
  ends_at: string | null;
  impressions?: number;
  clicks?: number;
  ctr?: number;
  desktop_impressions?: number;
  mobile_impressions?: number;
  desktop_clicks?: number;
  mobile_clicks?: number;
  daily_series?: Array<{
    date: string;
    label: string;
    impressions: number;
    clicks: number;
    desktop_impressions: number;
    mobile_impressions: number;
  }>;
  weekly_series?: Array<{
    week: string;
    impressions: number;
    clicks: number;
  }>;
  is_demo: boolean;
  created_at: string;
}

export interface PaymentRecord {
  id: EntityId;
  campaign_id: EntityId;
  user_id: EntityId;
  username?: string;
  user_email?: string;
  package_id: EntityId;
  package_name?: string;
  server_name?: string;
  amount_tl: number;
  currency: string;
  payment_method: string;
  reference_code: string;
  sender_name: string;
  status: PaymentStatus;
  admin_note: string | null;
  rejection_reason?: string | null;
  verified_at: string | null;
  created_at: string;
}

export interface BankSettings {
  id: number;
  bank_name: string;
  account_holder: string;
  iban: string;
  payment_description: string;
  instructions: string;
  updated_at: string;
}

export type AdPlacementSlotKey =
  | 'desktop_left'
  | 'desktop_right'
  | 'desktop_top'
  | 'desktop_popup'
  | 'mobile_top'
  | 'mobile_inline'
  | 'mobile_popup'
  | 'home_slider_1'
  | 'home_slider_2'
  | 'home_slider_3'
  | 'home_slider_4'
  | 'home_slider_5';

export interface AdPlacement {
  id: number;
  slot_key: AdPlacementSlotKey;
  name: string;
  device_type: 'desktop' | 'mobile';
  is_active: boolean;
  campaign_id: number | null;
  title: string;
  subtitle: string;
  image_url: string;
  target_url: string;
  starts_at: string | null;
  ends_at: string | null;
  popup_cooldown_hours: number;
  status: 'active' | 'inactive' | 'expired';
  updated_at: string;
  campaign_server_name?: string;
  campaign_title?: string;
  campaign_subtitle?: string;
  campaign_image?: string;
  campaign_target_url?: string;
}

export interface Announcement {
  id: EntityId;
  title: string;
  summary: string;
  category: string;
  published_at: string;
  is_active: boolean;
}

export interface PlatformStats {
  totalServers: number;
  activeServers: number;
  upcomingServers: number;
  totalCategories: number;
  demoCount: number;
  realCount: number;
  backendMode: 'local_sqlite' | 'supabase';
  supabaseConfigured: boolean;
}

export interface AnalyticsOverview {
  dailyVisitors: number;
  weeklyVisitors: number;
  monthlyVisitors: number;
  totalPageViews: number;
  serverDetailViews: number;
  adImpressions: number;
  adClicks: number;
  desktopAdImpressions?: number;
  mobileAdImpressions?: number;
  desktopAdClicks?: number;
  mobileAdClicks?: number;
  ctrPercent: number;
  dailySeries: Array<{
    date: string;
    label: string;
    visitors: number;
    pageViews: number;
    detailViews: number;
    impressions: number;
    clicks: number;
    desktopImpressions?: number;
    mobileImpressions?: number;
  }>;
  weeklySeries: Array<{
    week: string;
    visitors: number;
    pageViews: number;
  }>;
  monthlySeries: Array<{
    month: string;
    visitors: number;
    pageViews: number;
  }>;
  mostViewedServers: Array<{
    id: EntityId;
    name: string;
    slug: string;
    server_type: string;
    views: number;
    votes: number;
    is_demo: boolean;
  }>;
  campaignPerformance: Array<{
    id: EntityId;
    server_name: string;
    banner_title: string;
    status: CampaignStatus;
    impressions: number;
    clicks: number;
    desktop_impressions?: number;
    mobile_impressions?: number;
    ctr: number;
  }>;
}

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

export interface DiscoveryScan {
  id: number;
  scan_type: DiscoveryScanType;
  status: DiscoveryScanStatus;
  trigger_source: string | null;
  target_source_id: number | null;
  cursor_state: {
    queue: Array<{ url: string; source_name: string; kind: string }>;
    pending_signals?: Array<{ source_name: string }>;
  };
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

export type SupportConversationMode = 'ai' | 'waiting_admin' | 'human' | 'closed';
export type SupportConversationStatus = 'open' | 'closed';
export type SupportMessageSenderType = 'user' | 'ai' | 'admin' | 'system';

export interface SupportConversationView {
  id: number;
  public_uuid: string;
  mode: SupportConversationMode;
  status: SupportConversationStatus;
  visitor_name: string;
  handoff_reason: string | null;
  unread_for_user: number;
  last_message_at: string;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageView {
  id: number;
  conversation_id: number;
  sender_type: SupportMessageSenderType;
  sender_label: string;
  content: string;
  created_at: string;
  suggest_handoff?: boolean;
  handoff_reason?: string;
}

export interface SupportAdminConversationView extends SupportConversationView {
  user_id: EntityId | null;
  user_username?: string | null;
  user_email?: string | null;
  visitor_email: string | null;
  assigned_admin_id: EntityId | null;
  ai_summary: string | null;
  unread_for_admin: number;
  last_message_preview?: string | null;
  last_message_sender?: SupportMessageSenderType | null;
  message_count?: number;
  closed_by: EntityId | null;
}

export interface SupportOverviewStats {
  waitingCount: number;
  humanCount: number;
  aiCount: number;
  closedCount: number;
  unreadTotal: number;
}
