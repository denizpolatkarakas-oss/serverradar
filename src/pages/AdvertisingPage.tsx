import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  ImagePlus,
  Info,
  Layers,
  MapPin,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { buildWebPageJsonLd, CANONICAL_ORIGIN, DEFAULT_OG_IMAGE } from '../../shared/seo.ts';
import { AD_PRODUCT_ORDER, AD_PRODUCT_UI_CONFIGS, isGifEnabledAdArea } from '../config/adSlots.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import {
  apiRequest,
  apiUploadFile,
  formatDateTimeTr,
  formatTL,
  inspectClientImageFile,
  isGifUrl,
} from '../lib/api.ts';
import type {
  AdAreaKey,
  AdvertisingPackage,
  BankSettings,
  PublicAdProduct,
  SellableAdProductKey,
  UserAdOrder,
} from '../types/index.ts';

const MAX_AD_BYTES = 4 * 1024 * 1024;
const MAX_AD_GIF_BYTES = 6 * 1024 * 1024;
const ACCEPTED_STATIC_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ACCEPTED_GIF_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function mapQueryParamToProductKey(raw: string | null): SellableAdProductKey | null {
  if (!raw) return null;
  const k = raw.trim();
  if (k === 'wide_package' || k === 'top_banner' || k === 'left_sidebar' || k === 'right_sidebar') {
    return 'wide_package';
  }
  if (k === 'popup_ad' || k === 'entry_popup') return 'popup_ad';
  if (k === 'slider_ad' || k === 'center_area') return 'slider_ad';
  if (k === 'in_list') return 'in_list';
  if (k === 'above_footer') return 'above_footer';
  return null;
}

interface CustomAreaCreative {
  assetId: number | null;
  imageUrl: string;
  previewUrl: string;
  filename: string;
  uploading: boolean;
  isGif?: boolean;
  isAnimated?: boolean;
  formatLabel?: string;
  adTitle: string;
  targetUrl: string;
}

export function AdvertisingPage() {
  const { user } = useAuth();
  const { navigate, search, setSeoMeta } = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const orderFormRef = useRef<HTMLDivElement | null>(null);

  const [products, setProducts] = useState<PublicAdProduct[]>([]);
  const [serverPackages, setServerPackages] = useState<AdvertisingPackage[]>([]);
  const [bankSettings, setBankSettings] = useState<BankSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Multi-product selection cart (each product has a fixed 7-day duration)
  const [selectedProductKeys, setSelectedProductKeys] = useState<SellableAdProductKey[]>([]);
  const [showPerAreaCustom, setShowPerAreaCustom] = useState(false);
  const [perAreaCreatives, setPerAreaCreatives] = useState<
    Partial<Record<AdAreaKey, CustomAreaCreative>>
  >({});

  const didPrefillRef = useRef({ senderName: false, contactInfo: false });

  // Order details form
  const [serverName, setServerName] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adDescription, setAdDescription] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [senderName, setSenderName] = useState(user?.full_name || '');
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'eft'>('bank_transfer');

  // Shared image upload state
  const [uploadedAssetId, setUploadedAssetId] = useState<number | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string>('');
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string>('');
  const [uploadedFilename, setUploadedFilename] = useState<string>('');
  const [uploadedIsGif, setUploadedIsGif] = useState(false);
  const [uploadedIsAnimated, setUploadedIsAnimated] = useState(false);
  const [uploadedFormatLabel, setUploadedFormatLabel] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [createdOrder, setCreatedOrder] = useState<UserAdOrder | null>(null);

  const loadProductsAndBank = useCallback(async () => {
    const [productsRes, pkgRes, bankRes] = await Promise.all([
      apiRequest<{ products: PublicAdProduct[] }>('/api/ads/products', { cache: 'no-store' }),
      apiRequest<{ packages: AdvertisingPackage[] }>('/api/packages', { cache: 'no-store' }).catch(
        () => ({ packages: [] as AdvertisingPackage[] })
      ),
      apiRequest<{ settings: BankSettings }>('/api/bank-settings').catch(() => ({
        settings: null,
      })),
    ]);
    const loadedProducts = productsRes.products || [];
    setProducts(loadedProducts);
    setServerPackages(
      (pkgRes.packages || []).filter((p) => p.slug === 'one-cikan' || p.slug === 'premium')
    );
    setBankSettings(bankRes.settings);

    // Automatically prune unavailable products from cart
    setSelectedProductKeys((prev) =>
      prev.filter((pk) => {
        const prod = loadedProducts.find((p) => p.product_key === pk);
        return Boolean(prod && prod.is_available && prod.is_active && prod.is_for_sale);
      })
    );

    return loadedProducts;
  }, []);

  useEffect(() => {
    const title = 'Reklam Ver – Server Bul Reklam Paketleri ve Alanları';
    const description =
      'Server Bul üzerinde 5 reklam ürününü (Yan + Üst Paket, Giriş Popup, Orta Alan, Liste İçi, Footer Üstü) sabit 7 günlük yayın süresiyle satın alın.';
    setSeoMeta(title, description, {
      canonicalUrl: `${CANONICAL_ORIGIN}/reklam`,
      robots: 'index, follow',
      ogType: 'website',
      imageUrl: DEFAULT_OG_IMAGE,
      jsonLd: buildWebPageJsonLd({
        path: '/reklam',
        title,
        description,
        breadcrumbLabel: 'Reklam Ver',
      }),
    });
    loadProductsAndBank()
      .then((loadedProducts) => {
        const params = new URLSearchParams(search);
        const targetProduct =
          mapQueryParamToProductKey(params.get('product')) ||
          mapQueryParamToProductKey(params.get('area'));
        if (targetProduct) {
          const prod = loadedProducts.find((p) => p.product_key === targetProduct);
          if (prod && prod.is_available && prod.is_active && prod.is_for_sale) {
            setSelectedProductKeys((prev) =>
              prev.includes(targetProduct) ? prev : [...prev, targetProduct]
            );
          }
        }
      })
      .finally(() => setLoading(false));
  }, [setSeoMeta, loadProductsAndBank, search]);

  useEffect(() => {
    const handleRefresh = () => {
      void loadProductsAndBank();
    };
    window.addEventListener('serverradar:placements-updated', handleRefresh);
    return () => window.removeEventListener('serverradar:placements-updated', handleRefresh);
  }, [loadProductsAndBank]);

  useEffect(() => {
    if (!user) return;
    if (user.full_name && !didPrefillRef.current.senderName) {
      didPrefillRef.current.senderName = true;
      setSenderName((prev) => prev || user.full_name);
    }
    if (user.discord_tag && !didPrefillRef.current.contactInfo) {
      didPrefillRef.current.contactInfo = true;
      setContactInfo((prev) => prev || user.discord_tag || '');
    }
  }, [user]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  const orderedProducts = useMemo(() => {
    const byKey = new Map(products.map((p) => [p.product_key, p]));
    const list: PublicAdProduct[] = [];
    for (const k of AD_PRODUCT_ORDER) {
      const prod = byKey.get(k);
      if (prod) list.push(prod);
    }
    return list;
  }, [products]);

  const selectedProducts = useMemo(() => {
    return orderedProducts.filter(
      (p) =>
        selectedProductKeys.includes(p.product_key as SellableAdProductKey) &&
        p.is_available &&
        p.is_active &&
        p.is_for_sale
    );
  }, [orderedProducts, selectedProductKeys]);

  const selectedAreaDetails = useMemo(() => {
    const seen = new Set<AdAreaKey>();
    const list: PublicAdProduct['area_details'] = [];
    for (const prod of selectedProducts) {
      for (const area of prod.area_details || []) {
        if (seen.has(area.area_key)) continue;
        seen.add(area.area_key);
        list.push(area);
      }
    }
    return list;
  }, [selectedProducts]);

  const grandTotal = useMemo(
    () => selectedProducts.reduce((sum, prod) => sum + prod.price_tl, 0),
    [selectedProducts]
  );

  const availableCount = useMemo(
    () => orderedProducts.filter((p) => p.is_available && p.is_active && p.is_for_sale).length,
    [orderedProducts]
  );

  const onlyGifCapableAreasSelected = useMemo(
    () =>
      selectedAreaDetails.length > 0 &&
      selectedAreaDetails.every((a) => isGifEnabledAdArea(a.area_key)),
    [selectedAreaDetails]
  );

  const hasAnyGifCapableArea = useMemo(
    () => selectedAreaDetails.some((a) => isGifEnabledAdArea(a.area_key)),
    [selectedAreaDetails]
  );

  const copyText = (key: string, val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedField(key);
    setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleToggleProductSelection = (product: PublicAdProduct) => {
    if (!product.is_available || !product.is_active || !product.is_for_sale) return;
    const pk = product.product_key as SellableAdProductKey;
    setCreatedOrder(null);
    setFeedback(null);

    setSelectedProductKeys((prev) =>
      prev.includes(pk) ? prev.filter((item) => item !== pk) : [...prev, pk]
    );
  };

  const handleRemoveFromCart = (productKey: SellableAdProductKey) => {
    setSelectedProductKeys((prev) => prev.filter((k) => k !== productKey));
  };

  const handleImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!user) {
      navigate(`/giris?redirect=${encodeURIComponent('/reklam')}`);
      return;
    }

    const inspected = await inspectClientImageFile(file);
    const isGifCandidate =
      file.type === 'image/gif' ||
      inspected.isGif ||
      file.name.toLowerCase().endsWith('.gif');

    if (isGifCandidate && !onlyGifCapableAreasSelected) {
      setFeedback({
        type: 'err',
        text: hasAnyGifCapableArea
          ? 'Sepette GIF desteklemeyen bir alan da bulunduğu için ana görsel JPG, PNG veya WebP olmalıdır. Üst Banner, Sol Sidebar ve Sağ Sidebar için aşağıdaki "Alanları Özelleştir" bölümünden GIF yükleyebilirsiniz.'
          : 'GIF / animasyonlu görseller yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarını kapsayan Yan + Üst Reklam Paketi için yüklenebilir.',
      });
      return;
    }

    const allowedMimes = onlyGifCapableAreasSelected ? ACCEPTED_GIF_MIMES : ACCEPTED_STATIC_MIMES;
    const effectiveMime = inspected.mimeType || file.type;
    if (!effectiveMime || !allowedMimes.has(effectiveMime)) {
      setFeedback({
        type: 'err',
        text: onlyGifCapableAreasSelected
          ? 'Yalnızca JPG, JPEG, PNG, WebP veya GIF formatında görseller yüklenebilir.'
          : 'Yalnızca JPG, JPEG, PNG veya WebP formatında görseller yüklenebilir.',
      });
      return;
    }

    const maxBytes = isGifCandidate ? MAX_AD_GIF_BYTES : MAX_AD_BYTES;
    if (file.size > maxBytes) {
      setFeedback({
        type: 'err',
        text: isGifCandidate
          ? 'GIF reklam dosyası en fazla 6 MB boyutunda olabilir.'
          : 'Reklam görseli en fazla 4 MB boyutunda olabilir.',
      });
      return;
    }

    setFeedback(null);
    setUploadingImage(true);
    const localObjUrl = URL.createObjectURL(file);
    setPreviewObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return localObjUrl;
    });

    try {
      const res = await apiUploadFile<{
        asset: {
          id: number;
          storage_key: string;
          url?: string;
          original_filename: string;
          mime_type?: string;
          is_animated?: boolean;
        };
      }>(
        '/api/user/ad-uploads',
        file,
        selectedProductKeys.length > 0
          ? { product_key: selectedProductKeys.join(',') }
          : undefined
      );

      const resolvedAssetUrl =
        res.asset?.url?.trim() ||
        (res.asset?.storage_key ? `/api/ads/media/${res.asset.storage_key}` : '');
      if (!resolvedAssetUrl) {
        throw new Error('Görsel yüklendi ancak geçerli görsel adresi alınamadı.');
      }
      const resIsGif =
        res.asset.mime_type === 'image/gif' ||
        isGifUrl(resolvedAssetUrl) ||
        inspected.isGif;
      const resIsAnimated = resIsGif && (res.asset.is_animated ?? inspected.isAnimated);
      setUploadedAssetId(res.asset.id ?? null);
      setUploadedUrl(resolvedAssetUrl);
      setUploadedFilename(file.name);
      setUploadedIsGif(resIsGif);
      setUploadedIsAnimated(resIsAnimated);
      setUploadedFormatLabel(
        resIsAnimated
          ? 'Animasyonlu GIF'
          : resIsGif
            ? 'Statik GIF (Tek Kare)'
            : `Statik Görsel (${inspected.formatLabel})`
      );
    } catch (err) {
      URL.revokeObjectURL(localObjUrl);
      setPreviewObjectUrl('');
      setUploadedAssetId(null);
      setUploadedUrl('');
      setUploadedIsGif(false);
      setUploadedIsAnimated(false);
      setUploadedFormatLabel('');
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Görsel yüklenemedi.',
      });
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePerAreaImageSelect = async (areaKey: AdAreaKey, file: File | null) => {
    if (!file) return;
    if (!user) {
      navigate(`/giris?redirect=${encodeURIComponent('/reklam')}`);
      return;
    }

    const areaSupportsGif = isGifEnabledAdArea(areaKey);
    const inspected = await inspectClientImageFile(file);
    const isGifCandidate =
      file.type === 'image/gif' ||
      inspected.isGif ||
      file.name.toLowerCase().endsWith('.gif');

    if (isGifCandidate && !areaSupportsGif) {
      setFeedback({
        type: 'err',
        text: 'GIF / animasyonlu görseller yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarında kullanılabilir.',
      });
      return;
    }

    const allowedMimes = areaSupportsGif ? ACCEPTED_GIF_MIMES : ACCEPTED_STATIC_MIMES;
    const effectiveMime = inspected.mimeType || file.type;
    if (!effectiveMime || !allowedMimes.has(effectiveMime)) {
      setFeedback({
        type: 'err',
        text: areaSupportsGif
          ? 'Yalnızca JPG, JPEG, PNG, WebP veya GIF formatında görseller yüklenebilir.'
          : 'Yalnızca JPG, JPEG, PNG veya WebP formatında görseller yüklenebilir.',
      });
      return;
    }

    const maxBytes = isGifCandidate ? MAX_AD_GIF_BYTES : MAX_AD_BYTES;
    if (file.size > maxBytes) {
      setFeedback({
        type: 'err',
        text: isGifCandidate
          ? 'GIF reklam dosyası en fazla 6 MB boyutunda olabilir.'
          : 'Reklam görseli en fazla 4 MB boyutunda olabilir.',
      });
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setPerAreaCreatives((prev) => ({
      ...prev,
      [areaKey]: {
        assetId: prev[areaKey]?.assetId ?? null,
        imageUrl: prev[areaKey]?.imageUrl ?? '',
        previewUrl,
        filename: file.name,
        uploading: true,
        isGif: isGifCandidate,
        isAnimated: inspected.isAnimated,
        formatLabel: inspected.isAnimated ? 'Animasyonlu GIF' : inspected.formatLabel,
        adTitle: prev[areaKey]?.adTitle ?? '',
        targetUrl: prev[areaKey]?.targetUrl ?? '',
      },
    }));

    try {
      const res = await apiUploadFile<{
        asset: {
          id: number;
          storage_key: string;
          url?: string;
          original_filename: string;
          mime_type?: string;
          is_animated?: boolean;
        };
      }>('/api/user/ad-uploads', file, { area_key: areaKey });

      const resolvedAreaUrl =
        res.asset?.url?.trim() ||
        (res.asset?.storage_key ? `/api/ads/media/${res.asset.storage_key}` : '');
      if (!resolvedAreaUrl) {
        throw new Error('Alan görseli yüklendi ancak geçerli görsel adresi alınamadı.');
      }
      const resIsGif =
        res.asset.mime_type === 'image/gif' ||
        isGifUrl(resolvedAreaUrl) ||
        inspected.isGif;
      const resIsAnimated = resIsGif && (res.asset.is_animated ?? inspected.isAnimated);

      setPerAreaCreatives((prev) => ({
        ...prev,
        [areaKey]: {
          assetId: res.asset.id ?? null,
          imageUrl: resolvedAreaUrl,
          previewUrl,
          filename: file.name,
          uploading: false,
          isGif: resIsGif,
          isAnimated: resIsAnimated,
          formatLabel: resIsAnimated
            ? 'Animasyonlu GIF'
            : resIsGif
              ? 'Statik GIF (Tek Kare)'
              : `Statik (${inspected.formatLabel})`,
          adTitle: prev[areaKey]?.adTitle ?? '',
          targetUrl: prev[areaKey]?.targetUrl ?? '',
        },
      }));
    } catch (err) {
      URL.revokeObjectURL(previewUrl);
      setPerAreaCreatives((prev) => {
        const next = { ...prev };
        delete next[areaKey];
        return next;
      });
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Alan görseli yüklenemedi.',
      });
    }
  };

  const handleClearImage = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    setPreviewObjectUrl('');
    setUploadedAssetId(null);
    setUploadedUrl('');
    setUploadedFilename('');
    setUploadedIsGif(false);
    setUploadedIsAnimated(false);
    setUploadedFormatLabel('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const anyAreaUploading = Object.values(perAreaCreatives).some((c) => Boolean(c?.uploading));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate(`/giris?redirect=${encodeURIComponent('/reklam')}`);
      return;
    }
    if (selectedProducts.length === 0) {
      setFeedback({
        type: 'err',
        text: 'Lütfen en az bir müsait reklam ürünü seçin.',
      });
      return;
    }
    if (uploadingImage || anyAreaUploading) {
      setFeedback({
        type: 'err',
        text: 'Görsel yüklemesi devam ediyor, lütfen yükleme tamamlanana kadar bekleyin.',
      });
      return;
    }

    const cleanField = (val: string) => val.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    const cleanServerName = cleanField(serverName);
    const cleanContactInfo = cleanField(contactInfo);
    const cleanAdTitle = cleanField(adTitle);
    const cleanAdDescription = cleanField(adDescription);
    const cleanTargetUrl = cleanField(targetUrl);
    const cleanSenderName = cleanField(senderName) || cleanField(user.full_name || '');

    let hasValidTargetUrl = false;
    try {
      const parsedTarget = new URL(cleanTargetUrl);
      hasValidTargetUrl = parsedTarget.protocol === 'https:' || parsedTarget.protocol === 'http:';
    } catch {
      hasValidTargetUrl = false;
    }

    if (cleanServerName.length < 2) {
      setFeedback({ type: 'err', text: 'Sunucu adı en az 2 karakter olmalıdır.' });
      return;
    }
    if (cleanContactInfo.length < 3) {
      setFeedback({ type: 'err', text: 'İletişim bilgisi en az 3 karakter olmalıdır.' });
      return;
    }
    if (cleanAdTitle.length < 3) {
      setFeedback({ type: 'err', text: 'Reklam başlığı en az 3 karakter olmalıdır.' });
      return;
    }
    if (!hasValidTargetUrl) {
      setFeedback({
        type: 'err',
        text: 'Geçerli bir hedef bağlantı URL adresi girin (https:// ile başlamalıdır).',
      });
      return;
    }
    if (cleanSenderName.length < 2) {
      setFeedback({
        type: 'err',
        text: 'Ödemeyi yapan ad soyad alanı en az 2 karakter olmalıdır.',
      });
      return;
    }

    // Check every selected physical area either uses the main uploaded creative OR has its own custom creative
    const allAreasHaveCreative = selectedAreaDetails.every((area) => {
      const custom = perAreaCreatives[area.area_key];
      const hasCustom = Boolean(custom?.imageUrl || custom?.assetId);
      const hasMain = Boolean(uploadedUrl || uploadedAssetId);
      return hasCustom || hasMain;
    });

    if (!allAreasHaveCreative) {
      setFeedback({
        type: 'err',
        text: onlyGifCapableAreasSelected
          ? 'Lütfen reklam görselinizi yükleyin (JPG, PNG, WebP veya GIF).'
          : 'Lütfen reklam görselinizi yükleyin (JPG, PNG veya WebP).',
      });
      return;
    }

    const mainIsGif = uploadedIsGif || isGifUrl(uploadedUrl);
    if (mainIsGif) {
      const blockedArea = selectedAreaDetails.find((area) => {
        if (isGifEnabledAdArea(area.area_key)) return false;
        const custom = perAreaCreatives[area.area_key];
        const hasCustomNonGif = Boolean(custom?.imageUrl && !custom.isGif && !isGifUrl(custom.imageUrl));
        return !hasCustomNonGif;
      });
      if (blockedArea) {
        setFeedback({
          type: 'err',
          text: `"${blockedArea.name}" alanı GIF desteklemez. Lütfen ana görsel olarak JPG/PNG/WebP yükleyin veya bu alan için özel statik görsel seçin.`,
        });
        return;
      }
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const productsPayload = selectedProducts.map((prod) => {
        const areaCreatives: Partial<
          Record<
            AdAreaKey,
            {
              ad_title?: string;
              image_url?: string;
              image_asset_id?: number;
              target_url?: string;
            }
          >
        > = {};
        for (const area of prod.area_details || []) {
          const custom = perAreaCreatives[area.area_key];
          if (
            custom &&
            (custom.imageUrl || custom.assetId || custom.adTitle?.trim() || custom.targetUrl?.trim())
          ) {
            areaCreatives[area.area_key] = {
              ad_title: custom.adTitle ? cleanField(custom.adTitle) || undefined : undefined,
              image_url: custom.imageUrl || undefined,
              image_asset_id: custom.assetId ?? undefined,
              target_url: custom.targetUrl ? cleanField(custom.targetUrl) || undefined : undefined,
            };
          }
        }
        return {
          product_key: prod.product_key as SellableAdProductKey,
          area_creatives:
            Object.keys(areaCreatives).length > 0 ? areaCreatives : undefined,
        };
      });

      const firstFallbackImg =
        uploadedUrl ||
        selectedAreaDetails
          .map((a) => perAreaCreatives[a.area_key]?.imageUrl)
          .find((url): url is string => Boolean(url && url.trim())) ||
        '';
      const firstFallbackAssetId =
        uploadedAssetId ??
        selectedAreaDetails
          .map((a) => perAreaCreatives[a.area_key]?.assetId)
          .find((id): id is number => typeof id === 'number' && id > 0) ??
        undefined;

      if (!firstFallbackImg && firstFallbackAssetId == null) {
        setFeedback({
          type: 'err',
          text: 'Yüklenen reklam görseli bilgisi alınamadı, lütfen görseli yeniden yükleyin.',
        });
        setSubmitting(false);
        return;
      }

      const res = await apiRequest<{ order: UserAdOrder; message: string }>('/api/user/ad-orders', {
        method: 'POST',
        body: JSON.stringify({
          products: productsPayload,
          server_name: cleanServerName,
          contact_info: cleanContactInfo,
          ad_title: cleanAdTitle,
          ad_description: cleanAdDescription,
          image_url: firstFallbackImg,
          image_asset_id: firstFallbackAssetId,
          target_url: cleanTargetUrl,
          payment_method: paymentMethod,
          sender_name: cleanSenderName,
        }),
      });
      setCreatedOrder(res.order);
      setFeedback({ type: 'ok', text: res.message });
      setSelectedProductKeys([]);
      setPerAreaCreatives({});
      setShowPerAreaCustom(false);
      setServerName('');
      setAdTitle('');
      setAdDescription('');
      setTargetUrl('');
      handleClearImage();
      await loadProductsAndBank();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Reklam siparişi oluşturulamadı.',
      });
      await loadProductsAndBank().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  };

  const bankConfigured = Boolean(bankSettings?.iban && bankSettings?.bank_name);

  return (
    <div className="min-h-screen bg-[#08090D] py-12 sm:py-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Sunucu Listeleme Paketleri (Öne Çıkan & Premium) */}
        <section aria-label="Sunucu Listeleme Paketleri" className="space-y-6">
          <div className="max-w-3xl">
            <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
              <Crown className="w-4 h-4" />
              <span>Sunucu Listeleme Paketleri (Görsel Reklam Ürünlerinden Bağımsızdır)</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
              Sunucunuzu Öne Çıkarın
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-[#A8A298] leading-relaxed">
              Sunucunuzu ana sayfada ve rehberde üst sıralara taşımak için{' '}
              <strong className="text-[#F5F2EB]">Öne Çıkan</strong> veya{' '}
              <strong className="text-[#E8C966]">Premium</strong> listeleme paketlerinden birini
              satın alabilirsiniz. Not: Sunucu paketleri görsel reklam alanlarını kapsamaz;
              aşağıdaki 5 görsel reklam ürünü ayrıca ve sabit 7 günlük yayın süresiyle satın alınır.
            </p>
          </div>

          {!loading && serverPackages.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
              {serverPackages.map((pkg) => {
                const isPremium = pkg.slug === 'premium';
                const targetPath = `/panel?tab=packages&package=${pkg.id}`;
                return (
                  <article
                    key={pkg.id}
                    className={`rounded-2xl p-6 sm:p-7 flex flex-col justify-between border transition-all ${
                      isPremium
                        ? 'border-[#D4AF37]/75 bg-gradient-to-b from-[#19150D] to-[#101218] shadow-[0_12px_40px_rgba(212,175,55,0.14)]'
                        : 'border-amber-500/30 bg-[#101218] hover:border-amber-400/60'
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-bold ${
                            isPremium
                              ? 'bg-[#D4AF37] text-[#08090D]'
                              : 'bg-amber-500/15 border border-amber-400/40 text-amber-300'
                          }`}
                        >
                          {isPremium ? (
                            <Crown className="w-3.5 h-3.5" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{isPremium ? 'En Üst Seviye Vitrin' : 'Öncelikli Paket'}</span>
                        </span>
                        <span className="font-mono-tabular text-xs font-semibold text-[#D1CCC2]">
                          Yayın Süresi: {pkg.duration_days} Gün
                        </span>
                      </div>

                      <div>
                        <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                          {pkg.name}
                        </h2>
                        <div
                          className={`font-mono-tabular text-3xl font-bold mt-2 ${
                            isPremium ? 'text-[#F4E3A1]' : 'text-amber-300'
                          }`}
                        >
                          {formatTL(pkg.price_tl)}
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">
                        {pkg.description}
                      </p>

                      <ul className="space-y-2 pt-3 border-t border-white/[0.06] text-xs sm:text-sm text-[#D1CCC2]">
                        {(pkg.features || []).map((feat, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <Check
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                isPremium ? 'text-[#D4AF37]' : 'text-amber-400'
                              }`}
                            />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-6 mt-6 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => {
                          if (!user) {
                            navigate(`/giris?redirect=${encodeURIComponent(targetPath)}`);
                          } else {
                            navigate(targetPath);
                          }
                        }}
                        className={`w-full py-3 px-4 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                          isPremium
                            ? 'bg-gradient-to-r from-[#D4AF37] to-[#E8C966] text-[#08090D] hover:brightness-105'
                            : 'bg-[#161A24] border border-amber-400/50 text-amber-300 hover:bg-amber-400 hover:text-[#08090D]'
                        }`}
                      >
                        <span>Sunucu Paketini Seç</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* 5 Sellable Visual Ad Products (Fixed 7-Day Duration) */}
        <section aria-label="Görsel Reklam Ürünleri" className="space-y-6 pt-6 border-t border-white/[0.08]">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="max-w-3xl">
              <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
                <Megaphone className="w-4 h-4" />
                <span>5 Reklam Ürünü · Sabit 7 Günlük Yayın · Çoklu Seçim Destekli</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Server Bul Reklam Ürünleri
              </h2>
              <p className="mt-2 text-sm sm:text-base text-[#A8A298] leading-relaxed">
                Üst Banner, Sol Sidebar ve Sağ Sidebar alanları{' '}
                <strong className="text-[#F5F2EB]">Yan + Üst Reklam Paketi</strong> olarak tek
                ürün halinde birlikte yayınlanır. Giriş Popup, Orta Alan, Liste İçi ve Footer Üstü
                alanları ise tek başına satın alınabilir. Tüm reklam ürünleri sabit{' '}
                <strong className="text-[#E8C966]">7 gün</strong> yayında kalır.
              </p>
            </div>

            {selectedProducts.length > 0 && (
              <div className="rounded-xl bg-[#141824] border border-[#D4AF37]/50 px-4 py-3 flex items-center gap-4 shrink-0">
                <div>
                  <div className="text-[11px] text-[#9A958C]">
                    Seçili Ürün: <strong className="text-[#F5F2EB]">{selectedProducts.length}</strong> · 7 Gün
                  </div>
                  <div className="font-mono-tabular text-lg font-bold text-[#E8C966]">
                    {formatTL(grandTotal)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    orderFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-bold hover:bg-[#E8C966] transition-colors cursor-pointer"
                >
                  <span>Siparişe Geç</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-24 rounded-xl bg-[#101218] animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {orderedProducts.map((product) => {
                const pk = product.product_key as SellableAdProductKey;
                const uiCfg = AD_PRODUCT_UI_CONFIGS[pk];
                const isSelected = selectedProductKeys.includes(pk);
                const canSelect = product.is_available && product.is_active && product.is_for_sale;
                const isWideBundle = pk === 'wide_package';

                const statusInfo =
                  !product.is_active || !product.is_for_sale || product.availability_status === 'Pasif'
                    ? { text: 'Pasif', textCls: 'text-zinc-400' }
                    : product.availability_status === 'Dolu' || !product.is_available
                      ? { text: 'Dolu', textCls: 'text-rose-300' }
                      : { text: 'Müsait', textCls: 'text-emerald-300' };

                const placementTitle = isWideBundle
                  ? '3 Alan Birlikte Yayınlanır'
                  : uiCfg?.locationSummary || product.area_details?.[0]?.name || 'Reklam Alanı';

                return (
                  <article
                    key={product.product_key}
                    onClick={() => {
                      if (canSelect) handleToggleProductSelection(product);
                    }}
                    className={`rounded-xl border transition-all duration-150 p-4 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-6 ${
                      !canSelect
                        ? 'border-white/[0.06] bg-[#101218] opacity-70'
                        : isSelected
                          ? 'border-[#D4AF37] bg-[#141824] shadow-[0_8px_24px_rgba(212,175,55,0.12)] cursor-pointer'
                          : isWideBundle
                            ? 'border-[#D4AF37]/30 bg-[#101218] hover:border-[#D4AF37]/65 cursor-pointer'
                            : 'border-white/[0.08] bg-[#101218] hover:border-[#D4AF37]/50 cursor-pointer'
                    }`}
                  >
                    {/* Left: Product Name & Short Description */}
                    <div className="lg:w-[38%] min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                        <span className={`font-semibold ${statusInfo.textCls}`}>
                          {statusInfo.text}
                        </span>
                        <span className="text-[#6B665E]" aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-[#D1CCC2]">Sabit 7 Gün</span>
                        <span className="text-[#6B665E]" aria-hidden="true">·</span>
                        <span className="font-mono-tabular text-[#9A958C]">
                          {product.active_ads_count + product.reserved_ads_count}/{product.max_concurrent_ads} doluluk
                        </span>
                      </div>

                      <h3 className="font-display text-base sm:text-lg font-bold text-[#F5F2EB] leading-snug">
                        {product.name}
                      </h3>
                      <p className="text-xs sm:text-[13px] text-[#A8A298] leading-relaxed">
                        {product.description}
                      </p>
                    </div>

                    {/* Center: Placement Area(s) & Dimensions */}
                    <div className="lg:flex-1 min-w-0 lg:border-x lg:border-white/[0.06] lg:px-5 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#E8C966]">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        <span>{placementTitle}</span>
                      </div>

                      {isWideBundle && product.area_details?.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3 gap-x-3 gap-y-1 text-xs">
                          {product.area_details.map((ad) => (
                            <div key={ad.area_key} className="min-w-0">
                              <div className="font-medium text-[#F5F2EB] truncate">{ad.name}</div>
                              <div className="font-mono-tabular text-[11px] text-[#9A958C]">
                                {ad.dimensions_text}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="space-y-0.5 text-xs">
                          <div className="text-[#D1CCC2]">
                            {product.area_details?.[0]?.description || uiCfg?.locationSummary}
                          </div>
                          <div className="font-mono-tabular text-[11px] text-[#9A958C]">
                            Ölçü: {product.dimensions_text} · Oran: {product.supported_ratios}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Right: Price & Checkbox Selection Button */}
                    <div className="lg:w-[228px] shrink-0 flex items-center justify-between lg:justify-end gap-4 pt-3 lg:pt-0 border-t lg:border-t-0 border-white/[0.06]">
                      <div className="text-left lg:text-right">
                        <div className="font-mono-tabular text-lg sm:text-xl font-bold text-[#E8C966] leading-tight">
                          {formatTL(product.price_tl)}
                        </div>
                        <div className="text-[11px] text-[#9A958C]">7 günlük yayın</div>
                      </div>

                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        disabled={!canSelect}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleProductSelection(product);
                        }}
                        className={`min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37] ${
                          !canSelect
                            ? 'bg-[#161A24] border border-white/[0.06] text-[#6B665E] cursor-not-allowed'
                            : isSelected
                              ? 'bg-[#D4AF37] text-[#08090D] hover:bg-[#E8C966] cursor-pointer'
                              : 'bg-[#161A24] border border-[#D4AF37]/50 text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D] cursor-pointer'
                        }`}
                      >
                        {!product.is_active || !product.is_for_sale ? (
                          <span>Pasif</span>
                        ) : !product.is_available ? (
                          <span>Dolu</span>
                        ) : (
                          <>
                            <span
                              aria-hidden="true"
                              className={`w-4 h-4 rounded border flex items-center justify-center ${
                                isSelected
                                  ? 'border-[#08090D]/50 bg-[#08090D]/15 text-[#08090D]'
                                  : 'border-current/60 bg-transparent'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                            </span>
                            <span>{isSelected ? 'Seçildi' : 'Seç'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Order Form, Multi-Product Summary & Bank Information */}
        <div ref={orderFormRef} className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                Reklam Siparişi ve Ödeme Bildirimi
              </h2>
              <p className="text-sm text-[#9A958C] mt-1">
                Seçtiğiniz reklam ürünleri için bilgilerinizi doldurun, görselinizi yükleyin ve
                havale/EFT gönderici bilgisini iletin. Tüm siparişler onaylandıktan sonra sabit{' '}
                <strong className="text-[#E8C966]">7 gün</strong> yayında kalır.
              </p>
            </div>

            {!user && (
              <div className="rounded-lg border border-[#D4AF37]/30 bg-[#141824] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-[#E8E6E1]">
                  Reklam siparişi oluşturmak ve görsel yüklemek için hesabınıza giriş yapmalısınız.
                </p>
                <button
                  type="button"
                  onClick={() => navigate(`/giris?redirect=${encodeURIComponent('/reklam')}`)}
                  className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Giriş Yap / Kayıt Ol
                </button>
              </div>
            )}

            {createdOrder && (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-display text-base font-bold text-[#F5F2EB]">
                      Siparişiniz Alındı · Kod: {createdOrder.order_code}
                    </div>
                    <p className="text-xs text-emerald-200/90 leading-relaxed">
                      <strong>{createdOrder.product_name_snapshot}</strong> ({formatTL(createdOrder.price_tl)}) için
                      7 günlük yayın talebiniz oluşturuldu. Seçilen alanlar{' '}
                      {createdOrder.reservation_expires_at
                        ? `${formatDateTimeTr(createdOrder.reservation_expires_at)} tarihine kadar (24 saat)`
                        : '24 saat'}{' '}
                      sizin için rezerve edildi. Ödemeniz yönetici tarafından onaylandığında
                      reklamınız 7 gün süreyle yayına alınacaktır.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => navigate('/panel?tab=campaigns')}
                    className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
                  >
                    Siparişlerimi Görüntüle
                  </button>
                </div>
              </div>
            )}

            {feedback && feedback.type === 'err' && (
              <div className="rounded-lg px-4 py-3 text-sm border bg-rose-950/30 border-rose-500/30 text-rose-300 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{feedback.text}</span>
              </div>
            )}

            {availableCount === 0 && !loading ? (
              <div className="rounded-lg border border-white/[0.08] bg-[#08090D] p-6 text-sm text-[#9A958C]">
                Şu anda satışa açık ve müsait reklam ürünü bulunmuyor. Alanların kapasitesi
                boşaldığında veya yönetici satışa açtığında buradan seçim yapabilirsiniz.
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Selected Products Cart */}
                <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#E8C966] inline-flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      <span>Seçilen Reklam Ürünleri ({selectedProducts.length})</span>
                    </span>
                    {selectedProducts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedProductKeys([])}
                        className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                      >
                        Seçimi Temizle
                      </button>
                    )}
                  </div>

                  {selectedProducts.length === 0 ? (
                    <p className="text-xs text-[#9A958C]">
                      Yukarıdaki 5 reklam ürününden bir veya birden fazlasını seçin.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {selectedProducts.map((prod) => (
                        <div
                          key={prod.product_key}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#101218] border border-white/[0.06] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-[#F5F2EB]">{prod.name}</span>
                            <span className="text-[#9A958C] ml-2">
                              (Sabit 7 Gün · {prod.area_keys.length > 1 ? `${prod.area_keys.length} Alan Birlikte` : prod.dimensions_text})
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="px-2 py-0.5 rounded bg-[#D4AF37]/10 border border-[#D4AF37]/30 font-mono-tabular text-[11px] text-[#E8C966]">
                              7 Gün
                            </span>
                            <span className="font-mono-tabular font-bold text-[#E8C966]">
                              {formatTL(prod.price_tl)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveFromCart(prod.product_key as SellableAdProductKey)}
                              aria-label={`${prod.name} ürününü çıkar`}
                              className="p-1 text-rose-400 hover:bg-rose-500/10 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Sunucu Adı *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={serverName}
                      onChange={(e) => setServerName(e.target.value)}
                      placeholder="Örn: Ateş Diyarı2"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      İletişim Bilgisi (Discord / Telefon / E-posta) *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={contactInfo}
                      onChange={(e) => setContactInfo(e.target.value)}
                      placeholder="Örn: Discord: kullanici#0000"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Reklam Başlığı *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={adTitle}
                      onChange={(e) => setAdTitle(e.target.value)}
                      placeholder="Örn: Büyük Açılış Cuma 21:00"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Hedef Bağlantı URL (https://) *
                    </label>
                    <input
                      type="url"
                      required
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://sunucunuz.com"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Reklam Açıklaması (Opsiyonel)
                  </label>
                  <input
                    type="text"
                    value={adDescription}
                    onChange={(e) => setAdDescription(e.target.value)}
                    placeholder="Örn: 1-105 Orta Emek • 100.000 TL Ödül Havuzu"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {/* Primary Creative Image Upload */}
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1">
                    Ana Reklam Görseli Yükle *
                  </label>
                  <p className="text-[11px] text-[#9A958C] mb-2">
                    {onlyGifCapableAreasSelected
                      ? 'Üst Banner, Sol Sidebar ve Sağ Sidebar alanlarında varsayılan görsel olarak kullanılır. JPG, JPEG, PNG, WebP (maks. 4 MB) veya Animasyonlu GIF (maks. 6 MB).'
                      : hasAnyGifCapableArea
                        ? 'Seçili alanlarda varsayılan görsel olarak kullanılır (JPG, JPEG, PNG veya WebP · maks. 4 MB). Üst Banner, Sol/Sağ Sidebar alanları için aşağıdaki "Alanları Özelleştir" bölümünden ayrı GIF yükleyebilirsiniz.'
                        : 'Seçili alanlarda varsayılan görsel olarak kullanılır. JPG, JPEG, PNG veya WebP (Maksimum 4 MB).'}
                  </p>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={
                      onlyGifCapableAreasSelected
                        ? '.jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif'
                        : '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
                    }
                    onChange={handleImageSelect}
                    className="hidden"
                  />

                  {!previewObjectUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) {
                          navigate(`/giris?redirect=${encodeURIComponent('/reklam')}`);
                          return;
                        }
                        fileInputRef.current?.click();
                      }}
                      disabled={uploadingImage}
                      className="w-full rounded-xl border-2 border-dashed border-white/[0.14] hover:border-[#D4AF37]/60 bg-[#08090D] px-6 py-8 flex flex-col items-center justify-center gap-2.5 text-center transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="w-11 h-11 rounded-xl bg-[#D4AF37]/10 border border-[#D4AF37]/30 flex items-center justify-center text-[#E8C966]">
                        <ImagePlus className="w-5 h-5" />
                      </div>
                      <div className="text-sm font-medium text-[#F5F2EB]">
                        {uploadingImage
                          ? 'Görsel yükleniyor...'
                          : 'Bilgisayarınızdan reklam görseli seçin'}
                      </div>
                      <div className="text-xs text-[#9A958C]">
                        {onlyGifCapableAreasSelected
                          ? 'Desteklenen formatlar: JPG, JPEG, PNG, WebP (4 MB) · GIF / Animasyonlu GIF (6 MB)'
                          : 'Desteklenen formatlar: JPG, JPEG, PNG, WebP (Maksimum 4 MB)'}
                      </div>
                    </button>
                  ) : (
                    <div className="rounded-xl border border-[#D4AF37]/35 bg-[#08090D] p-4 space-y-3">
                      <div className="relative h-48 sm:h-56 w-full rounded-lg overflow-hidden border border-white/[0.08] bg-[#101218]">
                        <img
                          src={previewObjectUrl}
                          alt="Yüklenen reklam görseli önizlemesi"
                          className="w-full h-full object-contain"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="text-[#9A958C] truncate max-w-xs">
                            Dosya: <strong className="text-[#E8E6E1]">{uploadedFilename}</strong>
                          </span>
                          {uploadedFormatLabel && (
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                uploadedIsAnimated
                                  ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#E8C966]'
                                  : 'bg-[#161A24] border-white/[0.1] text-[#D1CCC2]'
                              }`}
                            >
                              {uploadedFormatLabel}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploadingImage}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-[#E8E6E1] hover:border-[#D4AF37] cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Görseli Değiştir</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Optional Per-Area Custom Banner Upload when >1 physical area selected */}
                {selectedAreaDetails.length > 1 && (
                  <div className="rounded-xl bg-[#08090D] border border-white/[0.08] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-[#F5F2EB]">
                          Alanlara Özel Görsel / Başlık (Opsiyonel)
                        </div>
                        <div className="text-[11px] text-[#9A958C]">
                          Üst Banner ve Sidebar gibi farklı boyutlu alanlar için ayrı görsel (JPG, PNG, WebP veya animasyonlu GIF)
                          yükleyebilirsiniz; boş bırakılanlar ana görseli kullanır.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPerAreaCustom((v) => !v)}
                        className="px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.1] text-[11px] font-medium text-[#E8C966] cursor-pointer shrink-0"
                      >
                        {showPerAreaCustom ? 'Gizle' : 'Alanları Özelleştir'}
                      </button>
                    </div>

                    {showPerAreaCustom && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
                        {selectedAreaDetails.map((area) => {
                          const custom = perAreaCreatives[area.area_key];
                          const areaGifAllowed = isGifEnabledAdArea(area.area_key);
                          return (
                            <div
                              key={area.area_key}
                              className="rounded-lg bg-[#101218] border border-white/[0.06] p-3 space-y-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#F5F2EB]">{area.name}</span>
                                <span className="font-mono-tabular text-[10px] text-[#9A958C]">
                                  {area.dimensions_text}
                                </span>
                              </div>
                              <div className="text-[10px] text-[#7D786F]">
                                {areaGifAllowed
                                  ? 'Format: JPG, PNG, WebP (4 MB) · GIF / Animasyonlu GIF (6 MB)'
                                  : 'Format: JPG, PNG, WebP (maks. 4 MB)'}
                              </div>
                              {custom?.previewUrl && (
                                <div className="space-y-1">
                                  <div className="w-full h-24 rounded border border-white/[0.08] bg-[#08090D] overflow-hidden p-1">
                                    <img
                                      src={custom.previewUrl}
                                      alt={area.name}
                                      className="w-full h-full object-contain"
                                    />
                                  </div>
                                  {custom.formatLabel && (
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                        custom.isAnimated
                                          ? 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#E8C966]'
                                          : 'bg-[#161A24] border-white/[0.1] text-[#D1CCC2]'
                                      }`}
                                    >
                                      {custom.formatLabel}
                                    </span>
                                  )}
                                </div>
                              )}
                              <input
                                type="text"
                                placeholder="Özel başlık (opsiyonel)"
                                value={custom?.adTitle || ''}
                                onChange={(e) =>
                                  setPerAreaCreatives((prev) => ({
                                    ...prev,
                                    [area.area_key]: {
                                      assetId: prev[area.area_key]?.assetId ?? null,
                                      imageUrl: prev[area.area_key]?.imageUrl ?? '',
                                      previewUrl: prev[area.area_key]?.previewUrl ?? '',
                                      filename: prev[area.area_key]?.filename ?? '',
                                      uploading: prev[area.area_key]?.uploading ?? false,
                                      isGif: prev[area.area_key]?.isGif,
                                      isAnimated: prev[area.area_key]?.isAnimated,
                                      formatLabel: prev[area.area_key]?.formatLabel,
                                      adTitle: e.target.value,
                                      targetUrl: prev[area.area_key]?.targetUrl ?? '',
                                    },
                                  }))
                                }
                                className="w-full rounded bg-[#08090D] border border-white/[0.1] px-2.5 py-1.5 text-[11px] text-[#F5F2EB]"
                              />
                              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#161A24] border border-white/[0.1] text-[11px] text-[#E8C966] cursor-pointer">
                                <ImagePlus className="w-3.5 h-3.5" />
                                <span>
                                  {custom?.uploading
                                    ? 'Yükleniyor...'
                                    : custom?.filename
                                      ? `Yüklendi: ${custom.filename}`
                                      : 'Bu Alana Özel Görsel Yükle'}
                                </span>
                                <input
                                  type="file"
                                  accept={
                                    areaGifAllowed
                                      ? '.jpg,.jpeg,.png,.webp,.gif,image/jpeg,image/png,image/webp,image/gif'
                                      : '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
                                  }
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0] ?? null;
                                    e.target.value = '';
                                    void handlePerAreaImageSelect(area.area_key, f);
                                  }}
                                />
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Payment Transfer Info */}
                <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Ödeme Yöntemi
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) =>
                        setPaymentMethod(e.target.value === 'eft' ? 'eft' : 'bank_transfer')
                      }
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    >
                      <option value="bank_transfer">Banka Havalesi</option>
                      <option value="eft">FAST / EFT</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Ödemeyi Yapan Ad Soyad *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="Banka hesabındaki gönderici adı"
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || uploadingImage || anyAreaUploading || selectedProducts.length === 0}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Sipariş Oluşturuluyor...'
                      : `Siparişi Oluştur (${formatTL(grandTotal)})`}
                  </span>
                </button>
              </form>
            )}
          </div>

          {/* Order Summary & Bank / IBAN Sidebar */}
          <aside className="space-y-6">
            {/* Itemized Order Summary */}
            <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/40 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">Sipariş Özeti</h3>
                <span className="font-mono-tabular text-xs text-[#E8C966]">
                  {selectedProducts.length} Ürün · 7 Gün
                </span>
              </div>

              {selectedProducts.length === 0 ? (
                <div className="rounded-lg bg-[#08090D] border border-white/[0.06] p-4 text-xs text-[#9A958C]">
                  Henüz reklam ürünü seçilmedi. Yukarıdan istediğiniz reklam ürünlerini
                  seçebilirsiniz.
                </div>
              ) : (
                <div className="space-y-2.5 text-xs">
                  {selectedProducts.map((prod) => (
                    <div
                      key={prod.product_key}
                      className="flex items-start justify-between gap-2 pb-2 border-b border-white/[0.06]"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#F5F2EB]">{prod.name}</div>
                        <div className="text-[11px] text-[#9A958C]">
                          Sabit Süre: 7 Gün
                          {prod.area_keys.length > 1
                            ? ' (Üst Banner + Sol + Sağ Sidebar)'
                            : ''}
                        </div>
                      </div>
                      <span className="font-mono-tabular font-semibold text-[#D1CCC2] shrink-0">
                        {formatTL(prod.price_tl)}
                      </span>
                    </div>
                  ))}

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-sm font-semibold text-[#F5F2EB]">Genel Toplam</span>
                    <span className="font-mono-tabular text-xl font-bold text-[#E8C966]">
                      {formatTL(grandTotal)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Bank / IBAN Info */}
            <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/30 p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
                <Building2 className="w-4 h-4" />
                <span>Banka ve IBAN Bilgileri</span>
              </div>

              {!bankConfigured ? (
                <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-4 text-xs text-[#9A958C]">
                  Banka ve IBAN bilgileri yönetici tarafından henüz tanımlanmadı. Sipariş
                  oluşturduktan sonra canlı destek üzerinden ödeme bilgisini alabilirsiniz.
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="text-[#9A958C] mb-0.5">Banka Adı</div>
                    <div className="font-semibold text-[#F5F2EB]">{bankSettings?.bank_name}</div>
                  </div>

                  <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="text-[#9A958C] mb-0.5">Hesap Sahibi</div>
                    <div className="font-semibold text-[#F5F2EB]">
                      {bankSettings?.account_holder}
                    </div>
                  </div>

                  <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[#9A958C]">IBAN</span>
                      <button
                        type="button"
                        onClick={() => copyText('iban', bankSettings?.iban || '')}
                        className="inline-flex items-center gap-1 text-[11px] text-[#E8C966] hover:underline cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedField === 'iban' ? 'Kopyalandı' : 'Kopyala'}</span>
                      </button>
                    </div>
                    <div className="font-mono-tabular font-semibold text-[#F5F2EB] break-all">
                      {bankSettings?.iban}
                    </div>
                  </div>

                  {bankSettings?.payment_description && (
                    <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[#9A958C]">Ödeme Açıklaması</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText('desc', bankSettings?.payment_description || '')
                          }
                          className="inline-flex items-center gap-1 text-[11px] text-[#E8C966] hover:underline cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedField === 'desc' ? 'Kopyalandı' : 'Kopyala'}</span>
                        </button>
                      </div>
                      <div className="font-semibold text-[#E8C966]">
                        {bankSettings.payment_description}
                      </div>
                    </div>
                  )}

                  {bankSettings?.instructions && (
                    <div className="rounded-lg bg-[#141824] border border-white/[0.06] p-3 text-[#D1CCC2] leading-relaxed">
                      <div className="text-[#9A958C] mb-1 font-medium">Ödeme Talimatları</div>
                      {bankSettings.instructions}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
                <Info className="w-4 h-4" />
                <span>Satın Alma ve Onay Süreci</span>
              </div>
              <ol className="space-y-2 text-xs text-[#D1CCC2] list-decimal list-inside leading-relaxed">
                <li>İstediğiniz reklam ürünlerini seçin (tüm ürünler sabit 7 gün yayında kalır).</li>
                <li>Sipariş gönderildiğinde seçilen alanlar 24 saat sizin için rezerve edilir.</li>
                <li>Yukarıdaki IBAN hesabına genel toplam tutarını havale/EFT ile gönderin.</li>
                <li>
                  Yönetici ödemeyi doğrulayıp reklamı onayladığında yayınınız başlar ve 7 gün sonra
                  otomatik olarak sona erer.
                </li>
              </ol>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
