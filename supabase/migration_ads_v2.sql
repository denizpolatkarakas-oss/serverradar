-- ============================================================================
-- ServerRadar – Reklam ve Ödeme Sistemi V2 Veritabanı Migration
-- Mevcut verileri, kullanıcıları, sunucuları ve Discovery tablolarını korur.
-- Supabase Dashboard -> SQL Editor içinde güvenle tekrar çalıştırılabilir (Idempotent).
-- ============================================================================

-- 1. Reklam Paketlerini 7 Gün Sabit Süreye Uyarla (Mevcut fiyatları koru, yoksa seed et)
UPDATE public.advertising_packages
SET duration_days = 7
WHERE duration_days IS DISTINCT FROM 7;

UPDATE public.advertising_packages
SET features = replace(
  replace(
    replace(features::text, '14 gün', '7 gün'),
    '21 gün', '7 gün'
  ),
  '30 gün', '7 gün'
)::jsonb
WHERE features::text LIKE '%14 gün%'
   OR features::text LIKE '%21 gün%'
   OR features::text LIKE '%30 gün%';

INSERT INTO public.advertising_packages (name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order) VALUES
  (
    'Standart',
    'standart',
    250,
    7,
    'listing_highlight',
    'Sunucu rehberinde belirgin çerçeve ve öncelikli listeleme sırası.',
    '["7 gün liste vurgusu","Doğrulanmış sunucu işareti","Masaüstü ve mobil gösterim raporu"]'::jsonb,
    true,
    1
  ),
  (
    'Öne Çıkan',
    'one-cikan',
    500,
    7,
    'featured_grid',
    'Ana sayfa öne çıkanlar bölümünde görünürlük ve kategori üst sırası.',
    '["7 gün ana sayfa vitrini","Kategori filtrelerinde üst sıra","Açılış takvimi vurgusu"]'::jsonb,
    true,
    2
  ),
  (
    'Premium',
    'premium',
    1000,
    7,
    'premium_spotlight',
    'Sponsorlu rozet, geniş kart sunumu ve hafta boyunca maksimum erişim.',
    '["7 gün sponsorlu vitrin","Detaylı günlük ve haftalık CTR raporu","Masaüstü + mobil öncelikli görünüm"]'::jsonb,
    true,
    3
  ),
  (
    'Ana Sayfa Sponsorluğu',
    'ana-sayfa-sponsorlugu',
    1500,
    7,
    'homepage_banner',
    'Ana sayfa özel geniş afiş alanı ve en yüksek tıklama dönüşümü.',
    '["7 gün geniş afiş alanı","En yüksek öncelikli yerleşim","Gerçek zamanlı gösterim ve cihaz bazlı CTR"]'::jsonb,
    true,
    4
  )
ON CONFLICT (slug) DO NOTHING;

-- 2. Reklam Görsel Depolama Varlıkları (Base64 veritabanında tutulmaz)
CREATE TABLE IF NOT EXISTS public.ad_media_assets (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  storage_key TEXT NOT NULL UNIQUE,
  storage_provider TEXT NOT NULL DEFAULT 'supabase_storage' CHECK (storage_provider IN ('supabase_storage', 'local_fs', 'r2')),
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INT NOT NULL,
  original_filename TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_media_user ON public.ad_media_assets(user_id);

-- 3. Kampanya Tablosunu V2 Alanlarıyla Genişlet
ALTER TABLE public.advertising_campaigns
  ADD COLUMN IF NOT EXISTS image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS image_approval_status TEXT NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS image_rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS device_target TEXT NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS placement_slot TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'advertising_campaigns_image_approval_check'
  ) THEN
    ALTER TABLE public.advertising_campaigns
      ADD CONSTRAINT advertising_campaigns_image_approval_check
      CHECK (image_approval_status IN ('pending', 'approved', 'rejected'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'advertising_campaigns_device_target_check'
  ) THEN
    ALTER TABLE public.advertising_campaigns
      ADD CONSTRAINT advertising_campaigns_device_target_check
      CHECK (device_target IN ('all', 'desktop', 'mobile'));
  END IF;
END $$;

-- 4. Ödeme Tablosunu V2 Durumları ve Red Nedeni ile Genişlet (reference_code isteğe bağlı/varsayılan boş)
ALTER TABLE public.payments
  ALTER COLUMN reference_code SET DEFAULT '';

ALTER TABLE public.payments
  ALTER COLUMN reference_code DROP NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_status_check') THEN
    ALTER TABLE public.payments DROP CONSTRAINT payments_status_check;
  END IF;
  ALTER TABLE public.payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled'));
END $$;

-- 5. Banka ve IBAN Ayarları (Tekil ayar kaydı, kod içine IBAN yazılmaz)
CREATE TABLE IF NOT EXISTS public.bank_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  bank_name TEXT NOT NULL DEFAULT '',
  account_holder TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  payment_description TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);

INSERT INTO public.bank_settings (id, bank_name, account_holder, iban, payment_description, instructions)
VALUES (
  1,
  '',
  '',
  '',
  'ServerRadar 7 Günlük Reklam Paketi',
  'Ödemenizi yukarıdaki banka hesabına havale/EFT ile gönderdikten sonra ödeme bildirimi formunu doldurun. Yöneticimiz banka hesabını kontrol ederek kampanyanızı onaylayacaktır.'
)
ON CONFLICT (id) DO NOTHING;

-- 6. Reklam Yerleşimleri (Masaüstü & Mobil & Popup bağımsız yönetimi)
CREATE TABLE IF NOT EXISTS public.ad_placements (
  id BIGSERIAL PRIMARY KEY,
  slot_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  device_type TEXT NOT NULL CHECK (device_type IN ('desktop', 'mobile')),
  is_active BOOLEAN NOT NULL DEFAULT false,
  campaign_id BIGINT REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  target_url TEXT NOT NULL DEFAULT '',
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  popup_cooldown_hours INT NOT NULL DEFAULT 12,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive', 'expired')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.ad_placements (slot_key, name, device_type, is_active, status, popup_cooldown_hours) VALUES
  ('desktop_left', 'Masaüstü Sol Dikey Reklam', 'desktop', false, 'inactive', 12),
  ('desktop_right', 'Masaüstü Sağ Dikey Reklam', 'desktop', false, 'inactive', 12),
  ('desktop_top', 'Masaüstü Üst Yatay Banner', 'desktop', false, 'inactive', 12),
  ('desktop_popup', 'Masaüstü Açılış Popup Reklamı', 'desktop', false, 'inactive', 12),
  ('mobile_top', 'Mobil Üst Banner', 'mobile', false, 'inactive', 12),
  ('mobile_inline', 'Mobil İçerik İçi Reklam', 'mobile', false, 'inactive', 12),
  ('mobile_popup', 'Mobil Açılış Popup Reklamı', 'mobile', false, 'inactive', 12)
ON CONFLICT (slot_key) DO NOTHING;

-- 7. Reklam Etkileşim Analitiği – Cihaz ve Yerleşim Alanları
ALTER TABLE public.advertisement_events
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'desktop',
  ADD COLUMN IF NOT EXISTS placement_slot TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'advertisement_events_device_type_check'
  ) THEN
    ALTER TABLE public.advertisement_events
      ADD CONSTRAINT advertisement_events_device_type_check
      CHECK (device_type IN ('desktop', 'mobile'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_events_camp_created ON public.advertisement_events(campaign_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ad_events_device ON public.advertisement_events(campaign_id, event_type, device_type);

-- 8. RLS ve Yetkiler (Yeni V2 Tabloları)
ALTER TABLE public.ad_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_placements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_bank_settings" ON public.bank_settings;
CREATE POLICY "public_read_bank_settings" ON public.bank_settings
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "public_read_active_placements" ON public.ad_placements;
CREATE POLICY "public_read_active_placements" ON public.ad_placements
  FOR SELECT USING (is_active = true AND status = 'active');

GRANT ALL PRIVILEGES ON TABLE
  public.ad_media_assets,
  public.bank_settings,
  public.ad_placements
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE public.ad_media_assets FROM anon, authenticated;
GRANT SELECT ON TABLE public.bank_settings, public.ad_placements TO anon, authenticated;
