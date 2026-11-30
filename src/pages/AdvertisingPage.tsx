import {
  Building2,
  Check,
  Copy,
  ImagePlus,
  Info,
  Megaphone,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, apiUploadFile, formatTL } from '../lib/api.ts';
import type { AdvertisingPackage, BankSettings, EntityId } from '../types/index.ts';

const MAX_AD_BYTES = 4 * 1024 * 1024;
const ACCEPTED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function AdvertisingPage() {
  const { user } = useAuth();
  const { navigate, setSeoMeta } = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [packages, setPackages] = useState<AdvertisingPackage[]>([]);
  const [bankSettings, setBankSettings] = useState<BankSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPkgId, setSelectedPkgId] = useState<EntityId | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [serverName, setServerName] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [deviceTarget, setDeviceTarget] = useState<'all' | 'desktop' | 'mobile'>('all');
  const [senderName, setSenderName] = useState(user?.full_name || '');
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'eft'>('bank_transfer');

  // Uploaded banner state
  const [uploadedAssetId, setUploadedAssetId] = useState<number | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string>('');
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string>('');
  const [uploadedFilename, setUploadedFilename] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setSeoMeta(
      'Reklam Paketleri ve Sponsorluk – ServerRadar',
      'Metin2 private serverınız için 7 günlük sabit süreli ServerRadar sponsorluk ve reklam paketlerini inceleyin.'
    );
    Promise.all([
      apiRequest<{ packages: AdvertisingPackage[] }>('/api/packages'),
      apiRequest<{ settings: BankSettings }>('/api/bank-settings').catch(() => ({
        settings: null,
      })),
    ])
      .then(([pkgRes, bankRes]) => {
        setPackages(pkgRes.packages);
        if (pkgRes.packages.length > 0) {
          setSelectedPkgId(pkgRes.packages[1]?.id ?? pkgRes.packages[0].id);
        }
        setBankSettings(bankRes.settings);
      })
      .finally(() => setLoading(false));
  }, [setSeoMeta]);

  useEffect(() => {
    if (user?.full_name && !senderName) {
      setSenderName(user.full_name);
    }
  }, [user, senderName]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  const selectedPkg = packages.find((p) => String(p.id) === String(selectedPkgId)) || null;

  const copyText = (key: string, val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedField(key);
    setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!user) {
      navigate('/giris');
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
        text: 'Afiş görseli en fazla 4 MB boyutunda olabilir.',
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
      navigate('/giris');
      return;
    }
    if (!selectedPkgId) return;

    if (!uploadedAssetId || !uploadedUrl) {
      setFeedback({
        type: 'err',
        text: 'Lütfen reklam afişi görselinizi yükleyin (JPG, PNG veya WebP).',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ message: string }>('/api/user/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          package_id: selectedPkgId,
          server_name: serverName,
          banner_title: bannerTitle,
          banner_subtitle: bannerSubtitle,
          banner_image: uploadedUrl,
          image_asset_id: uploadedAssetId,
          target_url: targetUrl,
          device_target: deviceTarget,
          sender_name: senderName,
          payment_method: paymentMethod,
        }),
      });
      setFeedback({ type: 'ok', text: res.message });
      setServerName('');
      setBannerTitle('');
      setBannerSubtitle('');
      setTargetUrl('');
      handleClearImage();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Talep oluşturulamadı.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const bankConfigured = Boolean(bankSettings?.iban && bankSettings?.bank_name);

  return (
    <div className="min-h-screen bg-[#08090D] py-12 sm:py-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Header */}
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
            <Megaphone className="w-4 h-4" />
            <span>Reklam ve Sponsorluk Çözümleri</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            7 Günlük Reklam Paketleri ile Sunucunuzu Öne Çıkarın
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#A8A298] leading-relaxed">
            Tüm reklam paketleri sabit <strong className="text-[#F5F2EB]">7 gün</strong> yayın
            süresine sahiptir. Kendi reklam afiş görselinizi yükleyin, banka havalesi / EFT
            bilgilerini kullanarak ödemenizi gerçekleştirin ve başvurunuzu oluşturun.
          </p>
        </div>

        {/* Packages Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-80 rounded-xl bg-[#101218] animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {packages.map((pkg) => {
              const isSelected = String(pkg.id) === String(selectedPkgId);
              return (
                <div
                  key={pkg.id}
                  className={`rounded-xl bg-[#101218] p-6 flex flex-col justify-between border transition-all ${
                    isSelected
                      ? 'border-[#D4AF37] bg-[#141824]'
                      : 'border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <h2 className="font-display text-lg font-bold text-[#F5F2EB]">{pkg.name}</h2>
                      <span className="px-2 py-0.5 rounded bg-[#D4AF37]/15 text-[11px] font-mono-tabular font-semibold text-[#E8C966]">
                        7 Gün (Sabit)
                      </span>
                    </div>

                    <div className="font-mono-tabular text-3xl font-bold text-[#E8C966] mb-3">
                      {formatTL(pkg.price_tl)}
                    </div>

                    <p className="text-xs text-[#A8A298] leading-relaxed mb-5">
                      {pkg.description}
                    </p>

                    <ul className="space-y-2.5 border-t border-white/[0.06] pt-4 mb-6">
                      {pkg.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-xs text-[#D1CCC2]">
                          <Check className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedPkgId(pkg.id)}
                    className={`w-full py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#D4AF37] text-[#08090D]'
                        : 'bg-[#161A24] border border-white/[0.1] text-[#F5F2EB] hover:border-[#D4AF37]'
                    }`}
                  >
                    {isSelected ? 'Seçili Paket' : 'Paketi Seç'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Campaign & Manual Bank Transfer Request Form */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8">
            <h2 className="font-display text-2xl font-bold text-[#F5F2EB] mb-2">
              Reklam Başvurusu ve Ödeme Bildirimi
            </h2>
            <p className="text-sm text-[#9A958C] mb-6">
              Kendi afiş görselinizi yükleyin, hedef adresinizi girin ve havale/EFT gönderici
              bilgilerinizi iletin. Ödeme ve görsel onaylandığında kampanyanız 7 gün boyunca yayına alınır.
            </p>

            {!user && (
              <div className="mb-6 rounded-lg border border-[#D4AF37]/30 bg-[#141824] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-[#E8E6E1]">
                  Afiş yüklemek ve reklam başvurusu oluşturmak için giriş yapmalısınız.
                </p>
                <button
                  type="button"
                  onClick={() => navigate('/giris')}
                  className="px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Giriş Yap / Kayıt Ol
                </button>
              </div>
            )}

            {feedback && (
              <div
                className={`mb-6 rounded-lg px-4 py-3 text-sm border ${
                  feedback.type === 'ok'
                    ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                    : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Seçilen Paket (Sabit 7 Gün)
                  </label>
                  <select
                    value={selectedPkgId ?? ''}
                    onChange={(e) => setSelectedPkgId(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatTL(p.price_tl)} (7 Gün)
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
                    Reklam Başlığı *
                  </label>
                  <input
                    type="text"
                    required
                    value={bannerTitle}
                    onChange={(e) => setBannerTitle(e.target.value)}
                    placeholder="Örn: Büyük Açılış Cuma 21:00'da"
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Reklam Açıklaması
                  </label>
                  <input
                    type="text"
                    value={bannerSubtitle}
                    onChange={(e) => setBannerSubtitle(e.target.value)}
                    placeholder="Örn: 1-105 Orta Emek • Turnuva Ödül Havuzu"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Cihaz Hedefleme
                  </label>
                  <select
                    value={deviceTarget}
                    onChange={(e) =>
                      setDeviceTarget(e.target.value as 'all' | 'desktop' | 'mobile')
                    }
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="all">Masaüstü + Mobil</option>
                    <option value="desktop">Yalnızca Masaüstü</option>
                    <option value="mobile">Yalnızca Mobil</option>
                  </select>
                </div>
              </div>

              {/* User Banner Upload & Preview */}
              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Afiş Görseli Yükle * (JPG, JPEG, PNG, WebP · Maks. 4 MB)
                </label>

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
                        navigate('/giris');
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
                      {uploadingImage ? 'Görsel yükleniyor...' : 'Bilgisayarınızdan afiş görseli seçin'}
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
                        alt="Yüklenen reklam afişi önizlemesi"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#08090D]/80 via-transparent to-transparent" />
                      <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-medium text-[#E8C966]">
                            Afiş Önizleme {serverName ? `· ${serverName}` : ''}
                          </div>
                          <div className="font-display text-base font-bold text-[#F5F2EB]">
                            {bannerTitle || 'Reklam Başlığınız Burada Görünür'}
                          </div>
                        </div>
                        <span className="text-[11px] px-2.5 py-1 rounded bg-[#08090D]/85 border border-white/10 text-emerald-400">
                          {uploadingImage ? 'Yükleniyor...' : 'Yüklendi (Onay Bekliyor)'}
                        </span>
                      </div>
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

              {/* Payment Method & Sender Name (NO Reference / Dekont No field!) */}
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
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="Banka hesabındaki gönderici adı"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || uploadingImage || !uploadedAssetId}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>{submitting ? 'Gönderiliyor...' : 'Ödeme Bildirimini ve Reklamı Gönder'}</span>
              </button>
            </form>
          </div>

          {/* Bank / IBAN & Payment Instructions Sidebar */}
          <aside className="space-y-6">
            <div className="rounded-xl bg-[#101218] border border-[#D4AF37]/30 p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
                <Building2 className="w-4 h-4" />
                <span>Banka ve IBAN Bilgileri</span>
              </div>

              {!bankConfigured ? (
                <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-4 text-xs text-[#9A958C]">
                  Banka ve IBAN bilgileri yönetici tarafından henüz tanımlanmadı. Lütfen yönetim
                  ekibinin banka bilgilerini güncellemesini bekleyin veya iletişim sayfasından bilgi
                  alın.
                </div>
              ) : (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="text-[#9A958C] mb-0.5">Banka Adı</div>
                    <div className="font-semibold text-[#F5F2EB]">{bankSettings?.bank_name}</div>
                  </div>

                  <div className="rounded-lg bg-[#08090D] border border-white/[0.08] p-3">
                    <div className="text-[#9A958C] mb-0.5">Hesap Sahibi</div>
                    <div className="font-semibold text-[#F5F2EB]">{bankSettings?.account_holder}</div>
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

              {selectedPkg && (
                <div className="pt-3 border-t border-white/[0.06] space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-[#9A958C]">Paket Süresi</span>
                    <span className="font-mono-tabular font-semibold text-[#F5F2EB]">
                      7 Gün (Sabit)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[#9A958C]">Ödenecek Tutar</span>
                    <span className="font-mono-tabular font-bold text-[#E8C966]">
                      {formatTL(selectedPkg.price_tl)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
                <Info className="w-4 h-4" />
                <span>Manuel Onay Süreci</span>
              </div>
              <ol className="space-y-2 text-xs text-[#D1CCC2] list-decimal list-inside leading-relaxed">
                <li>Paketinizi seçin ve reklam afişinizi yükleyin.</li>
                <li>Yukarıdaki IBAN hesabına paket tutarını havale/EFT ile gönderin.</li>
                <li>Ödeme bildirimi formunu gönderin (onay otomatik yapılmaz).</li>
                <li>Yönetici banka hesabını kontrol edip ödeme ve afişi onayladığında reklamınız 7 gün yayına alınır.</li>
              </ol>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
