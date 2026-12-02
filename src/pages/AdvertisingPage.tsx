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
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, apiUploadFile, formatDateTimeTr, formatTL } from '../lib/api.ts';
import type {
  AdProductKey,
  AdvertisingPackage,
  BankSettings,
  PublicAdProduct,
  UserAdOrder,
} from '../types/index.ts';

const MAX_AD_BYTES = 4 * 1024 * 1024;
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function ProductPlacementPreview({ productKey }: { productKey: AdProductKey }) {
  if (productKey === 'wide_package') {
    return (
      <div
        aria-hidden="true"
        className="w-full h-32 rounded-lg bg-[#08090D] border border-white/[0.08] p-2.5 flex flex-col gap-1.5"
      >
        <div className="h-4 w-full rounded bg-[#D4AF37]/25 border border-[#D4AF37]/70 flex items-center justify-center text-[9px] font-semibold text-[#F4E3A1]">
          ÜST REKLAM ALANI
        </div>
        <div className="flex-1 grid grid-cols-5 gap-1.5 min-h-0">
          <div className="col-span-1 rounded bg-[#D4AF37]/25 border border-[#D4AF37]/70 flex items-center justify-center text-[8px] font-semibold text-[#F4E3A1] text-center leading-tight px-0.5">
            SOL
          </div>
          <div className="col-span-3 rounded bg-white/[0.03] border border-white/[0.06] flex flex-col justify-center gap-1 p-2">
            <div className="h-2 w-2/3 rounded bg-white/10" />
            <div className="h-1.5 w-full rounded bg-white/[0.06]" />
            <div className="h-1.5 w-4/5 rounded bg-white/[0.06]" />
          </div>
          <div className="col-span-1 rounded bg-[#D4AF37]/25 border border-[#D4AF37]/70 flex items-center justify-center text-[8px] font-semibold text-[#F4E3A1] text-center leading-tight px-0.5">
            SAĞ
          </div>
        </div>
      </div>
    );
  }

  if (productKey === 'popup_ad') {
    return (
      <div
        aria-hidden="true"
        className="relative w-full h-32 rounded-lg bg-[#08090D] border border-white/[0.08] p-2.5 overflow-hidden flex flex-col gap-1.5"
      >
        <div className="h-3 w-full rounded bg-white/[0.04]" />
        <div className="flex-1 grid grid-cols-3 gap-1.5 opacity-40">
          <div className="rounded bg-white/[0.04]" />
          <div className="rounded bg-white/[0.04]" />
          <div className="rounded bg-white/[0.04]" />
        </div>
        <div className="absolute inset-0 bg-black/55 flex items-center justify-center p-3">
          <div className="w-3/4 h-20 rounded-lg bg-[#141824] border border-[#D4AF37]/80 shadow-lg flex flex-col items-center justify-center gap-1 px-2">
            <span className="text-[10px] font-semibold text-[#F4E3A1]">
              GİRİŞ POP-UP REKLAMI
            </span>
            <span className="text-[9px] text-[#9A958C]">Site açılışında tek pencere vitrini</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="w-full h-32 rounded-lg bg-[#08090D] border border-white/[0.08] p-2.5 flex flex-col gap-1.5"
    >
      <div className="h-2.5 w-full rounded bg-white/[0.04]" />
      <div className="flex-1 grid grid-cols-5 gap-1.5 min-h-0">
        <div className="col-span-1 rounded bg-white/[0.03]" />
        <div className="col-span-3 rounded bg-[#D4AF37]/25 border border-[#D4AF37]/70 flex flex-col items-center justify-center gap-1 px-2 text-center">
          <span className="text-[10px] font-semibold text-[#F4E3A1]">
            ORTA ALAN SLİDER
          </span>
          <span className="text-[9px] text-[#D1CCC2]/80">Otomatik kayan ana vitrin</span>
        </div>
        <div className="col-span-1 rounded bg-white/[0.03]" />
      </div>
    </div>
  );
}

function getRecommendedRatioNote(productKey: AdProductKey | null): string {
  if (productKey === 'wide_package') {
    return 'Geniş paket afişi sol, sağ ve üst alanlara uyarlanır. Yatay ve dikey uyumlu yüksek çözünürlüklü görsel önerilir (maks. 4 MB).';
  }
  if (productKey === 'popup_ad') {
    return 'Önerilen oran: 16:9 geniş afiş (1280×720 px veya 960×540 px · JPG, PNG, WebP · maks. 4 MB).';
  }
  return 'Önerilen oran: 16:9 veya geniş afiş (1280×540 px / 1280×720 px · JPG, PNG, WebP · maks. 4 MB).';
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
  const [selectedKey, setSelectedKey] = useState<AdProductKey | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [serverName, setServerName] = useState('');
  const [contactName, setContactName] = useState(user?.full_name || '');
  const [contactInfo, setContactInfo] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adDescription, setAdDescription] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [senderName, setSenderName] = useState(user?.full_name || '');
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'eft'>('bank_transfer');

  // Uploaded image state
  const [uploadedAssetId, setUploadedAssetId] = useState<number | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string>('');
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string>('');
  const [uploadedFilename, setUploadedFilename] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [createdOrder, setCreatedOrder] = useState<UserAdOrder | null>(null);

  const loadProductsAndBank = useCallback(async () => {
    const [prodRes, pkgRes, bankRes] = await Promise.all([
      apiRequest<{ products: PublicAdProduct[] }>('/api/ads/products', { cache: 'no-store' }),
      apiRequest<{ packages: AdvertisingPackage[] }>('/api/packages', { cache: 'no-store' }).catch(
        () => ({ packages: [] as AdvertisingPackage[] })
      ),
      apiRequest<{ settings: BankSettings }>('/api/bank-settings').catch(() => ({
        settings: null,
      })),
    ]);
    setProducts(prodRes.products);
    setServerPackages(
      (pkgRes.packages || []).filter((p) => p.slug === 'one-cikan' || p.slug === 'premium')
    );
    setBankSettings(bankRes.settings);
    return prodRes.products;
  }, []);

  useEffect(() => {
    setSeoMeta(
      'Reklam Ver – ServerRadar Reklam Alanları',
      'ServerRadar ana sayfasında sabit 7 günlük Geniş Reklam Paketi, Giriş Pop-up Reklamı ve Orta Alan Slider reklam ürünlerini inceleyin ve satın alın.'
    );
    loadProductsAndBank()
      .then((loadedProducts) => {
        const paramKey = new URLSearchParams(search).get('product') as AdProductKey | null;
        if (
          paramKey &&
          loadedProducts.some((p) => p.product_key === paramKey && p.is_available)
        ) {
          setSelectedKey(paramKey);
        } else {
          const firstAvailable = loadedProducts.find((p) => p.is_available);
          setSelectedKey(firstAvailable?.product_key ?? loadedProducts[0]?.product_key ?? null);
        }
      })
      .finally(() => setLoading(false));
  }, [setSeoMeta, loadProductsAndBank, search]);

  useEffect(() => {
    if (user?.full_name) {
      if (!contactName) setContactName(user.full_name);
      if (!senderName) setSenderName(user.full_name);
    }
    if (user?.discord_tag && !contactInfo) {
      setContactInfo(user.discord_tag);
    }
  }, [user, contactName, senderName, contactInfo]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  const selectedProduct = products.find((p) => p.product_key === selectedKey) || null;
  const availableProducts = products.filter((p) => p.is_available);

  const copyText = (key: string, val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedField(key);
    setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleSelectBuy = (product: PublicAdProduct) => {
    if (!product.is_available) return;
    if (!user) {
      navigate(`/giris?redirect=${encodeURIComponent(`/reklam?product=${product.product_key}`)}`);
      return;
    }
    setSelectedKey(product.product_key);
    setCreatedOrder(null);
    setFeedback(null);
    orderFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!user) {
      const target = selectedKey ? `/reklam?product=${selectedKey}` : '/reklam';
      navigate(`/giris?redirect=${encodeURIComponent(target)}`);
      return;
    }

    if (!ACCEPTED_MIMES.has(file.type)) {
      setFeedback({
        type: 'err',
        text: 'Yalnızca JPG, JPEG, PNG veya WebP formatında görseller yüklenebilir.',
      });
      return;
    }

    if (file.size > MAX_AD_BYTES) {
      setFeedback({
        type: 'err',
        text: 'Reklam görseli en fazla 4 MB boyutunda olabilir.',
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
        asset: { id: number; storage_key: string; url: string; original_filename: string };
      }>('/api/user/ad-uploads', file);

      setUploadedAssetId(res.asset.id);
      setUploadedUrl(res.asset.url);
      setUploadedFilename(file.name);
    } catch (err) {
      URL.revokeObjectURL(localObjUrl);
      setPreviewObjectUrl('');
      setUploadedAssetId(null);
      setUploadedUrl('');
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

  const handleClearImage = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
    }
    setPreviewObjectUrl('');
    setUploadedAssetId(null);
    setUploadedUrl('');
    setUploadedFilename('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      const target = selectedKey ? `/reklam?product=${selectedKey}` : '/reklam';
      navigate(`/giris?redirect=${encodeURIComponent(target)}`);
      return;
    }
    if (!selectedProduct || !selectedProduct.is_available) {
      setFeedback({
        type: 'err',
        text: 'Seçilen reklam alanı şu anda müsait değildir.',
      });
      return;
    }

    if (!uploadedAssetId || !uploadedUrl) {
      setFeedback({
        type: 'err',
        text: 'Lütfen reklam görselinizi yükleyin (JPG, PNG veya WebP).',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ order: UserAdOrder; message: string }>('/api/user/ad-orders', {
        method: 'POST',
        body: JSON.stringify({
          product_key: selectedProduct.product_key,
          server_name: serverName,
          contact_name: contactName,
          contact_info: contactInfo,
          ad_title: adTitle,
          ad_description: adDescription,
          image_url: uploadedUrl,
          image_asset_id: uploadedAssetId,
          target_url: targetUrl,
          payment_method: paymentMethod,
          sender_name: senderName,
        }),
      });
      setCreatedOrder(res.order);
      setFeedback({ type: 'ok', text: res.message });
      setServerName('');
      setAdTitle('');
      setAdDescription('');
      setTargetUrl('');
      handleClearImage();
      const updatedProducts = await loadProductsAndBank();
      const nextAvailable = updatedProducts.find((p) => p.is_available);
      if (!updatedProducts.find((p) => p.product_key === selectedProduct.product_key)?.is_available) {
        setSelectedKey(nextAvailable?.product_key ?? null);
      }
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
              <span>Sunucu Listeleme Paketleri</span>
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
              Sunucunuzu Öne Çıkarın
            </h1>
            <p className="mt-2.5 text-sm sm:text-base text-[#A8A298] leading-relaxed">
              Sunucunuzu ana sayfada ve rehberde üst sıralara taşımak için{' '}
              <strong className="text-[#F5F2EB]">Öne Çıkan</strong> veya en üst seviye{' '}
              <strong className="text-[#E8C966]">Premium</strong> paketlerinden birini satın
              alabilirsiniz.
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
                        <span>Satın Al</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Page Header for Banner Ads */}
        <div className="max-w-3xl pt-4 border-t border-white/[0.08]">
          <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
            <Megaphone className="w-4 h-4" />
            <span>Görsel Reklam Alanları · Sabit 7 Günlük Yayın</span>
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
            ServerRadar Banner ve Vitrin Reklam Alanları
          </h2>
          <p className="mt-3 text-sm sm:text-base text-[#A8A298] leading-relaxed">
            Görsel reklam alanları{' '}
            <strong className="text-[#F5F2EB]">7 gün sabit yayın süresi</strong> ile sunulur;
            sipariş oluşturduğunuzda alan 24 saat boyunca sizin adınıza ayrılır ve ödemeniz yönetici
            tarafından doğrulandığında yayına alınır.
          </p>
        </div>

        {/* 3 Ad Placement Products Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-96 rounded-xl bg-[#101218] animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {products.map((product) => {
              const isSelected = selectedKey === product.product_key;
              const available = product.is_available;
              return (
                <article
                  key={product.product_key}
                  className={`rounded-xl bg-[#101218] p-6 flex flex-col justify-between border transition-colors ${
                    !available
                      ? 'border-white/[0.06] opacity-85'
                      : isSelected
                        ? 'border-[#D4AF37] bg-[#141824]'
                        : 'border-white/[0.08] hover:border-white/25'
                  }`}
                >
                  <div className="space-y-4">
                    <ProductPlacementPreview productKey={product.product_key} />

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono-tabular text-[#9A958C]">Süre: 7 Gün</span>
                      <span
                        className={`font-semibold ${
                          available ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {product.availability_status}
                      </span>
                    </div>

                    <div>
                      <h2 className="font-display text-lg font-bold text-[#F5F2EB] leading-snug">
                        {product.name}
                      </h2>
                      <div className="font-mono-tabular text-3xl font-bold text-[#E8C966] mt-2">
                        {formatTL(product.price_tl)}
                      </div>
                    </div>

                    <p className="text-xs text-[#A8A298] leading-relaxed">{product.description}</p>

                    {product.product_key === 'wide_package' && (
                      <ul className="space-y-1.5 pt-3 border-t border-white/[0.06] text-xs text-[#D1CCC2]">
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>Sol dikey, sağ dikey ve üst banner birlikte</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>Tek paket halinde tüm kanatlarda eş zamanlı yayın</span>
                        </li>
                      </ul>
                    )}

                    {product.product_key === 'popup_ad' && (
                      <ul className="space-y-1.5 pt-3 border-t border-white/[0.06] text-xs text-[#D1CCC2]">
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>Site açılışında ziyaretçiyi doğrudan karşılar</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>Masaüstü ve mobil uyumlu tek pencere</span>
                        </li>
                      </ul>
                    )}

                    {product.product_key === 'slider_ad' && (
                      <ul className="space-y-1.5 pt-3 border-t border-white/[0.06] text-xs text-[#D1CCC2]">
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>Ana sayfa orta büyük vitrinde otomatik dönüşüm</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>7 gün boyunca kesintisiz yüksek görünürlük</span>
                        </li>
                      </ul>
                    )}
                  </div>

                  <div className="pt-5 mt-5 border-t border-white/[0.06]">
                    <button
                      type="button"
                      disabled={!available}
                      onClick={() => handleSelectBuy(product)}
                      className={`w-full py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 ${
                        !available
                          ? 'bg-[#161A24] border border-white/[0.06] text-[#6B665E] cursor-not-allowed'
                          : isSelected
                            ? 'bg-[#D4AF37] text-[#08090D] hover:bg-[#E8C966] cursor-pointer'
                            : 'bg-[#161A24] border border-[#D4AF37]/50 text-[#E8C966] hover:bg-[#D4AF37] hover:text-[#08090D] cursor-pointer'
                      }`}
                    >
                      <span>
                        {!available
                          ? 'Müsait Değil'
                          : isSelected && user
                            ? 'Seçili · Siparişi Tamamla'
                            : 'Satın Al'}
                      </span>
                      {available && <ArrowRight className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Order Form & Bank Information */}
        <div ref={orderFormRef} className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                Reklam Siparişi ve Ödeme Bildirimi
              </h2>
              <p className="text-sm text-[#9A958C] mt-1">
                Reklam bilgilerinizi eksiksiz doldurun, görselinizi yükleyin ve havale/EFT gönderici
                bilginizi iletin. Ödemeniz onaylanana kadar reklamınız otomatik olarak yayına alınmaz.
              </p>
            </div>

            {!user && (
              <div className="rounded-lg border border-[#D4AF37]/30 bg-[#141824] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-[#E8E6E1]">
                  Reklam siparişi oluşturmak ve görsel yüklemek için hesabınıza giriş yapmalısınız.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedKey ? `/reklam?product=${selectedKey}` : '/reklam';
                    navigate(`/giris?redirect=${encodeURIComponent(target)}`);
                  }}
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
                      <strong>{createdOrder.product_name_snapshot}</strong> için talebiniz
                      oluşturuldu. Seçilen reklam alanı{' '}
                      {createdOrder.reservation_expires_at
                        ? `${formatDateTimeTr(createdOrder.reservation_expires_at)} tarihine kadar (24 saat)`
                        : '24 saat'}{' '}
                      sizin için rezerve edildi. Ödemeniz yönetici tarafından onaylandığında 7
                      günlük yayın otomatik olarak başlayacaktır.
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

            {availableProducts.length === 0 && !loading ? (
              <div className="rounded-lg border border-white/[0.08] bg-[#08090D] p-6 text-sm text-[#9A958C]">
                Şu anda tüm reklam alanlarımız aktif veya rezerve durumdadır. Mevcut yayınların
                süresi dolduğunda yeni siparişler otomatik olarak açılacaktır.
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Seçilen Reklam Ürünü (7 Gün Sabit) *
                    </label>
                    <select
                      value={selectedKey ?? ''}
                      onChange={(e) => setSelectedKey(e.target.value as AdProductKey)}
                      className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    >
                      {products.map((p) => (
                        <option key={p.product_key} value={p.product_key} disabled={!p.is_available}>
                          {p.name} — {formatTL(p.price_tl)}{' '}
                          {!p.is_available ? '(Müsait Değil)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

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
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                      Yetkili Ad Soyad *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Adınız Soyadınız"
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
                      placeholder="Örn: Discord: kullanici#0000 veya 05xx..."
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
                    Reklam Açıklaması
                  </label>
                  <input
                    type="text"
                    value={adDescription}
                    onChange={(e) => setAdDescription(e.target.value)}
                    placeholder="Örn: 1-105 Orta Emek • 100.000 TL Ödül Havuzu"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {/* Image Upload */}
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1">
                    Reklam Görseli Yükle *
                  </label>
                  <p className="text-[11px] text-[#9A958C] mb-2">
                    {getRecommendedRatioNote(selectedKey)}
                  </p>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    onChange={handleImageSelect}
                    className="hidden"
                  />

                  {!previewObjectUrl ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) {
                          const target = selectedKey ? `/reklam?product=${selectedKey}` : '/reklam';
                          navigate(`/giris?redirect=${encodeURIComponent(target)}`);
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
                        Desteklenen formatlar: JPG, JPEG, PNG, WebP (Maksimum 4 MB)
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
                        <span className="text-[#9A958C] truncate max-w-xs">
                          Dosya: <strong className="text-[#E8E6E1]">{uploadedFilename}</strong>
                        </span>
                        <div className="flex items-center gap-2">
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
                    </div>
                  )}
                </div>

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
                  disabled={
                    submitting ||
                    uploadingImage ||
                    !uploadedAssetId ||
                    !selectedProduct ||
                    !selectedProduct.is_available
                  }
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Sipariş Oluşturuluyor...'
                      : 'Siparişi Oluştur ve Ödeme Bildirimi Gönder'}
                  </span>
                </button>
              </form>
            )}
          </div>

          {/* Bank / IBAN & Payment Summary Sidebar */}
          <aside className="space-y-6">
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

              {selectedProduct && (
                <div className="pt-3 border-t border-white/[0.06] space-y-2 text-sm">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#9A958C]">Seçili Ürün</span>
                    <span className="font-medium text-[#F5F2EB] text-right">
                      {selectedProduct.name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9A958C] text-xs">Yayın Süresi</span>
                    <span className="font-mono-tabular text-xs font-semibold text-[#F5F2EB]">
                      7 Gün (Sabit)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9A958C]">Ödenecek Tutar</span>
                    <span className="font-mono-tabular text-lg font-bold text-[#E8C966]">
                      {formatTL(selectedProduct.price_tl)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
                <Info className="w-4 h-4" />
                <span>Satın Alma ve Onay Süreci</span>
              </div>
              <ol className="space-y-2 text-xs text-[#D1CCC2] list-decimal list-inside leading-relaxed">
                <li>Müsait reklam ürünlerinden birini seçin ve reklam görselinizi yükleyin.</li>
                <li>Siparişi gönderdiğinizde ilgili alan 24 saat sizin için rezerve edilir.</li>
                <li>Yukarıdaki IBAN hesabına ürün tutarını havale/EFT ile gönderin.</li>
                <li>
                  Yönetici ödemeyi doğrulayıp reklamı onayladığında 7 günlük yayınınız otomatik
                  başlar.
                </li>
              </ol>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
