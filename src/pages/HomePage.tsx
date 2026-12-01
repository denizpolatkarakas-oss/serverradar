import { ArrowRight, Calendar, ChevronRight, Flame, Search, Sparkles, TrendingUp } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { AdBanner } from '../components/AdBanner.tsx';
import { MobileInlineAd } from '../components/AdPlacements.tsx';
import { ResilientImage } from '../components/ResilientImage.tsx';
import { ServerCard } from '../components/ServerCard.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, formatDateTr } from '../lib/api.ts';
import type {
  AdPlacement,
  AdvertisingCampaign,
  Announcement,
  Category,
  PlatformStats,
  ServerItem,
} from '../types/index.ts';

interface HomeData {
  featured: ServerItem[];
  recent: ServerItem[];
  upcoming: ServerItem[];
  popular: ServerItem[];
  categories: Category[];
  banners: AdvertisingCampaign[];
  announcements: Announcement[];
  stats: PlatformStats;
}

export function HomePage({
  mobileInlinePlacement,
  leftPlacement,
  rightPlacement,
}: {
  mobileInlinePlacement?: AdPlacement;
  leftPlacement?: AdPlacement;
  rightPlacement?: AdPlacement;
} = {}) {
  const { navigate, setSeoMeta } = useRouter();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState('Tümü');
  const [listTab, setListTab] = useState<'recent' | 'popular'>('recent');

  useEffect(() => {
    setSeoMeta(
      'ServerRadar – Metin2 Private Server Listesi ve Açılış Takvimi',
      'Yeni Dünyalar. Yeni Maceralar. Güncel Metin2 private server listesi, yaklaşan açılışlar, Emek, Farm, PvP sunucu rehberi.'
    );
    let mounted = true;
    apiRequest<HomeData>('/api/home', { cache: 'no-store' })
      .then((res) => {
        if (mounted) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Veriler yüklenemedi.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [setSeoMeta]);

  const handleHeroSearch = (e: FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set('q', searchQuery.trim());
    if (searchType && searchType !== 'Tümü') params.set('type', searchType);
    const qs = params.toString();
    navigate(qs ? `/sunucular?${qs}` : '/sunucular');
  };

  const activeBanner = data?.banners?.[0] ?? null;

  return (
    <div className="min-h-screen bg-[#08090D]">
      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-white/[0.08]">
        <div className="absolute inset-0">
          <ResilientImage
            src="/src/assets/images/hero_citadel_banner_1796015545194.jpg"
            alt="ServerRadar Karanlık Kale Manzarası"
            className="w-full h-full object-cover object-center opacity-55"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#08090D]/70 via-[#08090D]/75 to-[#08090D]" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#08090D]/90 via-[#08090D]/45 to-transparent" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-20 sm:pt-24 sm:pb-24">
          <div className="max-w-3xl">
            <p className="text-xs sm:text-sm font-medium tracking-widest uppercase text-[#E8C966] mb-4">
              Türkiye Metin2 Private Server Rehberi
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold text-[#F7F4EC] leading-[1.1] tracking-tight">
              Yeni Dünyalar. Yeni Maceralar.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-[#C6C0B5] leading-relaxed max-w-2xl">
              Açılacak en güncel Emek, Farm, PvP ve Orta Emek Metin2 sunucularını tek noktadan
              keşfedin, açılış geri sayımlarını takip edin ve doğrulanmış sunucu listelerine ulaşın.
            </p>

            {/* Large Search Bar */}
            <form
              onSubmit={handleHeroSearch}
              className="mt-8 p-2 rounded-xl bg-[#10131C]/95 border border-white/[0.12] shadow-2xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            >
              <div className="flex items-center gap-3 flex-1 px-3 py-2">
                <Search className="w-5 h-5 text-[#D4AF37] shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Sunucu adı, seviye aralığı veya özellik ara..."
                  aria-label="Sunucu ara"
                  className="w-full bg-transparent text-sm sm:text-base text-[#F5F2EB] placeholder-[#7D786F] focus:outline-none"
                />
              </div>

              <div className="sm:border-l border-white/[0.08] sm:pl-2">
                <select
                  value={searchType}
                  onChange={(e) => setSearchType(e.target.value)}
                  aria-label="Sunucu türü seçin"
                  className="w-full sm:w-40 bg-[#161A25] text-sm text-[#E8E6E1] px-3 py-2.5 rounded-lg border border-white/[0.06] focus:outline-none focus:border-[#D4AF37]"
                >
                  <option value="Tümü">Tüm Türler</option>
                  {(data?.categories ?? []).map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                className="px-6 py-3 rounded-lg bg-[#D4AF37] text-[#08090D] font-semibold text-sm hover:bg-[#E8C966] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sunucu Ara
              </button>
            </form>
          </div>
        </div>
      </section>

      {/* Real Platform Statistics Strip */}
      <section className="border-b border-white/[0.07] bg-[#0B0D13]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
            <div className="space-y-1">
              <div className="text-xs text-[#9A958C]">Toplam Sunucu</div>
              <div className="font-mono-tabular text-2xl sm:text-3xl font-semibold text-[#F5F2EB]">
                {loading ? '—' : data?.stats.totalServers ?? 0}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-[#9A958C]">Aktif Yayındaki Sunucular</div>
              <div className="font-mono-tabular text-2xl sm:text-3xl font-semibold text-emerald-400">
                {loading ? '—' : data?.stats.activeServers ?? 0}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-[#9A958C]">Yaklaşan Açılışlar</div>
              <div className="font-mono-tabular text-2xl sm:text-3xl font-semibold text-[#E8C966]">
                {loading ? '—' : data?.stats.upcomingServers ?? 0}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-[#9A958C]">Aktif Kategoriler</div>
              <div className="font-mono-tabular text-2xl sm:text-3xl font-semibold text-[#F5F2EB]">
                {loading ? '—' : data?.stats.totalCategories ?? 5}
              </div>
            </div>
          </div>
        </div>
      </section>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-16">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-5 text-sm text-rose-300">
            {error}
          </div>
        )}

        {/* Featured & Sponsored Servers */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Vitrin</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Öne Çıkan ve Sponsorlu Sunucular
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/sunucular')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Tüm Rehberi Gör</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-80 rounded-xl bg-[#101218] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : data && data.featured.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {data.featured.map((srv) => (
                <ServerCard key={srv.id} server={srv} highlightMode />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-8 text-center text-sm text-[#9A958C]">
              Şu anda öne çıkan sunucu kaydı bulunmuyor.
            </div>
          )}
        </section>

        {/* Ad Banner Slot */}
        <section aria-label="Sponsorlu Reklam Alanı">
          <AdBanner campaign={activeBanner} />
          <MobileInlineAd
            placement={mobileInlinePlacement}
            leftPlacement={leftPlacement}
            rightPlacement={rightPlacement}
          />
        </section>

        {/* Server Categories */}
        <section>
          <div className="mb-7">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
              Oyun Tarzına Göre Kategoriler
            </h2>
            <p className="mt-1.5 text-sm text-[#9A958C]">
              Oynamak istediğiniz sunucu yapısına göre doğrudan filtreleyin.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {(data?.categories ?? []).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigate(`/sunucular?type=${encodeURIComponent(cat.name)}`)}
                className="group text-left p-5 rounded-xl bg-[#101218] border border-white/[0.08] hover:border-[#D4AF37]/50 transition-all cursor-pointer flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="font-display text-lg font-bold text-[#F5F2EB] group-hover:text-[#E8C966] transition-colors">
                      {cat.name}
                    </h3>
                    <ChevronRight className="w-4 h-4 text-[#7D786F] group-hover:text-[#E8C966] transition-colors shrink-0" />
                  </div>
                  <p className="text-xs text-[#9A958C] leading-relaxed line-clamp-2">
                    {cat.description}
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-white/[0.06] text-xs font-mono-tabular text-[#D4AF37]">
                  {cat.server_count ?? 0} Sunucu
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Upcoming Launches */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-1.5">
                <Calendar className="w-3.5 h-3.5" />
                <span>Açılış Takvimi</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Yaklaşan Sunucu Açılışları
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/sunucular?status=upcoming&sort=opening_soon')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Tüm Takvimi Aç</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {data && data.upcoming.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {data.upcoming.map((srv) => (
                <ServerCard key={srv.id} server={srv} />
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-8 text-center text-sm text-[#9A958C]">
              Yaklaşan açılış takviminde henüz sunucu bulunmuyor.
            </div>
          )}
        </section>

        {/* Recently Added & Popular Servers */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-7">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                {listTab === 'recent' ? 'Son Eklenen Sunucular' : 'Popüler Sunucular'}
              </h2>
              <p className="mt-1 text-sm text-[#9A958C]">
                {listTab === 'recent'
                  ? 'Platforma en yeni eklenen ve onaylanan sunucu projeleri.'
                  : 'Oyuncu ilgisi, oy sayısı ve detay incelemelerine göre öne çıkan sunucular.'}
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101218] border border-white/[0.08] self-start">
              <button
                type="button"
                onClick={() => setListTab('recent')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  listTab === 'recent'
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'text-[#B8B2A6] hover:text-white'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>Son Eklenenler</span>
              </button>
              <button
                type="button"
                onClick={() => setListTab('popular')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  listTab === 'popular'
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'text-[#B8B2A6] hover:text-white'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Popüler Sunucular</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {(listTab === 'recent' ? data?.recent ?? [] : data?.popular ?? []).map((srv) => (
              <ServerCard key={srv.id} server={srv} />
            ))}
          </div>
        </section>

        {/* Latest Announcements */}
        <section className="pt-4 border-t border-white/[0.07]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">Son Duyurular</h2>
              <p className="mt-1 text-sm text-[#9A958C]">
                ServerRadar geliştirme notları ve sunucu sahipleri için bilgilendirmeler.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/reklam')}
              className="text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap cursor-pointer"
            >
              Reklam & İş Birliği
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {(data?.announcements ?? []).map((ann) => (
              <article
                key={ann.id}
                className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#9A958C] mb-3">
                    <span className="text-[#E8C966] font-medium">{ann.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateTr(ann.published_at)}</span>
                  </div>
                  <h3 className="font-display text-base font-bold text-[#F5F2EB] mb-2">
                    {ann.title}
                  </h3>
                  <p className="text-sm text-[#A8A298] leading-relaxed">{ann.summary}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
