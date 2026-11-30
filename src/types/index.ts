export type EntityId = string | number;
export type UserRole = 'user' | 'admin';
export type UserStatus = 'active' | 'suspended';
export type ServerStatus = 'online' | 'upcoming' | 'closed';
export type SubmissionApprovalStatus = 'pending' | 'approved' | 'rejected';
export type CampaignStatus = 'pending_payment' | 'active' | 'paused' | 'rejected' | 'expired';
export type PaymentStatus = 'pending' | 'approved' | 'rejected';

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
  banner_title: string;
  banner_subtitle: string;
  banner_image: string;
  target_url: string;
  status: CampaignStatus;
  starts_at: string | null;
  ends_at: string | null;
  impressions?: number;
  clicks?: number;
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
  verified_at: string | null;
  created_at: string;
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
  ctrPercent: number;
  dailySeries: Array<{
    date: string;
    label: string;
    visitors: number;
    pageViews: number;
    detailViews: number;
    impressions: number;
    clicks: number;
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
    ctr: number;
  }>;
}
