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
  cover_image TEXT NOT NULL,
  logo_variant TEXT NOT NULL DEFAULT 'dragon',
  screenshots JSONB NOT NULL DEFAULT '[]'::jsonb,
  website_url TEXT NOT NULL,
  discord_url TEXT NOT NULL,
  social_links JSONB NOT NULL DEFAULT '{}'::jsonb,
  votes INT NOT NULL DEFAULT 0,
  detail_views INT NOT NULL DEFAULT 0,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
  FOR SELECT USING (true);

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
    'Standart',
    'standart',
    250,
    14,
    'listing_highlight',
    'Sunucu rehberinde belirgin çerçeve ve öncelikli listeleme sırası.',
    '["14 gün liste vurgusu","Doğrulanmış sunucu işareti","Temel tıklama raporlaması"]'::jsonb,
    true,
    1
  ),
  (
    'Öne Çıkan',
    'one-cikan',
    500,
    21,
    'featured_grid',
    'Ana sayfa öne çıkanlar bölümünde görünürlük ve kategori üst sırası.',
    '["21 gün ana sayfa vitrini","Kategori filtrelerinde üst sıra","Açılış takvimi vurgusu"]'::jsonb,
    true,
    2
  ),
  (
    'Premium',
    'premium',
    1000,
    30,
    'premium_spotlight',
    'Sponsorlu rozet, geniş kart sunumu ve tam ay boyunca maksimum erişim.',
    '["30 gün sponsorlu vitrin","Detay sayfası galeri desteği","Haftalık performans özeti"]'::jsonb,
    true,
    3
  ),
  (
    'Ana Sayfa Sponsorluğu',
    'ana-sayfa-sponsorlugu',
    1500,
    30,
    'homepage_banner',
    'Ana sayfa özel geniş afiş alanı ve en yüksek tıklama dönüşümü.',
    '["30 gün geniş afiş alanı","En yüksek öncelikli yerleşim","Gerçek zamanlı gösterim ve CTR takibi"]'::jsonb,
    true,
    4
  )
ON CONFLICT (slug) DO NOTHING;
