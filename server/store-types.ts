export type EntityId = number | string;
export type ServerPackageTier = 'none' | 'featured' | 'premium';
export type ServerListingStatus = 'active' | 'expired';
export type ExpiredServerSort =
  | 'expired_desc'
  | 'expired_asc'
  | 'published_desc'
  | 'votes_desc'
  | 'views_desc'
  | 'name_asc';

export interface ExpiredServerListFilters {
  q: string;
  sort: ExpiredServerSort;
  page: number;
  limit: number;
}

export interface SitemapServerEntry {
  slug: string;
  published_at: string | null;
  listing_starts_at: string | null;
  created_at: string;
}

export interface AuthUserRecord {
  id: EntityId;
  email: string;
  username: string;
  full_name: string;
  role: 'user' | 'admin';
  discord_tag: string | null;
  status: 'active' | 'suspended';
  created_at: string;
}

export interface AuthUserWithHash extends AuthUserRecord {
  password_hash: string;
}

export interface ServerListFilters {
  q: string;
  type: string;
  status: string;
  dateFilter: string;
  sort: string;
  page: number;
  limit: number;
}

export interface ServerSubmissionInput {
  name: string;
  server_type: string;
  level_range: string;
  opening_date: string;
  status: 'online' | 'upcoming' | 'closed';
  rates: { exp: string; drop: string; yang: string };
  short_description: string;
  description: string;
  cover_image: string;
  logo_variant: string;
  screenshots: string[];
  website_url: string;
  discord_url: string;
  social_links: Record<string, string>;
}

export interface BankSettingsRecord {
  id: number;
  bank_name: string;
  account_holder: string;
  iban: string;
  payment_description: string;
  instructions: string;
  updated_at: string;
  updated_by?: EntityId | null;
}

export type AdAreaKey =
  | 'top_banner'
  | 'right_sidebar'
  | 'left_sidebar'
  | 'entry_popup'
  | 'center_area'
  | 'in_list'
  | 'above_footer';

export type AdDurationType = 'daily' | 'weekly' | 'monthly';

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
  | 'home_slider_5'
  | 'center_area'
  | 'in_list'
  | 'above_footer';

export type SellableAdProductKey =
  | 'wide_package'
  | 'popup_ad'
  | 'slider_ad'
  | 'in_list'
  | 'above_footer';

export type AdProductKey = SellableAdProductKey | 'multi_space' | AdAreaKey;

export type AdOrderPaymentStatus = 'pending' | 'paid' | 'failed' | 'rejected' | 'cancelled';

export type AdOrderStatus =
  | 'pending_payment'
  | 'awaiting_approval'
  | 'active'
  | 'paused'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export type AdItemApprovalStatus = 'pending' | 'approved' | 'rejected' | 'unpublished';

export interface AdProductAreaDetail {
  area_key: AdAreaKey;
  slot_key: AdPlacementSlotKey;
  name: string;
  description: string;
  dimensions_text: string;
  supported_ratios: string;
}

export interface AdSpaceActiveAdSummary {
  source: 'order_item' | 'direct';
  id: number;
  order_id?: number;
  order_code?: string;
  server_name?: string;
  title: string;
  image_url: string;
  target_url: string;
  starts_at: string | null;
  ends_at: string | null;
  status: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface PublicAdProductRecord {
  id: number;
  product_key: SellableAdProductKey | string;
  name: string;
  description: string;
  price_tl: number;
  duration_days: number;
  is_active: boolean;
  is_for_sale: boolean;
  max_concurrent_ads: number;
  active_ads_count: number;
  reserved_ads_count: number;
  is_available: boolean;
  availability_status: 'Müsait' | 'Dolu' | 'Pasif';
  area_keys: AdAreaKey[];
  slot_keys: AdPlacementSlotKey[];
  dimensions_text: string;
  supported_ratios: string;
  sort_order: number;
  area_details: AdProductAreaDetail[];
}

export interface AdminAdProductRecord extends PublicAdProductRecord {
  updated_at: string;
  stats: {
    impressions: number;
    clicks: number;
    ctr: number;
  };
  active_ads: AdSpaceActiveAdSummary[];
  direct_placement: AdPlacementRecord | null;
  direct_placements: AdPlacementRecord[];
}

export interface AdminAdProductBannerCreativeInput {
  image_url?: string;
  title?: string;
  subtitle?: string;
  target_url?: string;
}

export interface AdminAdProductUpdateInput {
  name?: string;
  description?: string;
  price_tl?: number;
  is_active?: boolean;
  is_for_sale?: boolean;
  max_concurrent_ads?: number;
  banner_is_active?: boolean;
  title?: string;
  subtitle?: string;
  image_url?: string;
  target_url?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  popup_cooldown_hours?: number;
  status?: 'active' | 'inactive' | 'expired';
  area_creatives?: Partial<Record<AdAreaKey, AdminAdProductBannerCreativeInput>>;
}

export interface AdSpaceRecord {
  id: number;
  area_key: AdAreaKey;
  slot_key: AdPlacementSlotKey;
  name: string;
  description: string;
  dimensions_text: string;
  supported_ratios: string;
  daily_price_tl: number;
  weekly_price_tl: number;
  monthly_price_tl: number;
  area_is_active: boolean;
  is_for_sale: boolean;
  max_concurrent_ads: number;
  active_ads_count: number;
  reserved_ads_count: number;
  is_available: boolean;
  availability_status: 'Müsait' | 'Dolu' | 'Pasif';
  display_order: number;
  updated_at: string;
  direct_placement: AdPlacementRecord | null;
  stats: {
    impressions: number;
    clicks: number;
    ctr: number;
  };
  active_ads: AdSpaceActiveAdSummary[];
}

export interface AdminAdSpaceUpdateInput {
  name?: string;
  description?: string;
  dimensions_text?: string;
  supported_ratios?: string;
  daily_price_tl?: number;
  weekly_price_tl?: number;
  monthly_price_tl?: number;
  area_is_active?: boolean;
  is_for_sale?: boolean;
  max_concurrent_ads?: number;
  // Optional direct banner fields on the area's canonical placement
  is_active?: boolean;
  title?: string;
  subtitle?: string;
  image_url?: string;
  target_url?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  popup_cooldown_hours?: number;
  status?: 'active' | 'inactive' | 'expired';
}

export interface AdOrderItemRecord {
  id: number;
  order_id: number;
  area_key: AdAreaKey;
  slot_key: AdPlacementSlotKey;
  area_name_snapshot: string;
  duration_type: AdDurationType;
  duration_days: number;
  unit_price_tl: number;
  ad_title: string;
  ad_description: string;
  image_url: string;
  image_asset_id: number | null;
  target_url: string;
  approval_status: AdItemApprovalStatus;
  item_status: AdOrderStatus;
  starts_at: string | null;
  ends_at: string | null;
  impressions_served: number;
  last_served_at: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
  active_days: number;
  created_at: string;
  updated_at: string;
}

export interface UserAdOrderRecord {
  id: number;
  order_code: string;
  user_id: EntityId;
  product_id: number | null;
  product_key: string;
  product_name_snapshot: string;
  server_name: string;
  contact_name: string;
  contact_info: string;
  ad_title: string;
  ad_description: string;
  image_url: string;
  image_asset_id: number | null;
  target_url: string;
  price_tl: number;
  duration_days: number;
  payment_method: 'bank_transfer' | 'eft';
  sender_name: string;
  payment_status: AdOrderPaymentStatus;
  order_status: AdOrderStatus;
  reservation_expires_at: string | null;
  starts_at: string | null;
  ends_at: string | null;
  admin_note: string | null;
  rejection_reason: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
  active_days: number;
  items: AdOrderItemRecord[];
  created_at: string;
  updated_at: string;
}

export interface AdminAdOrderRecord extends UserAdOrderRecord {
  allocated_slots: AdPlacementSlotKey[];
  payment_verified_by: EntityId | null;
  payment_verified_at: string | null;
  approved_by: EntityId | null;
  approved_at: string | null;
  user_username?: string;
  user_email?: string;
}

export interface CreateAdOrderCreativeInput {
  ad_title?: string;
  ad_description?: string;
  image_url?: string;
  image_asset_id?: number | null;
  target_url?: string;
}

export interface CreateAdOrderProductInput extends CreateAdOrderCreativeInput {
  product_key: SellableAdProductKey;
  area_creatives?: Partial<Record<AdAreaKey, CreateAdOrderCreativeInput>>;
}

export interface CreateAdOrderItemInput {
  area_key: AdAreaKey;
  duration_type?: AdDurationType;
  ad_title?: string;
  ad_description?: string;
  image_url?: string;
  image_asset_id?: number | null;
  target_url?: string;
}

export interface CreateAdOrderInput {
  product_key?: AdProductKey;
  product_keys?: SellableAdProductKey[];
  products?: CreateAdOrderProductInput[];
  items?: CreateAdOrderItemInput[];
  area_creatives?: Partial<Record<AdAreaKey, CreateAdOrderCreativeInput>>;
  server_name: string;
  contact_name?: string;
  contact_info: string;
  ad_title: string;
  ad_description: string;
  image_url: string;
  image_asset_id: number | null;
  target_url: string;
  payment_method: 'bank_transfer' | 'eft';
  sender_name: string;
}

export type AdminAdOrderReviewAction =
  | 'confirm_payment'
  | 'approve_and_activate'
  | 'pause'
  | 'reject'
  | 'cancel'
  | 'fail_payment';

export interface AdPlacementRecord {
  id: number;
  slot_key: AdPlacementSlotKey;
  area_key?: AdAreaKey | null;
  name: string;
  device_type: 'desktop' | 'mobile';
  is_active: boolean;
  area_is_active?: boolean;
  is_for_sale?: boolean;
  daily_price_tl?: number;
  weekly_price_tl?: number;
  monthly_price_tl?: number;
  max_concurrent_ads?: number;
  campaign_id: number | null;
  order_id?: number | null;
  order_item_id?: number | null;
  title: string;
  subtitle: string;
  image_url: string;
  target_url: string;
  starts_at: string | null;
  ends_at: string | null;
  popup_cooldown_hours: number;
  status: 'active' | 'inactive' | 'expired';
  updated_at: string;
  // Enriched fields if linked to a campaign
  campaign_server_name?: string;
  campaign_title?: string;
  campaign_subtitle?: string;
  campaign_image?: string;
  campaign_target_url?: string;
  // Enriched fields if linked to a customer ad order / reservation (admin only)
  order_code?: string;
  order_server_name?: string;
  order_username?: string;
  order_contact_info?: string;
  order_status?: AdOrderStatus;
  order_payment_status?: AdOrderPaymentStatus;
  reservation_status?: 'reserved' | 'active';
  reservation_expires_at?: string | null;
}

export interface AdMediaAssetRecord {
  id: number;
  user_id: EntityId | null;
  storage_key: string;
  storage_provider: 'supabase_storage' | 'local_fs' | 'r2';
  mime_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  byte_size: number;
  original_filename: string;
  approval_status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export type SupportConversationMode = 'ai' | 'waiting_admin' | 'human' | 'closed';
export type SupportConversationStatus = 'open' | 'closed';
export type SupportMessageSenderType = 'user' | 'ai' | 'admin' | 'system';

export interface SupportConversationRecord {
  id: number;
  public_uuid: string;
  user_id: EntityId | null;
  guest_token_hash: string | null;
  visitor_name: string;
  visitor_email: string | null;
  visitor_hash: string;
  mode: SupportConversationMode;
  status: SupportConversationStatus;
  assigned_admin_id: EntityId | null;
  handoff_reason: string | null;
  ai_summary: string | null;
  unread_for_admin: number;
  unread_for_user: number;
  last_message_at: string;
  closed_at: string | null;
  closed_by: EntityId | null;
  created_at: string;
  updated_at: string;
  // Optional enriched fields for admin inbox
  user_username?: string;
  user_email?: string;
  last_message_preview?: string;
  last_message_sender?: SupportMessageSenderType;
  message_count?: number;
}

export interface SupportMessageRecord {
  id: number;
  conversation_id: number;
  sender_type: SupportMessageSenderType;
  sender_user_id: EntityId | null;
  sender_label: string;
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SupportOverviewStats {
  waitingCount: number;
  humanCount: number;
  aiCount: number;
  closedCount: number;
  unreadTotal: number;
}

export interface DataStore {
  readonly mode: 'local_sqlite' | 'supabase';

  // Auth & Users
  getAdminCount(): Promise<number>;
  findUserById(id: EntityId): Promise<AuthUserRecord | null>;
  findUserByEmailWithHash(email: string): Promise<AuthUserWithHash | null>;
  findUserConflict(email: string, username: string): Promise<boolean>;
  createUser(input: {
    email: string;
    username: string;
    full_name: string;
    password_hash: string;
    role: 'user' | 'admin';
    discord_tag?: string | null;
  }): Promise<AuthUserRecord>;
  updateUserProfile(
    userId: EntityId,
    input: { full_name: string; discord_tag: string | null; password_hash?: string }
  ): Promise<AuthUserRecord>;
  getUserPasswordHash(userId: EntityId): Promise<string | null>;

  // Password Resets
  createPasswordReset(userId: EntityId, tokenHash: string, expiresAt: string): Promise<void>;
  findLatestPasswordReset(
    userId: EntityId,
    tokenHash: string
  ): Promise<{ id: number; expires_at: string; used: boolean } | null>;
  completePasswordReset(resetId: number, userId: EntityId, passwordHash: string): Promise<void>;

  // Public Catalog
  getHomeData(): Promise<Record<string, unknown>>;
  listCategories(): Promise<Array<Record<string, unknown>>>;
  listServers(filters: ServerListFilters): Promise<{
    servers: Array<Record<string, unknown>>;
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  listWheelServers(): Promise<
    Array<{
      id: EntityId;
      name: string;
      slug: string;
      short_description: string;
      server_type: string;
      level_range: string;
      status: string;
      cover_image: string;
      logo_variant: string;
      opening_date: string;
    }>
  >;
  listPublicSitemapServers(): Promise<SitemapServerEntry[]>;
  getServerBySlug(slug: string): Promise<{
    server: Record<string, unknown>;
    related: Array<Record<string, unknown>>;
  } | null>;
  getServerById(id: EntityId): Promise<Record<string, unknown> | null>;
  voteServer(serverId: EntityId): Promise<{ votes: number } | null>;
  listActivePackages(): Promise<Array<Record<string, unknown>>>;
  createContactMessage(input: {
    name: string;
    email: string;
    subject: string;
    message: string;
  }): Promise<void>;

  // Analytics
  recordPageView(input: {
    path: string;
    page_type: string;
    server_id: EntityId | null;
    visitor_hash: string;
  }): Promise<{
    found: boolean;
    recorded: boolean;
    deduped?: boolean;
    detail_views?: number;
  }>;
  recordAdEvent(input: {
    campaign_id?: EntityId | null;
    order_id?: EntityId | null;
    order_item_id?: EntityId | null;
    area_key?: AdAreaKey | string | null;
    event_type: 'impression' | 'click';
    visitor_hash: string;
    device_type?: 'desktop' | 'mobile';
    placement_slot?: string | null;
  }): Promise<boolean>;

  // User Submissions & Campaigns
  listUserSubmissions(userId: EntityId): Promise<Array<Record<string, unknown>>>;
  createUserSubmission(
    userId: EntityId,
    input: ServerSubmissionInput
  ): Promise<Record<string, unknown>>;
  updateUserSubmission(
    subId: EntityId,
    userId: EntityId,
    input: Partial<ServerSubmissionInput>
  ): Promise<Record<string, unknown> | null>;
  listUserCampaignsAndPayments(userId: EntityId): Promise<{
    campaigns: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
  }>;
  createUserCampaignAndPayment(
    userId: EntityId,
    input: {
      package_id: EntityId;
      server_id: EntityId | null;
      server_name: string;
      banner_title: string;
      banner_subtitle: string;
      banner_image: string;
      target_url: string;
      sender_name: string;
      reference_code?: string;
      payment_method: string;
      image_asset_id?: number | null;
      device_target?: 'all' | 'desktop' | 'mobile';
      placement_slot?: string | null;
    }
  ): Promise<{ campaignId: number } | null>;
  cancelUserCampaign(userId: EntityId, campaignId: EntityId): Promise<boolean>;

  // Ad Media Assets & Storage
  createAdMediaAsset(input: {
    user_id: EntityId | null;
    storage_key: string;
    storage_provider: 'supabase_storage' | 'local_fs' | 'r2';
    mime_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
    byte_size: number;
    original_filename: string;
    approval_status?: 'pending' | 'approved' | 'rejected';
  }): Promise<AdMediaAssetRecord>;
  getAdMediaAssetByKey(storageKey: string): Promise<AdMediaAssetRecord | null>;
  getAdMediaAssetById(id: EntityId): Promise<AdMediaAssetRecord | null>;

  // Bank Settings
  getBankSettings(): Promise<BankSettingsRecord>;
  updateBankSettings(
    adminId: EntityId,
    input: {
      bank_name: string;
      account_holder: string;
      iban: string;
      payment_description: string;
      instructions: string;
    }
  ): Promise<BankSettingsRecord>;

  // Ad Spaces (7 Independent Areas) & Products & Orders
  listPublicAdSpaces(): Promise<AdSpaceRecord[]>;
  listAdminAdSpaces(): Promise<AdSpaceRecord[]>;
  updateAdminAdSpace(
    areaOrSlot: EntityId,
    input: AdminAdSpaceUpdateInput
  ): Promise<AdSpaceRecord | null>;
  listPublicAdProducts(): Promise<PublicAdProductRecord[]>;
  listAdminAdProducts(): Promise<AdminAdProductRecord[]>;
  updateAdminAdProduct(
    keyOrId: EntityId,
    input: AdminAdProductUpdateInput
  ): Promise<AdminAdProductRecord | null>;
  createUserAdOrder(
    userId: EntityId,
    input: CreateAdOrderInput
  ): Promise<
    | { ok: true; order: UserAdOrderRecord }
    | { ok: false; code: 'NOT_FOUND' | 'INACTIVE' | 'CONFLICT' | 'INVALID'; error: string }
  >;
  listUserAdOrders(userId: EntityId): Promise<UserAdOrderRecord[]>;
  cancelUserAdOrder(userId: EntityId, orderId: EntityId): Promise<boolean>;
  listAdminAdOrders(): Promise<AdminAdOrderRecord[]>;
  reviewAdminAdOrder(
    orderId: EntityId,
    adminId: EntityId,
    action: AdminAdOrderReviewAction,
    opts?: {
      reason?: string | null;
      admin_note?: string | null;
      confirm_payment?: boolean;
      starts_at?: string | null;
      ends_at?: string | null;
      item_id?: number | null;
    }
  ): Promise<
    | { ok: true; order: AdminAdOrderRecord }
    | { ok: false; code: 'NOT_FOUND' | 'PAYMENT_REQUIRED' | 'CONFLICT' | 'INVALID'; error: string }
  >;
  reviewAdminAdOrderItem(
    orderId: EntityId,
    itemId: EntityId,
    adminId: EntityId,
    action: 'approve_and_activate' | 'pause' | 'reject' | 'unpublish',
    opts?: {
      reason?: string | null;
      starts_at?: string | null;
      ends_at?: string | null;
    }
  ): Promise<
    | { ok: true; order: AdminAdOrderRecord }
    | { ok: false; code: 'NOT_FOUND' | 'PAYMENT_REQUIRED' | 'CONFLICT' | 'INVALID'; error: string }
  >;
  deleteAdminRejectedAdOrder(
    orderId: EntityId
  ): Promise<
    | { ok: true; deletedId: number }
    | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' | 'INVALID'; error: string }
  >;
  updateAdminAdOrderTitle(
    orderId: EntityId,
    input: { ad_title: string; item_titles?: Record<number, string> }
  ): Promise<
    | { ok: true; order: AdminAdOrderRecord }
    | { ok: false; code: 'NOT_FOUND' | 'INVALID'; error: string }
  >;

  // Ad Placements & Expiration
  expireEndedAds(): Promise<{
    expiredCampaigns: number;
    expiredPlacements: number;
    expiredServers?: number;
  }>;
  listPublicPlacements(deviceType?: 'desktop' | 'mobile' | 'all'): Promise<AdPlacementRecord[]>;
  listAdminPlacements(): Promise<AdPlacementRecord[]>;
  updateAdPlacement(
    slotOrId: EntityId,
    input: Partial<{
      is_active: boolean;
      area_is_active: boolean;
      is_for_sale: boolean;
      campaign_id: number | null;
      order_id: number | null;
      title: string;
      subtitle: string;
      image_url: string;
      target_url: string;
      starts_at: string | null;
      ends_at: string | null;
      popup_cooldown_hours: number;
      status: 'active' | 'inactive' | 'expired';
      device_type: 'desktop' | 'mobile';
    }>
  ): Promise<AdPlacementRecord | null>;

  // Admin Analytics & Management
  getAdminAnalytics(): Promise<Record<string, unknown>>;
  listAdminSubmissions(): Promise<Array<Record<string, unknown>>>;
  reviewSubmission(
    subId: EntityId,
    adminId: EntityId,
    action: 'approve' | 'reject',
    adminNote: string | null
  ): Promise<{ approvedServerId?: number; notFound?: boolean }>;
  listAdminServers(): Promise<Array<Record<string, unknown>>>;
  listAdminExpiredServers(filters: ExpiredServerListFilters): Promise<{
    servers: Array<Record<string, unknown>>;
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  republishExpiredServer(id: EntityId): Promise<Record<string, unknown> | null>;
  createAdminServer(
    adminId: EntityId,
    input: ServerSubmissionInput & {
      is_featured: boolean;
      is_sponsored: boolean;
      package_tier?: ServerPackageTier;
      package_duration_days?: number | null;
      package_ends_at?: string | null;
    }
  ): Promise<Record<string, unknown>>;
  updateAdminServer(
    id: EntityId,
    input: Partial<
      ServerSubmissionInput & {
        is_featured: boolean;
        is_sponsored: boolean;
        package_tier: ServerPackageTier;
        package_duration_days: number | null;
        package_ends_at: string | null;
      }
    >
  ): Promise<Record<string, unknown> | null>;
  deleteServer(id: EntityId): Promise<void>;
  clearDemoData(): Promise<void>;
  createCategory(input: {
    name: string;
    description: string;
    sort_order: number;
  }): Promise<Record<string, unknown>>;
  updateCategory(
    id: EntityId,
    input: { name: string; description: string; sort_order: number }
  ): Promise<Record<string, unknown> | null>;
  deleteCategory(id: EntityId): Promise<void>;
  listAdminPackages(): Promise<Array<Record<string, unknown>>>;
  updatePackage(
    id: EntityId,
    input: {
      name?: string;
      price_tl?: number;
      duration_days?: number;
      description?: string;
      features?: string[];
      is_active?: boolean;
    }
  ): Promise<Record<string, unknown> | null>;
  listAdminCampaigns(): Promise<Array<Record<string, unknown>>>;
  createAdminCampaign(
    adminId: EntityId,
    input: {
      package_id: EntityId;
      server_name: string;
      banner_title: string;
      banner_subtitle: string;
      banner_image: string;
      target_url: string;
      status: string;
      image_asset_id?: number | null;
      device_target?: 'all' | 'desktop' | 'mobile';
      placement_slot?: string | null;
    }
  ): Promise<{ id: number } | null>;
  updateAdminCampaign(
    id: EntityId,
    input: {
      status?: string;
      banner_title?: string;
      banner_subtitle?: string;
      banner_image?: string;
      target_url?: string;
      image_approval_status?: 'pending' | 'approved' | 'rejected';
      image_rejection_reason?: string | null;
      rejection_reason?: string | null;
      device_target?: 'all' | 'desktop' | 'mobile';
      placement_slot?: string | null;
    }
  ): Promise<boolean>;
  reviewAdminCampaign(
    id: EntityId,
    adminId: EntityId,
    action: 'approve' | 'reject' | 'pause' | 'activate',
    reason?: string | null
  ): Promise<{ ok: boolean; error?: string }>;
  listAdminPayments(): Promise<Array<Record<string, unknown>>>;
  verifyPayment(
    paymentId: EntityId,
    adminId: EntityId,
    action: 'approve' | 'reject' | 'cancel',
    adminNote: string | null
  ): Promise<{ ok: boolean }>;
  listUsers(): Promise<AuthUserRecord[]>;
  updateAdminUser(
    targetId: EntityId,
    input: { role?: 'user' | 'admin'; status?: 'active' | 'suspended' }
  ): Promise<AuthUserRecord | null>;
  listAnnouncements(): Promise<Array<Record<string, unknown>>>;
  createAnnouncement(input: {
    title: string;
    summary: string;
    category: string;
  }): Promise<Record<string, unknown>>;
  deleteAnnouncement(id: EntityId): Promise<void>;
  listContactMessages(): Promise<Array<Record<string, unknown>>>;

  // Live Support (AI + Admin Handoff)
  findOpenSupportConversation(filter: {
    userId?: EntityId | null;
    guestTokenHash?: string | null;
  }): Promise<SupportConversationRecord | null>;
  getSupportConversationByUuid(publicUuid: string): Promise<SupportConversationRecord | null>;
  getSupportConversationById(id: EntityId): Promise<SupportConversationRecord | null>;
  createSupportConversation(input: {
    publicUuid?: string;
    userId?: EntityId | null;
    guestTokenHash?: string | null;
    visitorName: string;
    visitorEmail?: string | null;
    visitorHash: string;
    mode?: SupportConversationMode;
  }): Promise<SupportConversationRecord>;
  listSupportMessages(
    conversationId: EntityId,
    opts?: { afterId?: number; limit?: number }
  ): Promise<SupportMessageRecord[]>;
  addSupportMessage(input: {
    conversationId: EntityId;
    senderType: SupportMessageSenderType;
    senderUserId?: EntityId | null;
    senderLabel: string;
    content: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ message: SupportMessageRecord; conversation: SupportConversationRecord }>;
  updateSupportConversation(
    id: EntityId,
    patch: Partial<{
      mode: SupportConversationMode;
      status: SupportConversationStatus;
      assignedAdminId: EntityId | null;
      handoffReason: string | null;
      aiSummary: string | null;
      visitorName: string;
      visitorEmail: string | null;
      closedAt: string | null;
      closedBy: EntityId | null;
    }>
  ): Promise<SupportConversationRecord | null>;
  markSupportConversationRead(id: EntityId, audience: 'admin' | 'user'): Promise<void>;
  listAdminSupportConversations(filter?: {
    mode?: SupportConversationMode | 'all';
    status?: SupportConversationStatus | 'all';
    limit?: number;
  }): Promise<SupportConversationRecord[]>;
  getAdminSupportOverview(): Promise<SupportOverviewStats>;
}
