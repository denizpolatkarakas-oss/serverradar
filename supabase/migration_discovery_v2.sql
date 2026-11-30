-- ============================================================================
-- ServerRadar Akıllı Metin2 Sunucu Keşif ve Doğrulama Sistemi V2 – SQL Migration
-- Mevcut tüm kullanıcıları, sunucuları, kaynakları ve ~44 aday kaydını KORUR.
-- Tamamen idempotenttir; Supabase SQL Editor üzerinden güvenle çalıştırabilirsiniz.
-- ============================================================================

ALTER TABLE public.discovery_candidates
  ADD COLUMN IF NOT EXISTS confidence_tier TEXT NOT NULL DEFAULT 'low',
  ADD COLUMN IF NOT EXISTS is_real_server BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS candidate_kind TEXT NOT NULL DEFAULT 'real_server',
  ADD COLUMN IF NOT EXISTS non_server_reason TEXT,
  ADD COLUMN IF NOT EXISTS opening_status TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS evidence_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS independent_source_count INT NOT NULL DEFAULT 1;

-- Güvenli CHECK kısıtları (zaten yoksa eklenir)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_discovery_candidates_confidence_tier'
  ) THEN
    ALTER TABLE public.discovery_candidates
      ADD CONSTRAINT chk_discovery_candidates_confidence_tier
      CHECK (confidence_tier IN ('strong', 'high', 'review', 'low'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_discovery_candidates_candidate_kind'
  ) THEN
    ALTER TABLE public.discovery_candidates
      ADD CONSTRAINT chk_discovery_candidates_candidate_kind
      CHECK (candidate_kind IN ('real_server', 'non_server', 'uncertain'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_discovery_candidates_opening_status'
  ) THEN
    ALTER TABLE public.discovery_candidates
      ADD CONSTRAINT chk_discovery_candidates_opening_status
      CHECK (opening_status IN ('upcoming', 'opening_today', 'opened', 'past_opened', 'unknown', 'date_conflict'));
  END IF;
END $$;

-- V2 Filtreleme Performans İndeksleri
CREATE INDEX IF NOT EXISTS idx_discovery_candidates_v2_filter
  ON public.discovery_candidates(is_real_server, opening_status, confidence_tier);

CREATE INDEX IF NOT EXISTS idx_discovery_candidates_v2_kind
  ON public.discovery_candidates(candidate_kind, status);

-- Yetki güvencesi (service_role erişimini koru, anon/authenticated erişimini kapalı tut)
GRANT ALL PRIVILEGES ON TABLE
  public.discovery_sources,
  public.discovery_candidates,
  public.discovery_candidate_sources,
  public.discovery_scans,
  public.discovery_scan_logs,
  public.discovery_settings
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
