-- ============================================================================
-- ServerRadar Otonom Metin2 Sunucu Keşif Altyapısı – Supabase SQL Migration
-- Mevcut verileri (users, servers, categories, campaigns, payments vb.) korur.
-- Supabase Dashboard -> SQL Editor üzerinden güvenle çalıştırabilirsiniz.
-- ============================================================================

-- 1. Araştırma Kaynakları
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

-- 2. Bulunan Sunucu Adayları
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

-- 3. Adayların Bulunduğu Kaynaklar ve Alan Bazlı Kanıtlar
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

-- 4. Tarama İşlemleri ve Parçalı İş Kuyruğu Durumu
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

-- 5. Tarama Olay ve Hata Kayıtları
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

-- 6. Tarama ve Cron Ayarları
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

-- İndeksler
CREATE INDEX IF NOT EXISTS idx_discovery_sources_active
  ON public.discovery_sources(is_active, approval_status);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_status
  ON public.discovery_candidates(status, confidence_score DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_norm_name
  ON public.discovery_candidates(normalized_name);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_domain
  ON public.discovery_candidates(canonical_domain);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_discord
  ON public.discovery_candidates(discord_invite_code);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_discovered
  ON public.discovery_candidates(first_discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_v2_filter
  ON public.discovery_candidates(is_real_server, opening_status, confidence_tier);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovery_candidates_published_srv
  ON public.discovery_candidates(published_server_id)
  WHERE published_server_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_discovery_cand_sources_cid
  ON public.discovery_candidate_sources(candidate_id);
CREATE INDEX IF NOT EXISTS idx_discovery_scans_started
  ON public.discovery_scans(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_discovery_scans_status
  ON public.discovery_scans(status);
CREATE INDEX IF NOT EXISTS idx_discovery_scan_logs_scan
  ON public.discovery_scan_logs(scan_id, id DESC);

-- ============================================================================
-- Güvenli RLS Politikaları ve Yetkilendirmeler
-- Keşif verileri kamuya kapalıdır; yalnızca Backend (service_role) erişebilir.
-- ============================================================================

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

-- ============================================================================
-- Varsayılan Ayarlar ve Başlangıç Gerçek Kaynakları (Idempotent)
-- ============================================================================

INSERT INTO public.discovery_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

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
