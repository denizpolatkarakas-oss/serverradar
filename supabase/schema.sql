-- ServerRadar Supabase / PostgreSQL Şeması
-- Üretim ortamında Supabase SQL Editor üzerinden çalıştırılabilir.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Kullanıcılar
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  discord_tag TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
  rates JSONB NOT NULL DEFAULT '{}'::jsonb,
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

-- Row Level Security (RLS)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.servers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.server_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertising_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertising_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.page_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.advertisement_events ENABLE ROW LEVEL SECURITY;

-- Genel okuma politikaları
CREATE POLICY "public_read_categories" ON public.categories FOR SELECT USING (true);
CREATE POLICY "public_read_servers" ON public.servers FOR SELECT USING (true);
CREATE POLICY "public_read_active_packages" ON public.advertising_packages FOR SELECT USING (is_active = true);
CREATE POLICY "public_read_active_campaigns" ON public.advertising_campaigns FOR SELECT USING (status = 'active');

-- Kullanıcı kendi verisine erişir, yöneticiler tümüne erişir
CREATE POLICY "user_own_submissions" ON public.server_submissions
  FOR ALL USING (
    auth.uid() = (SELECT auth_user_id FROM public.users WHERE id = user_id)
    OR EXISTS (SELECT 1 FROM public.users u WHERE u.auth_user_id = auth.uid() AND u.role = 'admin')
  );

CREATE POLICY "user_own_payments" ON public.payments
  FOR SELECT USING (
    auth.uid() = (SELECT auth_user_id FROM public.users WHERE id = user_id)
    OR EXISTS (SELECT 1 FROM public.users u WHERE u.auth_user_id = auth.uid() AND u.role = 'admin')
  );
