-- =============================================================================
-- ServerRadar Ad Model V5 Migration (Self-Contained, Non-Destructive & Idempotent)
-- - Safely upgrades ANY prior Supabase schema state (V1 schema.sql, V2, V2_compat,
--   V3 migration_ad_orders, partial V4 migration_ad_spaces_v4, or partial V5)
-- - Ensures all V4/V5 columns exist on ad_placements (including area_key) BEFORE
--   inserting/updating canonical placement rows
-- - Preserves 5 sellable 7-day products backed by 7 physical areas
-- - Never deletes or resets existing placements, orders, users, payments, or ads
-- - Safe to execute from top to bottom in Supabase SQL Editor and re-run repeatedly
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Reklam Medya Varlıkları (public.ad_media_assets) ve Banka Ayarları
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_media_assets (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  storage_key TEXT NOT NULL UNIQUE,
  storage_provider TEXT NOT NULL DEFAULT 'supabase_storage'
    CHECK (storage_provider IN ('supabase_storage', 'local_fs', 'r2')),
  mime_type TEXT NOT NULL
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif')),
  byte_size INT NOT NULL,
  original_filename TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_media_assets
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'supabase_storage',
  ADD COLUMN IF NOT EXISTS original_filename TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_ad_media_user ON public.ad_media_assets(user_id);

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

INSERT INTO public.bank_settings (
  id, bank_name, account_holder, iban, payment_description, instructions
)
VALUES (
  1,
  '',
  '',
  '',
  'ServerRadar 7 Günlük Reklam Paketi',
  'Ödemenizi yukarıdaki banka hesabına havale/EFT ile gönderdikten sonra ödeme bildirimi formunu doldurun. Yöneticimiz banka hesabını kontrol ederek siparişinizi onaylayacaktır.'
)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. Reklam Ürünleri (public.ad_products) – 5 ürünlü modele esnet ve V5 sütunlarını ekle
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_products (
  id BIGSERIAL PRIMARY KEY,
  product_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_tl NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (price_tl >= 0),
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days = 7),
  area_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  slot_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  dimensions_text TEXT NOT NULL DEFAULT '',
  supported_ratios TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_for_sale BOOLEAN NOT NULL DEFAULT true,
  max_concurrent_ads INT NOT NULL DEFAULT 3,
  sort_order INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_products
  ADD COLUMN IF NOT EXISTS area_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS slot_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS dimensions_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supported_ratios TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_for_sale BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_concurrent_ads INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Eski 3 ürünlü (wide_package, popup_ad, slider_ad) CHECK kısıtını adına bakılmaksızın kaldır
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_products'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%product_key%'
  LOOP
    EXECUTE format('ALTER TABLE public.ad_products DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.ad_products'::regclass
      AND contype IN ('p', 'u')
      AND pg_get_constraintdef(oid) ~* '\(\s*product_key\s*\)'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'ad_products'
      AND indexdef ~* 'UNIQUE.*\bproduct_key\b'
  ) THEN
    ALTER TABLE public.ad_products
      ADD CONSTRAINT ad_products_product_key_key UNIQUE (product_key);
  END IF;
END $$;

UPDATE public.ad_products
SET duration_days = 7
WHERE duration_days IS DISTINCT FROM 7;

-- -----------------------------------------------------------------------------
-- 3. Reklam Siparişleri (public.ad_orders) – V3/V4/V5 tam uyumluluk
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_orders (
  id BIGSERIAL PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_id BIGINT REFERENCES public.ad_products(id) ON DELETE SET NULL,
  product_key TEXT NOT NULL DEFAULT 'multi_space',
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
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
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

ALTER TABLE public.ad_orders
  ADD COLUMN IF NOT EXISTS product_id BIGINT REFERENCES public.ad_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS allocated_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS ad_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS sender_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reservation_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_note TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS payment_verified_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE public.ad_orders ALTER COLUMN product_id DROP NOT NULL;
ALTER TABLE public.ad_orders ALTER COLUMN product_key SET DEFAULT 'multi_space';

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_orders'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%product_key%' OR pg_get_constraintdef(oid) LIKE '%duration_days%')
  LOOP
    EXECUTE format('ALTER TABLE public.ad_orders DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ad_orders'::regclass
      AND conname = 'ad_orders_duration_days_positive'
  ) THEN
    ALTER TABLE public.ad_orders
      ADD CONSTRAINT ad_orders_duration_days_positive CHECK (duration_days >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_orders_user ON public.ad_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_orders_status ON public.ad_orders(order_status, payment_status, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Rezervasyonlar (public.ad_slot_reservations) – eşzamanlı dönüşümlü reklam desteği
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_slot_reservations (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'active', 'released', 'expired')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP INDEX IF EXISTS public.idx_ad_slot_reservations_unique_busy;
CREATE INDEX IF NOT EXISTS idx_ad_slot_reservations_order ON public.ad_slot_reservations(order_id);
CREATE INDEX IF NOT EXISTS idx_ad_slot_reservations_slot_status ON public.ad_slot_reservations(slot_key, status);

-- -----------------------------------------------------------------------------
-- 5. Çoklu Alan Sipariş Kalemleri (public.ad_order_items) – 7 fiziksel alan desteği
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id BIGINT NOT NULL REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  area_key TEXT NOT NULL CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer')),
  slot_key TEXT NOT NULL,
  area_name_snapshot TEXT NOT NULL,
  duration_type TEXT NOT NULL DEFAULT 'weekly' CHECK (duration_type IN ('daily','weekly','monthly')),
  duration_days INT NOT NULL DEFAULT 7 CHECK (duration_days >= 1),
  unit_price_tl NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (unit_price_tl >= 0),
  ad_title TEXT NOT NULL DEFAULT '',
  ad_description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  target_url TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending','approved','rejected','unpublished')),
  item_status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (item_status IN ('pending_payment','awaiting_approval','active','paused','rejected','cancelled','expired')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  impressions_served INT NOT NULL DEFAULT 0,
  last_served_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.ad_order_items
  ADD COLUMN IF NOT EXISTS duration_type TEXT NOT NULL DEFAULT 'weekly',
  ADD COLUMN IF NOT EXISTS duration_days INT NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS unit_price_tl NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ad_title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ad_description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_asset_id BIGINT REFERENCES public.ad_media_assets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS item_status TEXT NOT NULL DEFAULT 'pending_payment',
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS impressions_served INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_served_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.ad_order_items'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%area_key%'
  LOOP
    EXECUTE format('ALTER TABLE public.ad_order_items DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;

  ALTER TABLE public.ad_order_items
    ADD CONSTRAINT ad_order_items_area_key_check
    CHECK (area_key IN ('top_banner','right_sidebar','left_sidebar','entry_popup','center_area','in_list','above_footer'));
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_order_items_order ON public.ad_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_ad_order_items_area_status ON public.ad_order_items(area_key, approval_status, item_status, starts_at, ends_at);

-- -----------------------------------------------------------------------------
-- 6. Reklam Yerleşimleri (public.ad_placements)
--    Eksik V2/V3/V4 sütunlarını (area_key dahil) INSERT'ten ÖNCE idempotent ekle
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_placements (
  id BIGSERIAL PRIMARY KEY,
  slot_key TEXT NOT NULL UNIQUE,
  area_key TEXT,
  name TEXT NOT NULL DEFAULT '',
  device_type TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('desktop', 'mobile')),
  is_active BOOLEAN NOT NULL DEFAULT false,
  area_is_active BOOLEAN NOT NULL DEFAULT true,
  is_for_sale BOOLEAN NOT NULL DEFAULT true,
  daily_price_tl NUMERIC(10,2) NOT NULL DEFAULT 250,
  weekly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 1200,
  monthly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 4000,
  max_concurrent_ads INT NOT NULL DEFAULT 3,
  description TEXT NOT NULL DEFAULT '',
  dimensions_text TEXT NOT NULL DEFAULT '',
  supported_ratios TEXT NOT NULL DEFAULT '',
  display_order INT NOT NULL DEFAULT 0,
  campaign_id BIGINT REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL,
  order_id BIGINT REFERENCES public.ad_orders(id) ON DELETE SET NULL,
  order_item_id BIGINT,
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

-- Mevcut tablo V1/V2/V3 şemasından geliyorsa tüm eksik sütunları ekle
ALTER TABLE public.ad_placements
  ADD COLUMN IF NOT EXISTS slot_key TEXT,
  ADD COLUMN IF NOT EXISTS area_key TEXT,
  ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'desktop',
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS area_is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_for_sale BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_price_tl NUMERIC(10,2) NOT NULL DEFAULT 250,
  ADD COLUMN IF NOT EXISTS weekly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 1200,
  ADD COLUMN IF NOT EXISTS monthly_price_tl NUMERIC(10,2) NOT NULL DEFAULT 4000,
  ADD COLUMN IF NOT EXISTS max_concurrent_ads INT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS dimensions_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS supported_ratios TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS display_order INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS campaign_id BIGINT REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.ad_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS order_item_id BIGINT,
  ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS subtitle TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS target_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS popup_cooldown_hours INT NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Eski V1/compat kolonları, slot_key benzersizliği ve FK/CHECK kısıtları uyumluluğu
DO $$
DECLARE
  v_has_placement_key BOOLEAN;
  v_has_target_device BOOLEAN;
  v_has_active_campaign_id BOOLEAN;
  v_has_legacy_active_campaign_fk BOOLEAN := false;
  v_has_sort_order BOOLEAN;
  v_has_recommended_size BOOLEAN;
  v_has_campaign_fk BOOLEAN;
  v_has_order_fk BOOLEAN;
  v_dup_slots TEXT;
  v_orphan_campaigns TEXT;
  v_campaign_conflicts TEXT;
  fk_rec RECORD;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'placement_key'
  ) INTO v_has_placement_key;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'target_device'
  ) INTO v_has_target_device;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'active_campaign_id'
  ) INTO v_has_active_campaign_id;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'sort_order'
  ) INTO v_has_sort_order;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'recommended_size'
  ) INTO v_has_recommended_size;

  -- Eski placement_key kolonu NOT NULL ise yeni V4/V5 satırlarının eklenebilmesi için NULL kabul et
  IF v_has_placement_key THEN
    ALTER TABLE public.ad_placements ALTER COLUMN placement_key DROP NOT NULL;

    EXECUTE $q$
      UPDATE public.ad_placements
      SET slot_key = CASE placement_key
        WHEN 'left_vertical' THEN 'desktop_left'
        WHEN 'right_vertical' THEN 'desktop_right'
        WHEN 'header_horizontal' THEN 'desktop_top'
        WHEN 'popup' THEN 'desktop_popup'
        WHEN 'mobile_top' THEN 'mobile_top'
        WHEN 'mobile_inline' THEN 'mobile_inline'
        WHEN 'mobile_popup' THEN 'mobile_popup'
        ELSE COALESCE(NULLIF(btrim(placement_key), ''), 'slot_' || id::text)
      END
      WHERE slot_key IS NULL OR btrim(slot_key) = ''
    $q$;
  ELSE
    UPDATE public.ad_placements
    SET slot_key = 'slot_' || id::text
    WHERE slot_key IS NULL OR btrim(slot_key) = '';
  END IF;

  IF v_has_target_device THEN
    ALTER TABLE public.ad_placements ALTER COLUMN target_device SET DEFAULT 'desktop';
    ALTER TABLE public.ad_placements ALTER COLUMN target_device DROP NOT NULL;
    EXECUTE $q$
      UPDATE public.ad_placements
      SET device_type = CASE
        WHEN slot_key IN ('mobile_top', 'mobile_inline', 'mobile_popup') OR target_device = 'mobile'
          THEN 'mobile'
        ELSE 'desktop'
      END
      WHERE device_type IS NULL OR device_type NOT IN ('desktop', 'mobile')
    $q$;
  ELSE
    UPDATE public.ad_placements
    SET device_type = CASE
      WHEN slot_key IN ('mobile_top', 'mobile_inline', 'mobile_popup') THEN 'mobile'
      ELSE 'desktop'
    END
    WHERE device_type IS NULL OR device_type NOT IN ('desktop', 'mobile');
  END IF;

  IF v_has_sort_order THEN
    ALTER TABLE public.ad_placements ALTER COLUMN sort_order SET DEFAULT 0;
  END IF;
  IF v_has_recommended_size THEN
    ALTER TABLE public.ad_placements ALTER COLUMN recommended_size SET DEFAULT '728x90';
  END IF;

  -- Geçersiz veya NULL status değerlerini güvenle normalize et (mevcut geçerli durumlara dokunma)
  UPDATE public.ad_placements
  SET status = CASE WHEN is_active = true THEN 'active' ELSE 'inactive' END
  WHERE status IS NULL OR status NOT IN ('active', 'inactive', 'expired');

  -- Eski active_campaign_id FK varsa güvenli aktarım + çift FK temizliği
  IF v_has_active_campaign_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.conrelid = 'public.ad_placements'::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.advertising_campaigns'::regclass
        AND a.attname = 'active_campaign_id'
    ) INTO v_has_legacy_active_campaign_fk;

    IF v_has_legacy_active_campaign_fk THEN
      EXECUTE $q$
        SELECT string_agg(format('id=%s (slot_key=%s, active_campaign_id=%s)', p.id, p.slot_key, p.active_campaign_id), '; ')
        FROM public.ad_placements p
        LEFT JOIN public.advertising_campaigns c ON c.id = p.active_campaign_id
        WHERE p.active_campaign_id IS NOT NULL AND c.id IS NULL
      $q$ INTO v_orphan_campaigns;

      IF v_orphan_campaigns IS NOT NULL THEN
        RAISE EXCEPTION 'ad_placements.active_campaign_id referans bütünlüğü hatası: %', v_orphan_campaigns;
      END IF;

      EXECUTE $q$
        SELECT string_agg(format('id=%s (slot_key=%s, active_campaign_id=%s, campaign_id=%s)', id, slot_key, active_campaign_id, campaign_id), '; ')
        FROM public.ad_placements
        WHERE active_campaign_id IS NOT NULL AND campaign_id IS NOT NULL AND active_campaign_id <> campaign_id
      $q$ INTO v_campaign_conflicts;

      IF v_campaign_conflicts IS NOT NULL THEN
        RAISE EXCEPTION 'ad_placements kampanya çakışması: %', v_campaign_conflicts;
      END IF;

      EXECUTE $q$
        UPDATE public.ad_placements
        SET campaign_id = active_campaign_id
        WHERE campaign_id IS NULL AND active_campaign_id IS NOT NULL
      $q$;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.ad_placements'::regclass
      AND c.contype = 'f'
      AND c.confrelid = 'public.advertising_campaigns'::regclass
      AND a.attname = 'campaign_id'
  ) INTO v_has_campaign_fk;

  IF NOT v_has_campaign_fk THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_campaign_id_fkey
      FOREIGN KEY (campaign_id) REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL;
  END IF;

  IF v_has_legacy_active_campaign_fk THEN
    FOR fk_rec IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.conrelid = 'public.ad_placements'::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.advertising_campaigns'::regclass
        AND a.attname = 'active_campaign_id'
    LOOP
      EXECUTE format('ALTER TABLE public.ad_placements DROP CONSTRAINT IF EXISTS %I', fk_rec.conname);
    END LOOP;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.ad_placements'::regclass
      AND c.contype = 'f'
      AND c.confrelid = 'public.ad_orders'::regclass
      AND a.attname = 'order_id'
  ) INTO v_has_order_fk;

  IF NOT v_has_order_fk THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES public.ad_orders(id) ON DELETE SET NULL;
  END IF;

  -- slot_key benzersizlik kontrolü ve UNIQUE kısıtının sağlanması (ON CONFLICT (slot_key) için şart)
  SELECT string_agg(format('slot_key="%s" (adet=%s, ids=[%s])', COALESCE(dup.slot_key, '<NULL>'), dup.cnt, dup.ids), '; ')
  INTO v_dup_slots
  FROM (
    SELECT slot_key, COUNT(*) AS cnt, string_agg(id::text, ',' ORDER BY id) AS ids
    FROM public.ad_placements
    GROUP BY slot_key
    HAVING COUNT(*) > 1 OR slot_key IS NULL OR btrim(slot_key) = ''
  ) AS dup;

  IF v_dup_slots IS NOT NULL THEN
    RAISE EXCEPTION 'ad_placements.slot_key benzersizlik kontrolü başarısız! Hiçbir kayıt silinmedi: %', v_dup_slots;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND contype IN ('p', 'u')
      AND pg_get_constraintdef(oid) ~* '\(\s*slot_key\s*\)'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'ad_placements'
      AND indexdef ~* 'UNIQUE.*\bslot_key\b'
  ) THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_slot_key_key UNIQUE (slot_key);
  END IF;

  ALTER TABLE public.ad_placements ALTER COLUMN slot_key SET NOT NULL;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND conname = 'ad_placements_device_type_check'
  ) THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_device_type_check
      CHECK (device_type IN ('desktop', 'mobile'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND conname = 'ad_placements_status_check'
  ) THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_status_check
      CHECK (status IN ('active', 'inactive', 'expired'));
  END IF;
END $$;

-- Tüm canonical yerleşim satırlarını (7 alan + 3 mobil ayna + 5 slider) eksiksiz seed et (mevcutlara dokunmaz)
INSERT INTO public.ad_placements (
  slot_key, area_key, name, device_type, is_active, area_is_active, is_for_sale,
  daily_price_tl, weekly_price_tl, monthly_price_tl, max_concurrent_ads,
  description, dimensions_text, supported_ratios, display_order, status, popup_cooldown_hours
) VALUES
  (
    'desktop_top', 'top_banner', 'Üst Banner Reklamı', 'desktop', false, true, true,
    350, 1750, 6000, 3,
    'Ana sayfada header ve navigasyon menüsünün hemen altında yer alan geniş yatay reklam alanı.',
    '1200×180 px', '21:4 · 6:1 Yatay Banner', 1, 'inactive', 12
  ),
  (
    'desktop_left', 'left_sidebar', 'Sol Sidebar Reklamı', 'desktop', false, true, true,
    250, 1250, 4200, 3,
    'Ana sayfanın sol dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.',
    '240×680 px', '1:3 · 9:16 Dikey Skyscraper', 2, 'inactive', 12
  ),
  (
    'desktop_right', 'right_sidebar', 'Sağ Sidebar Reklamı', 'desktop', false, true, true,
    250, 1250, 4200, 3,
    'Ana sayfanın sağ dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.',
    '240×680 px', '1:3 · 9:16 Dikey Skyscraper', 3, 'inactive', 12
  ),
  (
    'desktop_popup', 'entry_popup', 'Giriş Popup Reklamı', 'desktop', false, true, true,
    300, 1500, 5000, 2,
    'Kullanıcı siteye giriş yaptığında merkezde açılan büyük görsel popup penceresi.',
    '1280×720 px', '16:9 · 4:3 Büyük Görsel', 4, 'inactive', 12
  ),
  (
    'center_area', 'center_area', 'Orta Alan Reklamı', 'desktop', false, true, true,
    400, 2000, 6800, 5,
    'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü reklam alanı.',
    '1280×540 px', '16:9 · 21:9 Geniş Afiş', 5, 'inactive', 12
  ),
  (
    'in_list', 'in_list', 'Liste İçi Reklam', 'desktop', false, true, true,
    200, 1000, 3500, 3,
    'Sunucu listelerinin ve rehber kartlarının arasında akışı bozmadan yer alan yatay sunucu tarzı reklam.',
    '1200×220 px', '5:1 · 16:3 Yatay Liste Kartı', 6, 'inactive', 12
  ),
  (
    'above_footer', 'above_footer', 'Footer Üstü Reklamı', 'desktop', false, true, true,
    220, 1100, 3800, 3,
    'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay kapanış bannerı.',
    '1280×200 px', '6:1 · 16:3 Geniş Yatay Banner', 7, 'inactive', 12
  ),
  (
    'mobile_top', 'top_banner', 'Mobil Üst Banner', 'mobile', false, true, true,
    250, 1200, 4000, 3, '', '', '', 0, 'inactive', 12
  ),
  (
    'mobile_inline', 'right_sidebar', 'Mobil İçerik İçi Reklam', 'mobile', false, true, true,
    250, 1200, 4000, 3, '', '', '', 0, 'inactive', 12
  ),
  (
    'mobile_popup', 'entry_popup', 'Mobil Açılış Popup Reklamı', 'mobile', false, true, true,
    250, 1200, 4000, 2, '', '', '', 0, 'inactive', 12
  ),
  ('home_slider_1', 'center_area', 'Ana Sayfa Slider – 1. Görsel', 'desktop', false, true, true, 250, 1200, 4000, 5, '', '', '', 0, 'inactive', 12),
  ('home_slider_2', 'center_area', 'Ana Sayfa Slider – 2. Görsel', 'desktop', false, true, true, 250, 1200, 4000, 5, '', '', '', 0, 'inactive', 12),
  ('home_slider_3', 'center_area', 'Ana Sayfa Slider – 3. Görsel', 'desktop', false, true, true, 250, 1200, 4000, 5, '', '', '', 0, 'inactive', 12),
  ('home_slider_4', 'center_area', 'Ana Sayfa Slider – 4. Görsel', 'desktop', false, true, true, 250, 1200, 4000, 5, '', '', '', 0, 'inactive', 12),
  ('home_slider_5', 'center_area', 'Ana Sayfa Slider – 5. Görsel', 'desktop', false, true, true, 250, 1200, 4000, 5, '', '', '', 0, 'inactive', 12)
ON CONFLICT (slot_key) DO NOTHING;

-- Mevcut satırlardaki boş area_key / meta alanlarını mevcut özelleştirmeleri ezmeden backfill et
UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Üst Banner Reklamı'),
  daily_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND daily_price_tl = 250 THEN 350 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1750 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 6000 ELSE monthly_price_tl END,
  description = CASE WHEN btrim(description) = '' THEN 'Ana sayfada header ve navigasyon menüsünün hemen altında yer alan geniş yatay reklam alanı.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '1200×180 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '21:4 · 6:1 Yatay Banner' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 1 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'top_banner' ELSE area_key END
WHERE slot_key = 'desktop_top';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Sol Sidebar Reklamı'),
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1250 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 4200 ELSE monthly_price_tl END,
  description = CASE WHEN btrim(description) = '' THEN 'Ana sayfanın sol dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '240×680 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '1:3 · 9:16 Dikey Skyscraper' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 2 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'left_sidebar' ELSE area_key END
WHERE slot_key = 'desktop_left';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Sağ Sidebar Reklamı'),
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1250 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 4200 ELSE monthly_price_tl END,
  description = CASE WHEN btrim(description) = '' THEN 'Ana sayfanın sağ dikey sütununda sabitlenen vitrin alanı; mobilde uyumlu vitrin olarak gösterilir.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '240×680 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '1:3 · 9:16 Dikey Skyscraper' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 3 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'right_sidebar' ELSE area_key END
WHERE slot_key = 'desktop_right';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Giriş Popup Reklamı'),
  daily_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND daily_price_tl = 250 THEN 300 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1500 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 5000 ELSE monthly_price_tl END,
  max_concurrent_ads = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND max_concurrent_ads = 3 THEN 2 ELSE max_concurrent_ads END,
  description = CASE WHEN btrim(description) = '' THEN 'Kullanıcı siteye giriş yaptığında merkezde açılan büyük görsel popup penceresi.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '1280×720 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '16:9 · 4:3 Büyük Görsel' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 4 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'entry_popup' ELSE area_key END
WHERE slot_key = 'desktop_popup';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Orta Alan Reklamı'),
  daily_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND daily_price_tl = 250 THEN 400 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 2000 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 6800 ELSE monthly_price_tl END,
  max_concurrent_ads = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND max_concurrent_ads = 3 THEN 5 ELSE max_concurrent_ads END,
  description = CASE WHEN btrim(description) = '' THEN 'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü reklam alanı.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '1280×540 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '16:9 · 21:9 Geniş Afiş' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 5 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'center_area' ELSE area_key END
WHERE slot_key = 'center_area';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Liste İçi Reklam'),
  daily_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND daily_price_tl = 250 THEN 200 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1000 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 3500 ELSE monthly_price_tl END,
  description = CASE WHEN btrim(description) = '' THEN 'Sunucu listelerinin ve rehber kartlarının arasında akışı bozmadan yer alan yatay sunucu tarzı reklam.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '1200×220 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '5:1 · 16:3 Yatay Liste Kartı' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 6 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'in_list' ELSE area_key END
WHERE slot_key = 'in_list';

UPDATE public.ad_placements
SET
  name = COALESCE(NULLIF(btrim(name), ''), 'Footer Üstü Reklamı'),
  daily_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND daily_price_tl = 250 THEN 220 ELSE daily_price_tl END,
  weekly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND weekly_price_tl = 1200 THEN 1100 ELSE weekly_price_tl END,
  monthly_price_tl = CASE WHEN (area_key IS NULL OR btrim(area_key) = '') AND monthly_price_tl = 4000 THEN 3800 ELSE monthly_price_tl END,
  description = CASE WHEN btrim(description) = '' THEN 'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay kapanış bannerı.' ELSE description END,
  dimensions_text = CASE WHEN btrim(dimensions_text) = '' THEN '1280×200 px' ELSE dimensions_text END,
  supported_ratios = CASE WHEN btrim(supported_ratios) = '' THEN '6:1 · 16:3 Geniş Yatay Banner' ELSE supported_ratios END,
  display_order = CASE WHEN display_order = 0 THEN 7 ELSE display_order END,
  area_key = CASE WHEN area_key IS NULL OR btrim(area_key) = '' THEN 'above_footer' ELSE area_key END
WHERE slot_key = 'above_footer';

UPDATE public.ad_placements SET area_key = 'top_banner' WHERE slot_key = 'mobile_top' AND (area_key IS NULL OR btrim(area_key) = '');
UPDATE public.ad_placements SET area_key = 'right_sidebar' WHERE slot_key = 'mobile_inline' AND (area_key IS NULL OR btrim(area_key) = '');
UPDATE public.ad_placements SET area_key = 'entry_popup' WHERE slot_key = 'mobile_popup' AND (area_key IS NULL OR btrim(area_key) = '');
UPDATE public.ad_placements SET area_key = 'center_area' WHERE slot_key IN ('home_slider_1','home_slider_2','home_slider_3','home_slider_4','home_slider_5') AND (area_key IS NULL OR btrim(area_key) = '');

-- -----------------------------------------------------------------------------
-- 7. 5 Canonical Satılabilir Reklam Ürünü (sabit 7 gün)
--    Mevcut fiyat/açıklama/aktiflik özelleştirmelerini korur; V4 alan ayarlarını devralır
-- -----------------------------------------------------------------------------
INSERT INTO public.ad_products (
  product_key, name, description, price_tl, duration_days,
  area_keys, slot_keys, dimensions_text, supported_ratios,
  is_active, is_for_sale, max_concurrent_ads, sort_order
) VALUES
  (
    'wide_package',
    'Yan + Üst Reklam Paketi',
    'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını tek paket halinde sunan tam kapsamlı 7 günlük vitrin paketi. Üç alan birlikte yayınlanır.',
    3500,
    7,
    '["top_banner","left_sidebar","right_sidebar"]'::jsonb,
    '["desktop_top","mobile_top","desktop_left","desktop_right","mobile_inline"]'::jsonb,
    'Üst: 1200×180 px · Sol/Sağ: 240×680 px',
    'Üst 21:4 · Yanlar 1:3 / 9:16',
    TRUE,
    TRUE,
    3,
    1
  ),
  (
    'popup_ad',
    'Giriş Popup Reklamı',
    'Kullanıcı siteye girdiğinde merkezde açılan yüksek dönüşümlü görsel popup reklam alanı.',
    1500,
    7,
    '["entry_popup"]'::jsonb,
    '["desktop_popup","mobile_popup"]'::jsonb,
    '1280×720 px',
    '16:9 · 4:3 Büyük Görsel',
    TRUE,
    TRUE,
    2,
    2
  ),
  (
    'slider_ad',
    'Orta Alan Reklamı',
    'Ana sayfanın orta bölümünde sunucu vitrinlerinin arasında yer alan geniş ve dönüşümlü afiş alanı.',
    2000,
    7,
    '["center_area"]'::jsonb,
    '["center_area","home_slider_1","home_slider_2","home_slider_3","home_slider_4","home_slider_5"]'::jsonb,
    '1280×540 px',
    '16:9 · 21:9 Geniş Afiş',
    TRUE,
    TRUE,
    5,
    3
  ),
  (
    'in_list',
    'Liste İçi Reklam',
    'Sunucu listelerinin arasında kart düzeniyle uyumlu yatay reklam alanı.',
    COALESCE((SELECT weekly_price_tl FROM public.ad_placements WHERE slot_key = 'in_list' LIMIT 1), 1000),
    7,
    '["in_list"]'::jsonb,
    '["in_list"]'::jsonb,
    '1200×220 px',
    '5:1 · 16:3 Yatay Liste Kartı',
    COALESCE((SELECT area_is_active FROM public.ad_placements WHERE slot_key = 'in_list' LIMIT 1), TRUE),
    COALESCE((SELECT is_for_sale FROM public.ad_placements WHERE slot_key = 'in_list' LIMIT 1), TRUE),
    GREATEST(1, COALESCE((SELECT max_concurrent_ads FROM public.ad_placements WHERE slot_key = 'in_list' LIMIT 1), 3)),
    4
  ),
  (
    'above_footer',
    'Footer Üstü Reklam',
    'Sayfanın en altındaki footer bölümünün hemen üzerinde yer alan tam genişlikte yatay reklam alanı.',
    COALESCE((SELECT weekly_price_tl FROM public.ad_placements WHERE slot_key = 'above_footer' LIMIT 1), 1100),
    7,
    '["above_footer"]'::jsonb,
    '["above_footer"]'::jsonb,
    '1280×200 px',
    '6:1 · 16:3 Geniş Yatay Banner',
    COALESCE((SELECT area_is_active FROM public.ad_placements WHERE slot_key = 'above_footer' LIMIT 1), TRUE),
    COALESCE((SELECT is_for_sale FROM public.ad_placements WHERE slot_key = 'above_footer' LIMIT 1), TRUE),
    GREATEST(1, COALESCE((SELECT max_concurrent_ads FROM public.ad_placements WHERE slot_key = 'above_footer' LIMIT 1), 3)),
    5
  )
ON CONFLICT (product_key) DO UPDATE SET
  name = CASE
    WHEN public.ad_products.name IN ('Geniş Reklam Alanı Paketi (Sol + Sağ + Üst)', 'Orta Alan – Ana Sayfa Slider Reklamı')
      THEN EXCLUDED.name
    ELSE public.ad_products.name
  END,
  description = CASE WHEN COALESCE(btrim(public.ad_products.description), '') = '' THEN EXCLUDED.description ELSE public.ad_products.description END,
  area_keys = EXCLUDED.area_keys,
  slot_keys = EXCLUDED.slot_keys,
  dimensions_text = CASE WHEN COALESCE(btrim(public.ad_products.dimensions_text), '') = '' THEN EXCLUDED.dimensions_text ELSE public.ad_products.dimensions_text END,
  supported_ratios = CASE WHEN COALESCE(btrim(public.ad_products.supported_ratios), '') = '' THEN EXCLUDED.supported_ratios ELSE public.ad_products.supported_ratios END,
  duration_days = 7,
  sort_order = EXCLUDED.sort_order;

-- -----------------------------------------------------------------------------
-- 8. V3'ten kalan ad_order_items'sız mevcut siparişler için güvenli backfill
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  ord RECORD;
  v_slots TEXT[];
  v_slot TEXT;
  v_area_key TEXT;
  v_canon_slot TEXT;
  v_area_name TEXT;
  v_seen_areas TEXT[];
  v_area_keys TEXT[];
  v_canon_slots TEXT[];
  v_area_names TEXT[];
  v_count INT;
  v_unit_price NUMERIC(10,2);
  v_app_status TEXT;
  i INT;
BEGIN
  FOR ord IN
    SELECT o.*
    FROM public.ad_orders o
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ad_order_items it WHERE it.order_id = o.id
    )
  LOOP
    v_slots := ARRAY[]::TEXT[];
    BEGIN
      IF ord.allocated_slots IS NOT NULL AND jsonb_typeof(ord.allocated_slots::jsonb) = 'array' THEN
        SELECT COALESCE(array_agg(val), ARRAY[]::TEXT[])
        INTO v_slots
        FROM jsonb_array_elements_text(ord.allocated_slots::jsonb) AS t(val);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_slots := ARRAY[]::TEXT[];
    END;

    IF array_length(v_slots, 1) IS NULL OR array_length(v_slots, 1) = 0 THEN
      IF ord.product_key = 'wide_package' THEN
        v_slots := ARRAY['desktop_top', 'desktop_left', 'desktop_right'];
      ELSIF ord.product_key = 'popup_ad' THEN
        v_slots := ARRAY['desktop_popup'];
      ELSIF ord.product_key = 'in_list' THEN
        v_slots := ARRAY['in_list'];
      ELSIF ord.product_key = 'above_footer' THEN
        v_slots := ARRAY['above_footer'];
      ELSE
        v_slots := ARRAY['center_area'];
      END IF;
    END IF;

    v_seen_areas := ARRAY[]::TEXT[];
    v_area_keys := ARRAY[]::TEXT[];
    v_canon_slots := ARRAY[]::TEXT[];
    v_area_names := ARRAY[]::TEXT[];

    FOREACH v_slot IN ARRAY v_slots LOOP
      IF v_slot IN ('desktop_top', 'mobile_top') THEN
        v_area_key := 'top_banner'; v_canon_slot := 'desktop_top'; v_area_name := 'Üst Banner Reklamı';
      ELSIF v_slot = 'desktop_left' THEN
        v_area_key := 'left_sidebar'; v_canon_slot := 'desktop_left'; v_area_name := 'Sol Sidebar Reklamı';
      ELSIF v_slot IN ('desktop_right', 'mobile_inline') THEN
        v_area_key := 'right_sidebar'; v_canon_slot := 'desktop_right'; v_area_name := 'Sağ Sidebar Reklamı';
      ELSIF v_slot IN ('desktop_popup', 'mobile_popup') THEN
        v_area_key := 'entry_popup'; v_canon_slot := 'desktop_popup'; v_area_name := 'Giriş Popup Reklamı';
      ELSIF v_slot = 'in_list' THEN
        v_area_key := 'in_list'; v_canon_slot := 'in_list'; v_area_name := 'Liste İçi Reklam';
      ELSIF v_slot = 'above_footer' THEN
        v_area_key := 'above_footer'; v_canon_slot := 'above_footer'; v_area_name := 'Footer Üstü Reklamı';
      ELSE
        v_area_key := 'center_area'; v_canon_slot := 'center_area'; v_area_name := 'Orta Alan Reklamı';
      END IF;

      IF NOT (v_area_key = ANY(v_seen_areas)) THEN
        v_seen_areas := array_append(v_seen_areas, v_area_key);
        v_area_keys := array_append(v_area_keys, v_area_key);
        v_canon_slots := array_append(v_canon_slots, v_canon_slot);
        v_area_names := array_append(v_area_names, v_area_name);
      END IF;
    END LOOP;

    v_count := COALESCE(array_length(v_area_keys, 1), 0);
    IF v_count > 0 THEN
      v_unit_price := ROUND((COALESCE(ord.price_tl, 0) / v_count)::numeric, 2);
      v_app_status := CASE
        WHEN ord.order_status IN ('active', 'expired') THEN 'approved'
        WHEN ord.order_status = 'rejected' THEN 'rejected'
        WHEN ord.order_status = 'paused' THEN 'unpublished'
        ELSE 'pending'
      END;

      FOR i IN 1..v_count LOOP
        INSERT INTO public.ad_order_items (
          order_id, area_key, slot_key, area_name_snapshot, duration_type, duration_days,
          unit_price_tl, ad_title, ad_description, image_url, image_asset_id, target_url,
          approval_status, item_status, starts_at, ends_at, created_at, updated_at
        ) VALUES (
          ord.id,
          v_area_keys[i],
          v_canon_slots[i],
          v_area_names[i],
          'weekly',
          GREATEST(1, COALESCE(ord.duration_days, 7)),
          v_unit_price,
          COALESCE(ord.ad_title, ''),
          COALESCE(ord.ad_description, ''),
          COALESCE(ord.image_url, ''),
          ord.image_asset_id,
          COALESCE(ord.target_url, ''),
          v_app_status,
          COALESCE(ord.order_status, 'pending_payment'),
          ord.starts_at,
          ord.ends_at,
          COALESCE(ord.created_at, now()),
          COALESCE(ord.updated_at, now())
        );
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 9. Reklam Etkileşim Analitiği (public.advertisement_events) – Alan & Kalem Takibi
-- -----------------------------------------------------------------------------
ALTER TABLE public.advertisement_events ALTER COLUMN campaign_id DROP NOT NULL;

ALTER TABLE public.advertisement_events
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'desktop',
  ADD COLUMN IF NOT EXISTS placement_slot TEXT,
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.ad_orders(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS order_item_id BIGINT REFERENCES public.ad_order_items(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS area_key TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.advertisement_events'::regclass
      AND conname = 'advertisement_events_device_type_check'
  ) THEN
    ALTER TABLE public.advertisement_events
      ADD CONSTRAINT advertisement_events_device_type_check
      CHECK (device_type IN ('desktop', 'mobile'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_events_camp_created ON public.advertisement_events(campaign_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ad_events_device ON public.advertisement_events(campaign_id, event_type, device_type);
CREATE INDEX IF NOT EXISTS idx_ad_events_order ON public.advertisement_events(order_id, event_type);
CREATE INDEX IF NOT EXISTS idx_ad_events_order_item ON public.advertisement_events(order_item_id, event_type);
CREATE INDEX IF NOT EXISTS idx_ad_events_area ON public.advertisement_events(area_key, event_type, created_at);

-- -----------------------------------------------------------------------------
-- 10. RLS Politikaları ve Yetkiler (Tüm Reklam Tabloları)
-- -----------------------------------------------------------------------------
ALTER TABLE public.ad_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_placements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_slot_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_bank_settings" ON public.bank_settings;
CREATE POLICY "public_read_bank_settings" ON public.bank_settings
  FOR SELECT
  TO anon, authenticated
  USING (true);

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ad_placements'
      AND cmd IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALL')
      AND NOT ('service_role'::name = ANY (roles))
      AND (roles && ARRAY['public'::name, 'anon'::name, 'authenticated'::name])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.ad_placements', pol.policyname);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "public_read_active_placements" ON public.ad_placements;
CREATE POLICY "public_read_active_placements" ON public.ad_placements
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true AND status = 'active');

DROP POLICY IF EXISTS "public_read_ad_products" ON public.ad_products;
CREATE POLICY "public_read_ad_products" ON public.ad_products
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE
  public.ad_media_assets,
  public.bank_settings,
  public.ad_placements,
  public.ad_products,
  public.ad_orders,
  public.ad_slot_reservations,
  public.ad_order_items
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE
  public.ad_media_assets,
  public.ad_orders,
  public.ad_slot_reservations,
  public.ad_order_items
FROM anon, authenticated;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.bank_settings, public.ad_placements, public.ad_products
  FROM anon, authenticated;

GRANT SELECT ON TABLE
  public.bank_settings,
  public.ad_placements,
  public.ad_products
TO anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
