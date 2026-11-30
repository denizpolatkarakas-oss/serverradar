export type EntityId = string | number;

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
  createPasswordReset(userId: EntityId, tokenHash: string, expiresAt: string): Promise<void>;
  findLatestPasswordReset(
    userId: EntityId,
    tokenHash: string
  ): Promise<{ id: EntityId; expires_at: string; used: boolean } | null>;
  completePasswordReset(resetId: EntityId, userId: EntityId, passwordHash: string): Promise<void>;

  // Public Read & Tracking
  getHomeData(): Promise<Record<string, unknown>>;
  listCategories(): Promise<Array<Record<string, unknown>>>;
  listServers(params: {
    q: string;
    type: string;
    status: string;
    dateFilter: string;
    sort: string;
    page: number;
    limit: number;
  }): Promise<{ servers: Array<Record<string, unknown>>; pagination: Record<string, number> }>;
  getServerBySlug(slug: string): Promise<{
    server: Record<string, unknown>;
    related: Array<Record<string, unknown>>;
  } | null>;
  voteServer(serverId: EntityId): Promise<{ votes: number } | null>;
  listActivePackages(): Promise<Array<Record<string, unknown>>>;
  createContactMessage(input: {
    name: string;
    email: string;
    subject: string;
    message: string;
  }): Promise<void>;
  recordPageView(input: {
    path: string;
    page_type: string;
    server_id: EntityId | null;
    visitor_hash: string;
  }): Promise<boolean>;
  recordAdEvent(input: {
    campaign_id: EntityId;
    event_type: 'impression' | 'click';
    visitor_hash: string;
  }): Promise<boolean>;

  // User Dashboard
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
      reference_code: string;
      payment_method: string;
    }
  ): Promise<{ campaignId: EntityId } | null>;

  // Admin Panel
  getAdminAnalytics(): Promise<Record<string, unknown>>;
  listAdminSubmissions(): Promise<Array<Record<string, unknown>>>;
  reviewSubmission(
    subId: EntityId,
    adminId: EntityId,
    action: 'approve' | 'reject',
    adminNote: string | null
  ): Promise<{ approvedServerId?: EntityId; notFound?: boolean }>;
  listAdminServers(): Promise<Array<Record<string, unknown>>>;
  createAdminServer(
    adminId: EntityId,
    input: ServerSubmissionInput & { is_featured: boolean; is_sponsored: boolean }
  ): Promise<Record<string, unknown>>;
  updateAdminServer(
    id: EntityId,
    input: Partial<ServerSubmissionInput> & { is_featured?: boolean; is_sponsored?: boolean }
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
    }
  ): Promise<{ id: EntityId } | null>;
  updateAdminCampaign(
    id: EntityId,
    input: {
      status?: string;
      banner_title?: string;
      banner_subtitle?: string;
      banner_image?: string;
      target_url?: string;
    }
  ): Promise<boolean>;
  listAdminPayments(): Promise<Array<Record<string, unknown>>>;
  verifyPayment(
    paymentId: EntityId,
    adminId: EntityId,
    action: 'approve' | 'reject',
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
}
