-- ============================================================================
-- ServerRadar – Reklam ve Ödeme Sistemi V2 Uyumluluk & Yükseltme Migration
-- Mevcut ad_media, ad_settings, 11 kolonlu ad_placements, advertising_packages,
-- advertising_campaigns, payments ve advertisement_events verilerini koruyarak
-- Ads V2 backend/frontend kodunun beklediği şemaya güvenli biçimde yükseltir.
-- Supabase Dashboard -> SQL Editor içinde güvenle tekrar çalıştırılabilir (Idempotent).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Reklam Paketleri (public.advertising_packages)
-- Mevcut satırlar, fiyatlar ve allowed_placements kolonu korunur.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'advertising_packages'
      AND column_name = 'allowed_placements'
  ) THEN
    ALTER TABLE public.advertising_packages
      ALTER COLUMN allowed_placements SET DEFAULT '[]'::jsonb;
  END IF;
END $$;

ALTER TABLE public.advertising_packages
  ALTER COLUMN duration_days SET DEFAULT 7;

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

INSERT INTO public.advertising_packages (
  name, slug, price_tl, duration_days, placement, description, features, is_active, sort_order
)
VALUES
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
    '["7 gün sponsorlu vitrin","Detay sayfası galeri desteği","Haftalık performans özeti"]'::jsonb,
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
    '["7 gün geniş afiş alanı","En yüksek öncelikli yerleşim","Gerçek zamanlı gösterim ve CTR takibi"]'::jsonb,
    true,
    4
  )
ON CONFLICT (slug) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Reklam Görsel Depolama Varlıkları (public.ad_media_assets)
-- Eski public.ad_media tablosuna ve varsa içindeki base64 verilerine dokunulmaz.
-- Yeni görseller server/storage-supabase.ts ile Private 'ad-banners' bucket'ında saklanır.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_media_assets (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  storage_key TEXT NOT NULL UNIQUE,
  storage_provider TEXT NOT NULL DEFAULT 'supabase_storage'
    CHECK (storage_provider IN ('supabase_storage', 'local_fs', 'r2')),
  mime_type TEXT NOT NULL
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INT NOT NULL,
  original_filename TEXT NOT NULL DEFAULT '',
  approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ad_media_assets_user
  ON public.ad_media_assets(user_id);

-- ----------------------------------------------------------------------------
-- 3. Kampanya Tablosu (public.advertising_campaigns) V2 Alanları
-- Mevcut placement_key, archived vb. kolonlar korunur.
-- ----------------------------------------------------------------------------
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
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'advertising_campaigns'
      AND column_name = 'placement_key'
  ) THEN
    EXECUTE $q$
      UPDATE public.advertising_campaigns
      SET placement_slot = CASE placement_key
        WHEN 'left_vertical' THEN 'desktop_left'
        WHEN 'right_vertical' THEN 'desktop_right'
        WHEN 'header_horizontal' THEN 'desktop_top'
        WHEN 'popup' THEN 'desktop_popup'
        WHEN 'mobile_top' THEN 'mobile_top'
        WHEN 'mobile_inline' THEN 'mobile_inline'
        WHEN 'mobile_popup' THEN 'mobile_popup'
        ELSE placement_key
      END
      WHERE placement_slot IS NULL
        AND placement_key IS NOT NULL
        AND btrim(placement_key) <> ''
    $q$;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.advertising_campaigns'::regclass
      AND conname = 'advertising_campaigns_image_approval_check'
  ) THEN
    ALTER TABLE public.advertising_campaigns
      ADD CONSTRAINT advertising_campaigns_image_approval_check
      CHECK (image_approval_status IN ('pending', 'approved', 'rejected'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.advertising_campaigns'::regclass
      AND conname = 'advertising_campaigns_device_target_check'
  ) THEN
    ALTER TABLE public.advertising_campaigns
      ADD CONSTRAINT advertising_campaigns_device_target_check
      CHECK (device_target IN ('all', 'desktop', 'mobile'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Ödeme Tablosu (public.payments) V2 Güncellemesi
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ALTER COLUMN reference_code SET DEFAULT '';

ALTER TABLE public.payments
  ALTER COLUMN reference_code DROP NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND conname = 'payments_status_check'
  ) THEN
    ALTER TABLE public.payments DROP CONSTRAINT payments_status_check;
  END IF;

  ALTER TABLE public.payments
    ADD CONSTRAINT payments_status_check
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled'));
END $$;

-- ----------------------------------------------------------------------------
-- 5. Banka ve IBAN Ayarları (public.bank_settings)
-- Eski public.ad_settings tablosu ve kayıtları hiçbir şekilde değiştirilmez;
-- varsayılan/sahte banka verileri bank_settings tablosuna aktarılmaz.
-- Tüm banka alanları boş olacak şekilde idempotent tekil kayıt oluşturulur.
-- ----------------------------------------------------------------------------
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
VALUES (1, '', '', '', '', '')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 6. Reklam Yerleşimleri (public.ad_placements)
-- Mevcut 11 kolon ve 7 satır korunur; V2 alanları eklenir, eski placement_key
-- değerleri yeni slot_key değerlerine eşlenir ve active_campaign_id korunur.
-- ----------------------------------------------------------------------------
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

ALTER TABLE public.ad_placements
  ADD COLUMN IF NOT EXISTS slot_key TEXT,
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'desktop',
  ADD COLUMN IF NOT EXISTS campaign_id BIGINT REFERENCES public.advertising_campaigns(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS subtitle TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS target_url TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ends_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS popup_cooldown_hours INT NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
DECLARE
  v_has_placement_key BOOLEAN;
  v_has_target_device BOOLEAN;
  v_has_active_campaign_id BOOLEAN;
  v_has_sort_order BOOLEAN;
  v_has_recommended_size BOOLEAN;
  v_has_description BOOLEAN;
  v_dup_slots TEXT;
  v_orphan_campaigns TEXT;
  v_campaign_conflicts TEXT;
  v_untransferred_campaigns TEXT;
  v_has_campaign_fk BOOLEAN;
  v_has_legacy_active_campaign_fk BOOLEAN := false;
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

  IF v_has_active_campaign_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM pg_constraint c
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid
       AND a.attnum = ANY (c.conkey)
      WHERE c.conrelid = 'public.ad_placements'::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.advertising_campaigns'::regclass
        AND a.attname = 'active_campaign_id'
    ) INTO v_has_legacy_active_campaign_fk;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'sort_order'
  ) INTO v_has_sort_order;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'recommended_size'
  ) INTO v_has_recommended_size;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ad_placements' AND column_name = 'description'
  ) INTO v_has_description;

  IF v_has_placement_key THEN
    ALTER TABLE public.ad_placements
      ALTER COLUMN placement_key DROP NOT NULL;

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

  -- slot_key benzersizlik doğrulaması: çakışma veya boş değer varsa hiçbir kayıt
  -- silinmeden/üzerine yazılmadan açıklayıcı hata ile işlemi geri al.
  SELECT string_agg(
    format('slot_key="%s" (adet=%s, ids=[%s])', COALESCE(dup.slot_key, '<NULL>'), dup.cnt, dup.ids),
    '; '
  )
  INTO v_dup_slots
  FROM (
    SELECT
      slot_key,
      COUNT(*) AS cnt,
      string_agg(id::text, ',' ORDER BY id) AS ids
    FROM public.ad_placements
    GROUP BY slot_key
    HAVING COUNT(*) > 1 OR slot_key IS NULL OR btrim(slot_key) = ''
  ) AS dup;

  IF v_dup_slots IS NOT NULL THEN
    RAISE EXCEPTION
      'ad_placements.slot_key benzersizlik kontrolü başarısız! Hiçbir kayıt silinmedi veya üzerine yazılmadı. Çakışan/geçersiz kayıtlar: %',
      v_dup_slots;
  END IF;

  IF v_has_target_device THEN
    EXECUTE $q$
      UPDATE public.ad_placements
      SET device_type = CASE
        WHEN slot_key IN ('mobile_top', 'mobile_inline', 'mobile_popup') OR target_device = 'mobile'
          THEN 'mobile'
        ELSE 'desktop'
      END
    $q$;
  ELSE
    UPDATE public.ad_placements
    SET device_type = CASE
      WHEN slot_key IN ('mobile_top', 'mobile_inline', 'mobile_popup') THEN 'mobile'
      ELSE 'desktop'
    END
    WHERE device_type IS NULL OR device_type NOT IN ('desktop', 'mobile');
  END IF;

  -- Mevcut campaign_id değerlerinin advertising_campaigns ile referans bütünlüğünü doğrula
  SELECT string_agg(
    format('placement_id=%s (slot_key=%s, campaign_id=%s)', p.id, p.slot_key, p.campaign_id),
    '; '
  )
  INTO v_orphan_campaigns
  FROM public.ad_placements p
  LEFT JOIN public.advertising_campaigns c ON c.id = p.campaign_id
  WHERE p.campaign_id IS NOT NULL
    AND c.id IS NULL;

  IF v_orphan_campaigns IS NOT NULL THEN
    RAISE EXCEPTION
      'ad_placements.campaign_id referans bütünlüğü hatası! advertising_campaigns tablosunda karşılığı olmayan kayıtlar: %',
      v_orphan_campaigns;
  END IF;

  IF v_has_legacy_active_campaign_fk THEN
    -- Eski FK hâlâ mevcutsa: kaldırılmadan önce active_campaign_id referans bütünlüğünü kontrol et
    EXECUTE $q$
      SELECT string_agg(
        format('placement_id=%s (slot_key=%s, active_campaign_id=%s)', p.id, p.slot_key, p.active_campaign_id),
        '; '
      )
      FROM public.ad_placements p
      LEFT JOIN public.advertising_campaigns c ON c.id = p.active_campaign_id
      WHERE p.active_campaign_id IS NOT NULL
        AND c.id IS NULL
    $q$ INTO v_orphan_campaigns;

    IF v_orphan_campaigns IS NOT NULL THEN
      RAISE EXCEPTION
        'ad_placements.active_campaign_id referans bütünlüğü hatası! Eski FK kaldırılmadı. Karşılığı olmayan kampanya referansları: %',
        v_orphan_campaigns;
    END IF;

    -- Her iki kolonda farklı değer varsa sessizce ezme
    EXECUTE $q$
      SELECT string_agg(
        format('placement_id=%s (slot_key=%s, active_campaign_id=%s, campaign_id=%s)', id, slot_key, active_campaign_id, campaign_id),
        '; '
      )
      FROM public.ad_placements
      WHERE active_campaign_id IS NOT NULL
        AND campaign_id IS NOT NULL
        AND active_campaign_id <> campaign_id
    $q$ INTO v_campaign_conflicts;

    IF v_campaign_conflicts IS NOT NULL THEN
      RAISE EXCEPTION
        'ad_placements kampanya çakışması! active_campaign_id ile campaign_id farklı değerler taşıyor (eski FK kaldırılmadı): %',
        v_campaign_conflicts;
    END IF;

    -- active_campaign_id -> campaign_id aktarımı
    EXECUTE $q$
      UPDATE public.ad_placements
      SET campaign_id = active_campaign_id
      WHERE campaign_id IS NULL AND active_campaign_id IS NOT NULL
    $q$;

    -- Aktarımın eksiksiz tamamlandığını doğrula
    EXECUTE $q$
      SELECT string_agg(
        format('placement_id=%s (slot_key=%s, active_campaign_id=%s, campaign_id=%s)', id, slot_key, active_campaign_id, campaign_id),
        '; '
      )
      FROM public.ad_placements
      WHERE active_campaign_id IS NOT NULL
        AND campaign_id IS DISTINCT FROM active_campaign_id
    $q$ INTO v_untransferred_campaigns;

    IF v_untransferred_campaigns IS NOT NULL THEN
      RAISE EXCEPTION
        'active_campaign_id -> campaign_id aktarım doğrulaması başarısız! Eski FK kaldırılmadı. Eksik/uyumsuz satırlar: %',
        v_untransferred_campaigns;
    END IF;
  END IF;

  -- Yeni campaign_id FK kısıtının advertising_campaigns(id) üzerinde mevcut olduğunu doğrula
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.ad_placements'::regclass
      AND c.contype = 'f'
      AND c.confrelid = 'public.advertising_campaigns'::regclass
      AND a.attname = 'campaign_id'
  ) INTO v_has_campaign_fk;

  IF NOT v_has_campaign_fk THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_campaign_id_fkey
      FOREIGN KEY (campaign_id)
      REFERENCES public.advertising_campaigns(id)
      ON DELETE SET NULL;
  END IF;

  IF v_has_legacy_active_campaign_fk THEN
    -- Referans bütünlüğü, tam aktarım ve yeni FK doğrulandıktan sonra;
    -- PostgREST ilişkisel sorgusunda (.select('*, advertising_campaigns(...)'))
    -- çift FK belirsizliğini (PGRST201) önlemek için active_campaign_id FK kısıtı
    -- kaldırılır (kolon ve mevcut değerleri korunur).
    FOR fk_rec IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid
       AND a.attnum = ANY (c.conkey)
      WHERE c.conrelid = 'public.ad_placements'::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.advertising_campaigns'::regclass
        AND a.attname = 'active_campaign_id'
    LOOP
      EXECUTE format('ALTER TABLE public.ad_placements DROP CONSTRAINT IF EXISTS %I', fk_rec.conname);
    END LOOP;
  END IF;

  -- Mevcut is_active ve kampanya bağlantısını koru; boş yerleşimlerin sitede
  -- görselsiz kutu olarak açılmasını önlemek için yalnızca kampanya veya görsel/başlık
  -- tanımlı aktif yerleşimleri 'active' yap.
  UPDATE public.ad_placements
  SET status = CASE
    WHEN is_active = true
      AND (
        campaign_id IS NOT NULL
        OR NULLIF(btrim(image_url), '') IS NOT NULL
        OR NULLIF(btrim(title), '') IS NOT NULL
      )
      THEN 'active'
    WHEN status = 'expired' THEN 'expired'
    ELSE 'inactive'
  END;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND conname = 'ad_placements_slot_key_key'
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

  ALTER TABLE public.ad_placements
    ALTER COLUMN slot_key SET NOT NULL;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND conname = 'ad_placements_device_type_check'
  ) THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_device_type_check
      CHECK (device_type IN ('desktop', 'mobile'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.ad_placements'::regclass
      AND conname = 'ad_placements_status_check'
  ) THEN
    ALTER TABLE public.ad_placements
      ADD CONSTRAINT ad_placements_status_check
      CHECK (status IN ('active', 'inactive', 'expired'));
  END IF;

  IF v_has_sort_order THEN
    ALTER TABLE public.ad_placements ALTER COLUMN sort_order SET DEFAULT 0;
  END IF;
  IF v_has_recommended_size THEN
    ALTER TABLE public.ad_placements ALTER COLUMN recommended_size SET DEFAULT '728x90';
  END IF;
  IF v_has_description THEN
    ALTER TABLE public.ad_placements ALTER COLUMN description SET DEFAULT '';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'ad_placements'
      AND column_name = 'placement_key'
  ) THEN
    EXECUTE $q$
      INSERT INTO public.ad_placements (
        placement_key, slot_key, name, device_type, is_active, status, popup_cooldown_hours
      )
      SELECT v.placement_key, v.slot_key, v.name, v.device_type, false, 'inactive', 12
      FROM (
        VALUES
          ('left_vertical', 'desktop_left', 'Masaüstü Sol Dikey Reklam', 'desktop'),
          ('right_vertical', 'desktop_right', 'Masaüstü Sağ Dikey Reklam', 'desktop'),
          ('header_horizontal', 'desktop_top', 'Masaüstü Üst Yatay Banner', 'desktop'),
          ('popup', 'desktop_popup', 'Masaüstü Açılış Popup Reklamı', 'desktop'),
          ('mobile_top', 'mobile_top', 'Mobil Üst Banner', 'mobile'),
          ('mobile_inline', 'mobile_inline', 'Mobil İçerik İçi Reklam', 'mobile'),
          ('mobile_popup', 'mobile_popup', 'Mobil Açılış Popup Reklamı', 'mobile')
      ) AS v(placement_key, slot_key, name, device_type)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.ad_placements p WHERE p.slot_key = v.slot_key
      )
    $q$;
  ELSE
    INSERT INTO public.ad_placements (slot_key, name, device_type, is_active, status, popup_cooldown_hours)
    SELECT v.slot_key, v.name, v.device_type, false, 'inactive', 12
    FROM (
      VALUES
        ('desktop_left', 'Masaüstü Sol Dikey Reklam', 'desktop'),
        ('desktop_right', 'Masaüstü Sağ Dikey Reklam', 'desktop'),
        ('desktop_top', 'Masaüstü Üst Yatay Banner', 'desktop'),
        ('desktop_popup', 'Masaüstü Açılış Popup Reklamı', 'desktop'),
        ('mobile_top', 'Mobil Üst Banner', 'mobile'),
        ('mobile_inline', 'Mobil İçerik İçi Reklam', 'mobile'),
        ('mobile_popup', 'Mobil Açılış Popup Reklamı', 'mobile')
    ) AS v(slot_key, name, device_type)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.ad_placements p WHERE p.slot_key = v.slot_key
    );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. Reklam Etkileşim Analitiği (public.advertisement_events)
-- Mevcut placement_key kolonu ve kayıtları korunur; V2 placement_slot eklenir
-- ve device_type mevcut placement_key/placement_slot verilerinden backfill edilir.
-- ----------------------------------------------------------------------------
ALTER TABLE public.advertisement_events
  ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT 'desktop',
  ADD COLUMN IF NOT EXISTS placement_slot TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'advertisement_events'
      AND column_name = 'placement_key'
  ) THEN
    EXECUTE $q$
      UPDATE public.advertisement_events
      SET placement_slot = CASE placement_key
        WHEN 'left_vertical' THEN 'desktop_left'
        WHEN 'right_vertical' THEN 'desktop_right'
        WHEN 'header_horizontal' THEN 'desktop_top'
        WHEN 'popup' THEN 'desktop_popup'
        ELSE placement_key
      END
      WHERE placement_slot IS NULL
        AND placement_key IS NOT NULL
    $q$;

    EXECUTE $q$
      UPDATE public.advertisement_events
      SET device_type = CASE
        WHEN placement_key IN ('mobile_top', 'mobile_inline', 'mobile_popup')
          OR placement_slot IN ('mobile_top', 'mobile_inline', 'mobile_popup')
          THEN 'mobile'
        WHEN placement_key IS NOT NULL AND btrim(placement_key) <> ''
          THEN 'desktop'
        WHEN placement_slot IN ('desktop_left', 'desktop_right', 'desktop_top', 'desktop_popup')
          THEN 'desktop'
        WHEN device_type IN ('desktop', 'mobile')
          THEN device_type
        ELSE 'desktop'
      END
      WHERE device_type IS DISTINCT FROM (
        CASE
          WHEN placement_key IN ('mobile_top', 'mobile_inline', 'mobile_popup')
            OR placement_slot IN ('mobile_top', 'mobile_inline', 'mobile_popup')
            THEN 'mobile'
          WHEN placement_key IS NOT NULL AND btrim(placement_key) <> ''
            THEN 'desktop'
          WHEN placement_slot IN ('desktop_left', 'desktop_right', 'desktop_top', 'desktop_popup')
            THEN 'desktop'
          WHEN device_type IN ('desktop', 'mobile')
            THEN device_type
          ELSE 'desktop'
        END
      )
    $q$;
  ELSE
    UPDATE public.advertisement_events
    SET device_type = CASE
      WHEN placement_slot IN ('mobile_top', 'mobile_inline', 'mobile_popup') THEN 'mobile'
      WHEN device_type IN ('desktop', 'mobile') THEN device_type
      ELSE 'desktop'
    END
    WHERE device_type IS DISTINCT FROM (
      CASE
        WHEN placement_slot IN ('mobile_top', 'mobile_inline', 'mobile_popup') THEN 'mobile'
        WHEN device_type IN ('desktop', 'mobile') THEN device_type
        ELSE 'desktop'
      END
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.advertisement_events'::regclass
      AND conname = 'advertisement_events_device_type_check'
  ) THEN
    ALTER TABLE public.advertisement_events
      ADD CONSTRAINT advertisement_events_device_type_check
      CHECK (device_type IN ('desktop', 'mobile'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ad_events_camp_created
  ON public.advertisement_events(campaign_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ad_events_device
  ON public.advertisement_events(campaign_id, event_type, device_type);

-- ----------------------------------------------------------------------------
-- 8. RLS, Tablo Yetkileri ve PostgREST Şema Önbelleği Yenileme
-- Not: server/store-supabase.ts tüm admin ve backend işlemlerini
-- SUPABASE_SECRET_KEY (service_role) üzerinden yapar; service_role RLS'yi aşar.
-- Public (anon/authenticated) istemciler yalnızca aktif yerleşimleri SELECT
-- edebilir; ad_placements üzerinde anon/authenticated yazma politikaları ve
-- INSERT/UPDATE/DELETE yetkileri kaldırılır, service_role politikalarına dokunulmaz.
-- ----------------------------------------------------------------------------
ALTER TABLE public.ad_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ad_placements ENABLE ROW LEVEL SECURITY;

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

GRANT ALL PRIVILEGES ON TABLE
  public.ad_media_assets,
  public.bank_settings,
  public.ad_placements
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE public.ad_media_assets FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.bank_settings, public.ad_placements
  FROM anon, authenticated;
GRANT SELECT ON TABLE public.bank_settings, public.ad_placements TO anon, authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
