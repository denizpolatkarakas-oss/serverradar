-- ============================================================================
-- ServerRadar Supabase / PostgreSQL Veritabanı Şeması
-- Bu dosyayı Supabase Dashboard -> SQL Editor içinde doğrudan çalıştırabilirsiniz.
-- Mevcut verileri ve kullanıcıları koruyacak şekilde idempotent olarak hazırlanmıştır.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Kullanıcılar
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  discord_tag TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mevcut kurulumlarda password_hash sütunu yoksa güvenle ekle
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '';

-- 2. Kategoriler
CREATE TABLE IF NOT EXISTS public.categories (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order INT NOT NULL DEFAULT 0
);

-- 3. Sunucular
CREATE TABLE IF NOT EXISTS public.servers (
  id BIGSERIAL PRIMARY KEY,
  owner_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  category_id BIGINT REFERENCES public.categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  short_description TEXT NOT NULL,
  description TEXT NOT NULL,
  server_type TEXT NOT NULL,
  level_range TEXT NOT NULL DEFAULT '1-105',
  rates JSONB NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}'::jsonb,
  opening_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
  is_featured BOOLEAN NOT NULL DEFAULT false,
  is_sponsored BOOLEAN NOT NULL DEFAULT false,
  package_tier TEXT NOT NULL DEFAULT 'none' CHECK (package_tier IN ('none', 'featured', 'premium')),
  package_starts_at TIMESTAMPTZ,
  package_ends_at TIMESTAMPTZ,
  package_campaign_id BIGINT,
  cover_image TEXT NOT NULL,
  logo_variant TEXT NOT NULL DEFAULT 'dragon',
  screenshots JSONB NOT NULL DEFAULT '[]'::jsonb,
  website_url TEXT NOT NULL,
  discord_url TEXT NOT NULL,
  social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  votes INT NOT NULL DEFAULT 0,
  detail_views INT NOT NULL DEFAULT 0,
  auto_boost_stage INT NOT NULL DEFAULT 0,
  auto_votes INT NOT NULL DEFAULT 0,
  auto_views INT NOT NULL DEFAULT 0,
  listing_status TEXT NOT NULL DEFAULT 'active' CHECK (listing_status IN ('active', 'expired')),
  published_at TIMESTAMPTZ,
  listing_starts_at TIMESTAMPTZ,
  listing_ends_at TIMESTAMPTZ,
  expired_at TIMESTAMPTZ,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_servers_listing_expiry
  ON public.servers (listing_status, listing_ends_at)
  WHERE listing_status = 'active' AND listing_ends_at IS NOT NULL;

-- 4. Sunucu Başvuruları (Yönetici Onayı Gerektirir)
CREATE TABLE IF NOT EXISTS public.server_submissions (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  approved_server_id BIGINT REFERENCES public.servers(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  category_id BIGINT REFERENCES public.categories(id) ON DELETE SET NULL,
  server_type TEXT NOT NULL,
  level_range TEXT NOT NULL DEFAULT '1-105',
  rates JSONB NOT NULL DEFAULT '{"exp":"%100","drop":"%100","yang":"%100"}'::jsonb,
  opening_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('online', 'upcoming', 'closed')),
  short_description TEXT NOT NULL,
  description TEXT NOT NULL,
  cover_image TEXT NOT NULL,
  logo_variant TEXT NOT NULL DEFAULT 'dragon',
  screenshots JSONB NOT NULL DEFAULT '[]'::jsonb,
  website_url TEXT NOT NULL,
  discord_url TEXT NOT NULL,
  social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Reklam Paketleri
CREATE TABLE IF NOT EXISTS public.advertising_packages (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  price_tl NUMERIC(10, 2) NOT NULL,
  duration_days INT NOT NULL DEFAULT 30,
  placement TEXT NOT NULL CHECK (placement IN ('listing_highlight', 'featured_grid', 'premium_spotlight', 'homepage_banner')),
  description TEXT NOT NULL,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0
);

-- 6. Reklam Kampanyaları
CREATE TABLE IF NOT EXISTS public.advertising_campaigns (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  package_id BIGINT NOT NULL REFERENCES public.advertising_packages(id),
  server_id BIGINT REFERENCES public.servers(id) ON DELETE SET NULL,
  server_name TEXT NOT NULL,
  placement TEXT NOT NULL,
  banner_title TEXT NOT NULL,
  banner_subtitle TEXT NOT NULL DEFAULT '',
  banner_image TEXT NOT NULL,
  target_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'paused', 'rejected', 'expired')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  package_name_snapshot TEXT,
  price_tl_snapshot NUMERIC(10, 2),
  duration_days_snapshot INT,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Manuel Ödeme Kayıtları
CREATE TABLE IF NOT EXISTS public.payments (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES public.advertising_campaigns(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  package_id BIGINT NOT NULL REFERENCES public.advertising_packages(id),
  amount_tl NUMERIC(10, 2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'TRY',
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer',
  reference_code TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT,
  verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Sayfa Görüntüleme Analitiği
CREATE TABLE IF NOT EXISTS public.page_views (
  id BIGSERIAL PRIMARY KEY,
  path TEXT NOT NULL,
  page_type TEXT NOT NULL,
  server_id BIGINT REFERENCES public.servers(id) ON DELETE SET NULL,
  visitor_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 9. Reklam Etkileşim Analitiği
CREATE TABLE IF NOT EXISTS public.advertisement_events (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT NOT NULL REFERENCES public.advertising_campaigns(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('impression', 'click')),
  visitor_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 10. Duyurular
CREATE TABLE IF NOT EXISTS public.announcements (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Platform',
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_active BOOLEAN NOT NULL DEFAULT true
);

-- 11. Şifre Sıfırlama Kodları
CREATE TABLE IF NOT EXISTS public.password_resets (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. İletişim Mesajları
CREATE TABLE IF NOT EXISTS public.contact_messages (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- İndeksler
CREATE INDEX IF NOT EXISTS idx_servers_status ON public.servers(status);
CREATE INDEX IF NOT EXISTS idx_servers_type ON public.servers(server_type);
CREATE INDEX IF NOT EXISTS idx_page_views_created ON public.page_views(created_at);
CREATE INDEX IF NOT EXISTS idx_ad_events_campaign ON public.advertisement_events(campaign_id, event_type);
CREATE INDEX IF NOT EXISTS idx_submissions_user ON public.server_submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON public.payments(user_id);

-- ============================================================================
-- Row Level Security (RLS)
-- Not: Express sunucusu yalnızca sunucu tarafında SUPABASE_SECRET_KEY (sb_secret_)
-- kullanır. Doğrudan anonim / tarayıcı erişimlerine karşı özel tablolar kilitlidir.
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.server_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertising_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertising_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertisement_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_resets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

-- Herkese açık salt okunur politikalar
DROP POLICY IF EXISTS "public_read_categories" ON public.categories;
CREATE POLICY "public_read_categories" ON public.categories
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "public_read_servers" ON public.servers;
CREATE POLICY "public_read_servers" ON public.servers
  FOR SELECT USING (listing_status = 'active');

DROP POLICY IF EXISTS "public_read_active_packages" ON public.advertising_packages;
CREATE POLICY "public_read_active_packages" ON public.advertising_packages
  FOR SELECT USING (is_active = true);

DROP POLICY IF EXISTS "public_read_active_campaigns" ON public.advertising_campaigns;
CREATE POLICY "public_read_active_campaigns" ON public.advertising_campaigns
  FOR SELECT USING (status = 'active');

DROP POLICY IF EXISTS "public_read_active_announcements" ON public.announcements;
CREATE POLICY "public_read_active_announcements" ON public.announcements
  FOR SELECT USING (is_active = true);

-- Özel tablolarda (users, server_submissions, payments, page_views,
-- advertisement_events, password_resets, contact_messages) anonim erişim politikası
-- tanımlanmaz; böylece tarayıcıdan doğrudan erişim tamamen kapalı kalır.
-- Tüm kimlik doğrulama, sahiplik ve yönetici kontrolleri Express backend'de uygulanır.

-- ============================================================================
-- PostgreSQL Tablo ve Sıra Yetkileri (service_role için zorunlu)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE
  public.users,
  public.categories,
  public.servers,
  public.server_submissions,
  public.advertising_packages,
  public.advertising_campaigns,
  public.payments,
  public.page_views,
  public.advertisement_events,
  public.announcements,
  public.password_resets,
  public.contact_messages
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE
  public.users,
  public.server_submissions,
  public.payments,
  public.page_views,
  public.advertisement_events,
  public.password_resets,
  public.contact_messages
FROM anon, authenticated;

GRANT SELECT ON TABLE
  public.categories,
  public.servers,
  public.advertising_packages,
  public.advertising_campaigns,
  public.announcements
TO anon, authenticated;


-- ============================================================================
-- Başlangıç Verileri (Mevcut kayıtlar varsa dokunmaz - Idempotent)
-- ============================================================================

INSERT INTO public.categories (name, slug, description, sort_order) VALUES
  ('Emek', 'emek', 'Klasik 1-99 ve 1-105 zorlukta uzun soluklu Metin2 deneyimi.', 1),
  ('Farm', 'farm', 'Yüksek metin ve boss odaklı ekipman geliştirme sunucuları.', 2),
  ('PvP', 'pvp', 'Hızlı gelişim, lonca savaşları ve turnuva odaklı rekabet.', 3),
  ('Orta Emek', 'orta-emek', 'Dengeli drop oranları ile hem farm hem PvP keyfi.', 4),
  ('Zor Emek', 'zor-emek', 'Saf nostalji, düşük oranlar ve gerçek ticaret ekonomisi.', 5)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order) VALUES
  (
    'Öne Çıkan',
    'one-cikan',
    500,
    7,
    'featured_grid',
    'Ana sayfa Öne Çıkan Sunucular vitrininde görünürlük, rehberde öncelikli sıralama ve belirgin kart tasarımı.',
    '["Ana sayfa Öne Çıkan Sunucular bölümünde yayın","Normal sunucuların üzerinde öncelikli sıralama","Özel Öne Çıkan rozeti ve vurgulu kart çerçevesi"]'::jsonb,
    true,
    1
  ),
  (
    'Premium',
    'premium',
    1000,
    7,
    'premium_spotlight',
    'Ana sayfanın en üstündeki Premium Sunucular alanında en yüksek prestijli görünüm ve maksimum erişim.',
    '["Ana sayfanın en üstünde Premium Sunucular vitrini","Tüm sunucuların ve Öne Çıkanların üzerinde zirve sıralama","Altın çerçeveli prestijli Premium kart tasarımı ve rozet"]'::jsonb,
    true,
    2
  )
ON CONFLICT (slug) DO NOTHING;

-- ============================================================================
-- Otonom Metin2 Sunucu Keşif Altyapısı (13–18. Tablolar)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.discovery_sources (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL DEFAULT 'listing_site' CHECK (
    source_type IN (
      'listing_site',
      'forum',
      'rss',
      'sitemap',
      'announcement',
      'blog',
      'discord_directory',
      'search_discovery'
    )
  ),
  is_active BOOLEAN NOT NULL DEFAULT true,
  requires_approval BOOLEAN NOT NULL DEFAULT false,
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (
    approval_status IN ('pending', 'approved', 'rejected')
  ),
  reliability_score INT NOT NULL DEFAULT 75 CHECK (reliability_score >= 0 AND reliability_score <= 100),
  crawl_interval_hours INT NOT NULL DEFAULT 24 CHECK (crawl_interval_hours >= 1 AND crawl_interval_hours <= 168),
  discovered_from_url TEXT,
  last_scanned_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  error_count INT NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.discovery_candidates (
  id BIGSERIAL PRIMARY KEY,
  normalized_name TEXT NOT NULL,
  canonical_domain TEXT,
  server_name TEXT NOT NULL,
  website_url TEXT,
  promotion_url TEXT,
  discord_url TEXT,
  discord_invite_code TEXT,
  opening_date TEXT,
  opening_time TEXT,
  opening_date_confirmed BOOLEAN NOT NULL DEFAULT false,
  server_type TEXT,
  server_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_level TEXT,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  description TEXT,
  logo_url TEXT,
  confidence_score INT NOT NULL DEFAULT 0 CHECK (confidence_score >= 0 AND confidence_score <= 100),
  confidence_tier TEXT NOT NULL DEFAULT 'low' CHECK (confidence_tier IN ('strong', 'high', 'review', 'low')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'pending_approval', 'published', 'rejected')
  ),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN ('unverified', 'partial', 'verified', 'conflicted')
  ),
  is_real_server BOOLEAN NOT NULL DEFAULT true,
  candidate_kind TEXT NOT NULL DEFAULT 'real_server' CHECK (
    candidate_kind IN ('real_server', 'non_server', 'uncertain')
  ),
  non_server_reason TEXT,
  opening_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
    opening_status IN ('upcoming', 'opening_today', 'opened', 'past_opened', 'unknown', 'date_conflict')
  ),
  evidence_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  conflicts JSONB NOT NULL DEFAULT '[]'::jsonb,
  duplicate_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_count INT NOT NULL DEFAULT 1,
  independent_source_count INT NOT NULL DEFAULT 1,
  first_discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_server_id BIGINT REFERENCES public.servers(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  rejected_count INT NOT NULL DEFAULT 0,
  last_rejected_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.discovery_candidate_sources (
  id BIGSERIAL PRIMARY KEY,
  candidate_id BIGINT NOT NULL REFERENCES public.discovery_candidates(id) ON DELETE CASCADE,
  source_id BIGINT REFERENCES public.discovery_sources(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  extracted_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, source_url)
);

CREATE TABLE IF NOT EXISTS public.discovery_scans (
  id BIGSERIAL PRIMARY KEY,
  scan_type TEXT NOT NULL DEFAULT 'manual' CHECK (
    scan_type IN ('manual', 'source', 'cron', 'resume', 'retry_failed', 'search')
  ),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'running', 'paused', 'completed', 'failed')
  ),
  trigger_source TEXT,
  target_source_id BIGINT REFERENCES public.discovery_sources(id) ON DELETE SET NULL,
  cursor_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  duration_ms INT NOT NULL DEFAULT 0,
  sources_checked INT NOT NULL DEFAULT 0,
  pages_checked INT NOT NULL DEFAULT 0,
  candidates_found INT NOT NULL DEFAULT 0,
  candidates_updated INT NOT NULL DEFAULT 0,
  duplicates_skipped INT NOT NULL DEFAULT 0,
  new_sources_discovered INT NOT NULL DEFAULT 0,
  errors_count INT NOT NULL DEFAULT 0,
  summary TEXT,
  notification_read BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.discovery_scan_logs (
  id BIGSERIAL PRIMARY KEY,
  scan_id BIGINT NOT NULL REFERENCES public.discovery_scans(id) ON DELETE CASCADE,
  source_id BIGINT REFERENCES public.discovery_sources(id) ON DELETE SET NULL,
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
  url TEXT,
  message TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.discovery_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  cron_enabled BOOLEAN NOT NULL DEFAULT true,
  cron_schedule TEXT NOT NULL DEFAULT '0 3 * * *',
  max_sources_per_scan INT NOT NULL DEFAULT 6,
  max_pages_per_source INT NOT NULL DEFAULT 8,
  max_pages_per_chunk INT NOT NULL DEFAULT 2,
  request_timeout_ms INT NOT NULL DEFAULT 6000,
  per_domain_delay_ms INT NOT NULL DEFAULT 450,
  discover_new_sources BOOLEAN NOT NULL DEFAULT true,
  search_patterns JSONB NOT NULL DEFAULT '[
    "Metin2 yeni server açılış",
    "Metin2 server tanıtım",
    "Metin2 açılıyor",
    "Metin2 server açılış tarihi",
    "Metin2 PvP server",
    "Metin2 emek server",
    "Metin2 farm server",
    "Metin2 global server",
    "Yakında açılacak Metin2 sunucuları",
    "Bugün açılan Metin2 serverlar",
    "Bu hafta açılacak Metin2 serverlar"
  ]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_discovery_sources_active ON public.discovery_sources(is_active, approval_status);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_status ON public.discovery_candidates(status, confidence_score DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_norm_name ON public.discovery_candidates(normalized_name);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_domain ON public.discovery_candidates(canonical_domain);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_discord ON public.discovery_candidates(discord_invite_code);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_discovered ON public.discovery_candidates(first_discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_v2_filter ON public.discovery_candidates(is_real_server, opening_status, confidence_tier);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_candidates_published_srv ON public.discovery_candidates(published_server_id) WHERE published_server_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_discovery_cand_sources_cid ON public.discovery_candidate_sources(candidate_id);
CREATE INDEX IF NOT EXISTS idx_discovery_scans_started ON public.discovery_scans(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_scans_status ON public.discovery_scans(status);
CREATE INDEX IF NOT EXISTS idx_discovery_scan_logs_scan ON public.discovery_scan_logs(scan_id, id DESC);

ALTER TABLE public.discovery_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_candidate_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_scan_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_settings ENABLE ROW LEVEL SECURITY;

GRANT ALL PRIVILEGES ON TABLE
  public.discovery_sources,
  public.discovery_candidates,
  public.discovery_candidate_sources,
  public.discovery_scans,
  public.discovery_scan_logs,
  public.discovery_settings
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE
  public.discovery_sources,
  public.discovery_candidates,
  public.discovery_candidate_sources,
  public.discovery_scans,
  public.discovery_scan_logs,
  public.discovery_settings
FROM anon, authenticated;

INSERT INTO public.discovery_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.discovery_sources (name, base_url, source_type, is_active, requires_approval, approval_status, reliability_score, notes)
VALUES
  ('PVPLER.NET Sunucu Listesi', 'https://pvpler.net/metin2-pvp-serverler', 'listing_site', true, false, 'approved', 85, 'Güncel ve yakında açılacak Metin2 PvP sunucu tanıtım rehberi.'),
  ('Metin2Box Açılış Merkezi', 'https://www.metin2box.com/metin2-serverler', 'listing_site', true, false, 'approved', 85, 'Haftalık Metin2 server açılış takvimi ve tanıtım listesi.'),
  ('Metin2PvPServers.org', 'https://metin2pvpservers.org/sunucular', 'listing_site', true, false, 'approved', 85, 'Metin2 sunucu profilleri, seviye aralıkları ve açılış tarihleri.'),
  ('Metin2PvP.com Vitrin', 'https://www.metin2pvp.com/', 'listing_site', true, false, 'approved', 80, 'Köklü Metin2 özel sunucu tanıtım listesi.'),
  ('Metin2 PvP Serverler RSS', 'https://www.metin2-pvpserverler.com/forums/-/index.rss', 'rss', true, false, 'approved', 75, 'XenForo forum tabanlı herkese açık RSS konu akışı.'),
  ('M2PvPServerler Forum RSS', 'https://m2pvpserverler.com/forums/-/index.rss', 'rss', true, false, 'approved', 75, 'Herkese açık Metin2 PvP tanıtım forumu RSS akışı.'),
  ('Metin2UP Topluluk', 'https://www.metin2up.com/', 'forum', true, false, 'approved', 70, 'Metin2 forum ve sunucu topluluk duyuru sayfaları.')
ON CONFLICT (base_url) DO NOTHING;

