import { Check, Info, Megaphone } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, ARTWORK_PRESETS, formatTL } from '../lib/api.ts';
import type { AdvertisingPackage, EntityId } from '../types/index.ts';

export function AdvertisingPage() {
  const { user } = useAuth();
  const { navigate, setSeoMeta } = useRouter();
  const [packages, setPackages] = useState<AdvertisingPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPkgId, setSelectedPkgId] = useState<EntityId | null>(null);

  const [serverName, setServerName] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerImage, setBannerImage] = useState(ARTWORK_PRESETS[5].url);
  const [targetUrl, setTargetUrl] = useState('');
  const [senderName, setSenderName] = useState(user?.full_name || '');
  const [referenceCode, setReferenceCode] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'bank_transfer' | 'eft'>('bank_transfer');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setSeoMeta(
      'Reklam Paketleri ve Sponsorluk – ServerRadar',
      'Metin2 private serverınız için ServerRadar sponsorluk ve öne çıkan reklam paketlerini inceleyin.'
    );
    apiRequest<{ packages: AdvertisingPackage[] }>('/api/packages')
      .then((res) => {
        setPackages(res.packages);
        if (res.packages.length > 0) {
          setSelectedPkgId(res.packages[1]?.id ?? res.packages[0].id);
        }
      })
      .finally(() => setLoading(false));
  }, [setSeoMeta]);

  useEffect(() => {
    if (user?.full_name && !senderName) {
      setSenderName(user.full_name);
    }
  }, [user, senderName]);

  const selectedPkg = packages.find((p) => String(p.id) === String(selectedPkgId)) || null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate('/giris');
      return;
    }
    if (!selectedPkgId) return;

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
          banner_image: bannerImage,
          target_url: targetUrl,
          sender_name: senderName,
          reference_code: referenceCode,
          payment_method: paymentMethod,
        }),
      });
      setFeedback({ type: 'ok', text: res.message });
      setServerName('');
      setBannerTitle('');
      setBannerSubtitle('');
      setTargetUrl('');
      setReferenceCode('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Talep oluşturulamadı.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#08090D] py-12 sm:py-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">
        {/* Header */}
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-2">
            <Megaphone className="w-4 h-4" />
            <span>Reklam ve Sponsorluk Çözümleri</span>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
            Sunucunuzu Doğru Oyuncu Kitlesiyle Buluşturun
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#A8A298] leading-relaxed">
            Güncel paket fiyatları yönetici panelinden şeffaf biçimde belirlenir. Reklam talebiniz
            manuel havale/EFT doğrulamasının ardından yayına alınır ve gerçek zamanlı gösterim/CTR
            verileriyle izlenir.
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
                      <span className="text-xs font-mono-tabular text-[#9A958C]">
                        {pkg.duration_days} Gün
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

        {/* Campaign & Manual Payment Request Form */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8">
            <h2 className="font-display text-2xl font-bold text-[#F5F2EB] mb-2">
              Reklam Başvurusu ve Ödeme Bildirimi
            </h2>
            <p className="text-sm text-[#9A958C] mb-6">
              Seçtiğiniz paket için kampanya detaylarını ve havale/EFT dekont referansınızı iletin.
            </p>

            {!user && (
              <div className="mb-6 rounded-lg border border-[#D4AF37]/30 bg-[#141824] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <p className="text-sm text-[#E8E6E1]">
                  Reklam başvurusu oluşturmak ve talebinizi takip etmek için giriş yapmalısınız.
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
                    Seçilen Paket
                  </label>
                  <select
                    value={selectedPkgId ?? ''}
                    onChange={(e) => setSelectedPkgId(e.target.value)}
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  >
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatTL(p.price_tl)} ({p.duration_days} Gün)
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
                    Afiş / Kampanya Başlığı *
                  </label>
                  <input
                    type="text"
                    required
                    value={bannerTitle}
                    onChange={(e) => setBannerTitle(e.target.value)}
                    placeholder="Örn: Büyük Açılış 15 Aralık'ta"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Hedef Bağlantı (https://) *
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
                  Alt Açıklama
                </label>
                <input
                  type="text"
                  value={bannerSubtitle}
                  onChange={(e) => setBannerSubtitle(e.target.value)}
                  placeholder="Örn: 1-105 Orta Emek • 50.000 TL Ödül Havuzu"
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] placeholder-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                  Afiş Görseli (Hazır Galeri veya https:// URL)
                </label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {ARTWORK_PRESETS.map((preset) => (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => setBannerImage(preset.url)}
                      className={`px-2.5 py-1.5 rounded text-xs border cursor-pointer ${
                        bannerImage === preset.url
                          ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#E8C966]'
                          : 'bg-[#08090D] border-white/[0.08] text-[#9A958C]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={bannerImage}
                  onChange={(e) => setBannerImage(e.target.value)}
                  className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2 text-xs font-mono-tabular text-[#D1CCC2] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                    Gönderici Ad Soyad *
                  </label>
                  <input
                    type="text"
                    required
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="Ödemeyi yapan kişi"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#D1CCC2] mb-1.5">
                    Dekont / İşlem Referans No *
                  </label>
                  <input
                    type="text"
                    required
                    value={referenceCode}
                    onChange={(e) => setReferenceCode(e.target.value)}
                    placeholder="Örn: TR-2026-88412"
                    className="w-full rounded-lg bg-[#08090D] border border-white/[0.1] px-3.5 py-2.5 text-sm text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-7 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] text-sm font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Gönderiliyor...' : 'Reklam Talebini Oluştur'}
              </button>
            </form>
          </div>

          {/* Payment Rules Info Box */}
          <aside className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#E8C966]">
              <Info className="w-4 h-4" />
              <span>Manuel Ödeme Onay Süreci</span>
            </div>
            <p className="text-sm text-[#A8A298] leading-relaxed">
              ServerRadar, sahte ödeme onaylarını önlemek ve reklam alanlarını güvenceye almak için
              manuel yönetici doğrulaması uygular.
            </p>
            <ol className="space-y-2.5 text-xs text-[#D1CCC2] list-decimal list-inside">
              <li>Paketinizi seçip kampanya bilgilerinizi iletin.</li>
              <li>Dekont / referans kodunuz ödeme kaydına işlenir.</li>
              <li>Yönetici ödemeyi onayladığında kampanyanız seçilen süre boyunca otomatik aktif edilir.</li>
              <li>Durumu kullanıcı panelinizden anlık takip edebilirsiniz.</li>
            </ol>

            {selectedPkg && (
              <div className="pt-4 border-t border-white/[0.06] flex items-center justify-between text-sm">
                <span className="text-[#9A958C]">Seçili Paket Tutarı</span>
                <span className="font-mono-tabular font-bold text-[#E8C966]">
                  {formatTL(selectedPkg.price_tl)}
                </span>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
