-- ============================================================================
-- ServerRadar – Reklam Satın Alma ve Sipariş Yönetim Sistemi Migration
-- Mevcut verileri, kullanıcıları, sunucuları, canlı destek ve Discovery tablolarını korur.
-- Supabase Dashboard -> SQL Editor içinde güvenle tekrar çalıştırılabilir (Idempotent).
-- ============================================================================

-- 1. Reklam Ürünleri (3 sabit reklam ürünü — yalnızca fiyat/açıklama güncellenebilir)
CREATE TABLE IF NOT EXISTS public.ad_products (
  id BIGSERIAL PRIMARY KEY,
  product_key TEXT NOT NULL UNIQUE CHECK (product_key IN ('wide_package', 'popup_ad', 'slider_ad')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_tl NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (price_tl >= 0),
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days = 7),
  slot_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.ad_products (product_key, name, description, price_tl, duration_days, slot_keys, is_active, sort_order)
VALUES
  (
    'wide_package',
    'Geniş Reklam Alanı Paketi (Sol + Sağ + Üst)',
    'Masaüstü sol ve sağ dikey alanlar ile üst yatay banner alanında aynı anda görünüm sağlayan tam kapsamlı reklam paketi.',
    3500,
    7,
    '["desktop_left","desktop_right","desktop_top"]'::jsonb,
    true,
    1
  ),
  (
    'popup_ad',
    'Giriş Pop-up Reklamı',
    'Ziyaretçiler siteye giriş yaptığında açılan büyük pop-up pencerede sunucunuzu öne çıkarın.',
    1500,
    7,
    '["desktop_popup"]'::jsonb,
    true,
    2
  ),
  (
    'slider_ad',
    'Orta Alan – Ana Sayfa Slider Reklamı',
    'ServerRadar ana sayfasının orta bölümünde bulunan, otomatik kayan görselli reklam alanında sunucunuzu tanıtın.',
    2000,
    7,
    '["home_slider_1","home_slider_2","home_slider_3","home_slider_4","home_slider_5"]'::jsonb,
    true,
    3
  )
ON CONFLICT (product_key) DO NOTHING;

-- 2. Reklam Siparişleri
CREATE TABLE IF NOT EXISTS public.ad_orders (
  id BIGSERIAL PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES public.ad_products(id) ON DELETE RESTRICT,
  product_key TEXT NOT NULL CHECK (product_key IN ('wide_package', 'popup_ad', 'slider_ad')),
  product_name_snapshot TEXT NOT NULL,
  allocated_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
  server_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_info TEXT NOT NULL,
  ad_title TEXT NOT NULL,
  ad_description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  target_url TEXT NOT NULL,
  price_tl NUMERIC(10,2) NOT NULL CHECK (price_tl >= 0),
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days = 7),
  payment_method TEXT NOT NULL DEFAULT 'bank_transfer' CHECK (payment_method IN ('bank_transfer', 'eft')),
  sender_name TEXT NOT NULL DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'rejected', 'cancelled')),
  order_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (order_status IN ('pending_payment', 'awaiting_approval', 'active', 'paused', 'rejected', 'cancelled', 'expired')),
  reservation_expires_at TIMESTAMPTZ,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  admin_note TEXT,
  rejection_reason TEXT,
  payment_verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  payment_verified_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_orders_user ON public.ad_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON public.ad_orders(order_status, payment_status, created_at DESC);

-- 3. Atomik Alan Rezervasyon Kilidi (Aynı slot aynı anda yalnızca 1 reserved/active siparişe ait olabilir)
CREATE TABLE IF NOT EXISTS public.ad_slot_reservations (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'active', 'released', 'expired')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ad_slot_reservations_unique_busy
  ON public.ad_slot_reservations(slot_key)
  WHERE status IN ('reserved', 'active');

CREATE INDEX IF NOT EXISTS idx_ad_slot_reservations_order
  ON public.ad_slot_reservations(order_id);

-- 4. ad_placements tablosuna sipariş bağlantısı & slider varsayılan satırları
ALTER TABLE public.ad_placements
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.ad_orders(id) ON DELETE SET NULL;

INSERT INTO public.ad_placements (slot_key, name, device_type, is_active, status, popup_cooldown_hours) VALUES
  ('home_slider_1', 'Ana Sayfa Slider – 1. Görsel', 'desktop', false, 'inactive', 12),
  ('home_slider_2', 'Ana Sayfa Slider – 2. Görsel', 'desktop', false, 'inactive', 12),
  ('home_slider_3', 'Ana Sayfa Slider – 3. Görsel', 'desktop', false, 'inactive', 12),
  ('home_slider_4', 'Ana Sayfa Slider – 4. Görsel', 'desktop', false, 'inactive', 12),
  ('home_slider_5', 'Ana Sayfa Slider – 5. Görsel', 'desktop', false, 'inactive', 12)
ON CONFLICT (slot_key) DO NOTHING;

-- 5. RLS ve Yetkiler
ALTER TABLE public.ad_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_slot_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_ad_products" ON public.ad_products;
CREATE POLICY "public_read_ad_products" ON public.ad_products
  FOR SELECT USING (is_active = true);

GRANT ALL PRIVILEGES ON TABLE
  public.ad_products,
  public.ad_orders,
  public.ad_slot_reservations
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE public.ad_orders, public.ad_slot_reservations FROM anon, authenticated;
GRANT SELECT ON TABLE public.ad_products TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
