-- ============================================================================
-- ServerRadar – Otomatik Sunucu Keşif ve Doğrulama Sistemi Fabrika Ayarlarına Sıfırlama
-- ============================================================================
-- AMAÇ:
--   Otomatik keşif sisteminin bütün geçmiş tarama, aday, URL, hata, log ve
--   sayaç verilerini temizleyerek sistemi ilk kurulumdaki temiz başlangıç
--   durumuna döndürür.
--
-- GÜVENLİK GARANTİSİ:
--   - CASCADE KULLANILMAZ: Yalnızca discovery_* tabloları hedeflenir.
--   - users, servers, server_submissions, categories, advertising_*, ad_*,
--     payments, bank_settings, announcements, page_views ve support_*
--     tablolarına KESİNLİKLE dokunulmaz.
--   - Tüm işlemler tek bir atomik TRANSACTION (BEGIN ... COMMIT) içindedir.
--
-- KULLANIM:
--   Supabase Dashboard -> SQL Editor üzerinden doğrudan çalıştırılabilir.
-- ============================================================================

BEGIN;

-- 1. Geçmiş keşif verilerini temizle ve ID sayaçlarını (BIGSERIAL) sıfırla
--    (discovery_scan_logs, discovery_scans, discovery_candidate_sources,
--     discovery_candidates ve discovery_sources dışındaki hiçbir tabloya
--     dokunulmaz; beklenmeyen bir dış FK varsa CASCADE olmadığı için işlem
--     güvenle iptal edilir.)
TRUNCATE TABLE
  public.discovery_scan_logs,
  public.discovery_scans,
  public.discovery_candidate_sources,
  public.discovery_candidates,
  public.discovery_sources
RESTART IDENTITY;

-- 2. İlk kurulumdaki 7 varsayılan keşif kaynağını temiz sayaçlarla geri yükle
--    (Otomatik keşifle eklenen ve manuel eklenen tüm özel kaynaklar silinmiş olur.)
INSERT INTO public.discovery_sources (
  name,
  base_url,
  source_type,
  is_active,
  requires_approval,
  approval_status,
  reliability_score,
  crawl_interval_hours,
  discovered_from_url,
  last_scanned_at,
  last_success_at,
  last_error,
  error_count,
  notes
)
VALUES
  (
    'PVPLER.NET Sunucu Listesi',
    'https://pvpler.net/metin2-pvp-serverler',
    'listing_site',
    true,
    false,
    'approved',
    85,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Güncel ve yakında açılacak Metin2 PvP sunucu tanıtım rehberi.'
  ),
  (
    'Metin2Box Açılış Merkezi',
    'https://www.metin2box.com/metin2-serverler',
    'listing_site',
    true,
    false,
    'approved',
    85,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Haftalık Metin2 server açılış takvimi ve tanıtım listesi.'
  ),
  (
    'Metin2PvPServers.org',
    'https://metin2pvpservers.org/sunucular',
    'listing_site',
    true,
    false,
    'approved',
    85,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Metin2 sunucu profilleri, seviye aralıkları ve açılış tarihleri.'
  ),
  (
    'Metin2PvP.com Vitrin',
    'https://www.metin2pvp.com/',
    'listing_site',
    true,
    false,
    'approved',
    80,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Köklü Metin2 özel sunucu tanıtım listesi.'
  ),
  (
    'Metin2 PvP Serverler RSS',
    'https://www.metin2-pvpserverler.com/forums/-/index.rss',
    'rss',
    true,
    false,
    'approved',
    75,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'XenForo forum tabanlı herkese açık RSS konu akışı.'
  ),
  (
    'M2PvPServerler Forum RSS',
    'https://m2pvpserverler.com/forums/-/index.rss',
    'rss',
    true,
    false,
    'approved',
    75,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Herkese açık Metin2 PvP tanıtım forumu RSS akışı.'
  ),
  (
    'Metin2UP Topluluk',
    'https://www.metin2up.com/',
    'forum',
    true,
    false,
    'approved',
    70,
    24,
    NULL,
    NULL,
    NULL,
    NULL,
    0,
    'Metin2 forum ve sunucu topluluk duyuru sayfaları.'
  );

-- 3. discovery_settings tablosunu ilk kurulum fabrika ayarlarına ve
--    11 varsayılan arama kalıbına döndür
INSERT INTO public.discovery_settings (
  id,
  cron_enabled,
  cron_schedule,
  max_sources_per_scan,
  max_pages_per_source,
  max_pages_per_chunk,
  request_timeout_ms,
  per_domain_delay_ms,
  discover_new_sources,
  search_patterns,
  updated_at
)
VALUES (
  1,
  true,
  '0 3 * * *',
  6,
  8,
  2,
  6000,
  450,
  true,
  '[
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
  now()
)
ON CONFLICT (id) DO UPDATE SET
  cron_enabled = EXCLUDED.cron_enabled,
  cron_schedule = EXCLUDED.cron_schedule,
  max_sources_per_scan = EXCLUDED.max_sources_per_scan,
  max_pages_per_source = EXCLUDED.max_pages_per_source,
  max_pages_per_chunk = EXCLUDED.max_pages_per_chunk,
  request_timeout_ms = EXCLUDED.request_timeout_ms,
  per_domain_delay_ms = EXCLUDED.per_domain_delay_ms,
  discover_new_sources = EXCLUDED.discover_new_sources,
  search_patterns = EXCLUDED.search_patterns,
  updated_at = now();

COMMIT;

-- 4. Doğrulama Sorgusu (Sıfırlanan Tablolar, Temiz Sayaçlar ve Korunan Sistemler)
SELECT
  'discovery_scan_logs' AS tablo,
  COUNT(*)::bigint AS kayit_sayisi,
  CASE WHEN COUNT(*) = 0 THEN 'TEMİZ (0)' ELSE 'UYARI' END AS durum
FROM public.discovery_scan_logs
UNION ALL
SELECT
  'discovery_scans',
  COUNT(*)::bigint,
  CASE WHEN COUNT(*) = 0 THEN 'TEMİZ (0)' ELSE 'UYARI' END
FROM public.discovery_scans
UNION ALL
SELECT
  'discovery_candidate_sources',
  COUNT(*)::bigint,
  CASE WHEN COUNT(*) = 0 THEN 'TEMİZ (0)' ELSE 'UYARI' END
FROM public.discovery_candidate_sources
UNION ALL
SELECT
  'discovery_candidates',
  COUNT(*)::bigint,
  CASE WHEN COUNT(*) = 0 THEN 'TEMİZ (0)' ELSE 'UYARI' END
FROM public.discovery_candidates
UNION ALL
SELECT
  'discovery_sources',
  COUNT(*)::bigint,
  CASE
    WHEN COUNT(*) = 7
     AND COUNT(*) FILTER (
       WHERE is_active = true
         AND approval_status = 'approved'
         AND discovered_from_url IS NULL
         AND last_scanned_at IS NULL
         AND last_success_at IS NULL
         AND last_error IS NULL
         AND error_count = 0
     ) = 7
    THEN 'HAZIR (7 varsayılan kaynak, sayaçlar sıfır)'
    ELSE 'UYARI'
  END
FROM public.discovery_sources
UNION ALL
SELECT
  'discovery_settings',
  COUNT(*)::bigint,
  CASE
    WHEN COUNT(*) = 1
     AND bool_and(
       id = 1
       AND cron_enabled = true
       AND cron_schedule = '0 3 * * *'
       AND max_sources_per_scan = 6
       AND max_pages_per_source = 8
       AND max_pages_per_chunk = 2
       AND request_timeout_ms = 6000
       AND per_domain_delay_ms = 450
       AND discover_new_sources = true
       AND jsonb_array_length(search_patterns) = 11
     )
    THEN 'FABRİKA AYARI (11 arama kalıbı)'
    ELSE 'UYARI'
  END
FROM public.discovery_settings
UNION ALL
SELECT 'users (korunan)', COUNT(*)::bigint, 'KORUNDU' FROM public.users
UNION ALL
SELECT 'servers (korunan)', COUNT(*)::bigint, 'KORUNDU' FROM public.servers
UNION ALL
SELECT 'advertising_campaigns (korunan)', COUNT(*)::bigint, 'KORUNDU' FROM public.advertising_campaigns
UNION ALL
SELECT 'ad_orders (korunan)', COUNT(*)::bigint, 'KORUNDU' FROM public.ad_orders
UNION ALL
SELECT 'payments (korunan)', COUNT(*)::bigint, 'KORUNDU' FROM public.payments;
