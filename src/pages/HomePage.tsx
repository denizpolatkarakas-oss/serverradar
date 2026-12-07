import { ArrowRight, Calendar, ChevronRight, Crown, Flame, Layers, Search, Sparkles, TrendingUp } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  buildHomeJsonLd,
  CANONICAL_ORIGIN,
  DEFAULT_OG_IMAGE,
  SEO_COLLECTION_PATH_BY_CATEGORY_NAME,
} from '../../shared/seo.ts';
import { AdBanner } from '../components/AdBanner.tsx';
import { HomeAdSlider, InListAd, MobileInlineAd } from '../components/AdPlacements.tsx';
import { AppLink } from '../components/AppLink.tsx';
import { ServerCard } from '../components/ServerCard.tsx';
import { hasUsablePlacement } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, formatDateTr } from '../lib/api.ts';
import {
  getInitialSsrHomeData,
  markSsrHomeDataConsumed,
  type SsrHomeData,
} from '../lib/ssrBootstrap.ts';
import type {
  AdPlacement,
  ServerItem,
} from '../types/index.ts';

const LuckyWheelModal = lazy(() =>
  import('../components/LuckyWheelModal.tsx').then((m) => ({ default: m.LuckyWheelModal }))
);

function LuckyWheelMiniIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <circle cx="16" cy="16" r="13.5" fill="#101524" stroke="#D4AF37" strokeWidth="1.75" />
      <path d="M16 16 L16 3 A13 13 0 0 1 27.26 9.5 Z" fill="#D4AF37" fillOpacity="0.28" />
      <path d="M16 16 L27.26 22.5 A13 13 0 0 1 16 29 Z" fill="#D4AF37" fillOpacity="0.28" />
      <path d="M16 16 L4.74 22.5 A13 13 0 0 1 4.74 9.5 Z" fill="#D4AF37" fillOpacity="0.28" />
      <line x1="16" y1="3" x2="16" y2="29" stroke="#D4AF37" strokeOpacity="0.55" strokeWidth="1" />
      <line x1="4.74" y1="9.5" x2="27.26" y2="22.5" stroke="#D4AF37" strokeOpacity="0.55" strokeWidth="1" />
      <line x1="27.26" y1="9.5" x2="4.74" y2="22.5" stroke="#D4AF37" strokeOpacity="0.55" strokeWidth="1" />
      <circle cx="16" cy="16" r="4.2" fill="#D4AF37" stroke="#08090D" strokeWidth="1.2" />
      <path d="M16 0.5 L18.4 4.5 L13.6 4.5 Z" fill="#F8E6AC" />
    </svg>
  );
}

type HomeData = SsrHomeData;

function sortTierListDeterministically(items: ServerItem[]): ServerItem[] {
  return [...items].sort((a, b) => {
    const stdA = a.has_standard_package ? 1 : 0;
    const stdB = b.has_standard_package ? 1 : 0;
    if (stdB !== stdA) return stdB - stdA;
    if (b.votes !== a.votes) return b.votes - a.votes;
    const ct = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (ct !== 0) return ct;
    return Number(a.id) - Number(b.id);
  });
}

export function HomePage({
  mobileInlinePlacement,
  leftPlacement,
  rightPlacement,
  leftAds,
  rightAds,
  sliderPlacements,
  inListAds,
}: {
  mobileInlinePlacement?: AdPlacement;
  leftPlacement?: AdPlacement;
  rightPlacement?: AdPlacement;
  leftAds?: AdPlacement[];
  rightAds?: AdPlacement[];
  sliderPlacements?: Array<AdPlacement | undefined>;
  inListAds?: AdPlacement[];
} = {}) {
  const { navigate, setSeoMeta } = useRouter();
  const initialHomeData = getInitialSsrHomeData();
  const [data, setData] = useState<HomeData | null>(() => initialHomeData);
  const [loading, setLoading] = useState(() => !initialHomeData);
  const hasSsrHomeRef = useRef(Boolean(initialHomeData));
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState('Tümü');
  const [listTab, setListTab] = useState<'all' | 'recent' | 'popular'>('all');
  const [luckyWheelOpen, setLuckyWheelOpen] = useState(false);

  useEffect(() => {
    setSeoMeta(
      'Server Bul – Metin2 Private Server Listesi ve Açılış Takvimi',
      'Yeni Dünyalar. Yeni Maceralar. Güncel Metin2 private server listesi, yaklaşan açılışlar, Emek, Farm, PvP sunucu rehberi ve reklam çözümleri.',
      {
        canonicalUrl: `${CANONICAL_ORIGIN}/`,
        robots: 'index, follow',
        ogType: 'website',
        imageUrl: DEFAULT_OG_IMAGE,
        jsonLd: buildHomeJsonLd(),
      }
    );
    if (hasSsrHomeRef.current) {
      hasSsrHomeRef.current = false;
      markSsrHomeDataConsumed();
      return;
    }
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
  const hasAnyMobileSideAd =
    (leftAds?.some(hasUsablePlacement) ?? false) ||
    (rightAds?.some(hasUsablePlacement) ?? false) ||
    hasUsablePlacement(leftPlacement) ||
    hasUsablePlacement(rightPlacement) ||
    hasUsablePlacement(mobileInlinePlacement);

  // Enforce strict package priority & deduplication across homepage tiers:
  // 1. Premium -> 2. Öne Çıkan -> 3. Standart -> 4. Ücretsiz / Reklamsız
  const premiumServers = data?.premium ?? [];
  const premiumIds = new Set(premiumServers.map((s) => String(s.id)));
  const featuredServers = (data?.featured ?? []).filter((s) => !premiumIds.has(String(s.id)));
  const tierServerIds = new Set([
    ...premiumServers.map((s) => String(s.id)),
    ...featuredServers.map((s) => String(s.id)),
  ]);
  const filterOutTiered = (items: ServerItem[] = []) =>
    items.filter((s) => !tierServerIds.has(String(s.id)));

  const normalServers = sortTierListDeterministically(
    filterOutTiered(data?.normal ?? data?.recent ?? [])
  );
  const recentServers = filterOutTiered(data?.recent ?? []);
  const popularServers = filterOutTiered(data?.popular ?? []);
  const upcomingServers = filterOutTiered(data?.upcoming ?? []);

  const otherServers =
    listTab === 'all' ? normalServers : listTab === 'recent' ? recentServers : popularServers;

  const usableInListAds = (inListAds ?? []).filter(hasUsablePlacement);
  const hasSliderLcp = (sliderPlacements ?? []).some(hasUsablePlacement);

  const inListDistribution = (() => {
    const empty = {
      featuredAfterIdx: -1,
      featuredSlotIdx: 0,
      otherSlots: new Map<number, number>(),
      upcomingAfterIdx: -1,
      upcomingSlotIdx: 0,
      premiumAfterIdx: -1,
      premiumSlotIdx: 0,
    };
    if (usableInListAds.length === 0) return empty;

    let nextSlotIdx = 0;
    const maxSlots = usableInListAds.length;

    // 1. Primary insertion inside "Diğer Sunucular" between real server cards
    if (otherServers.length >= 2 && nextSlotIdx < maxSlots) {
      const firstBreak = otherServers.length >= 3 ? 1 : 0;
      empty.otherSlots.set(firstBreak, nextSlotIdx++);
      if (otherServers.length >= 5 && nextSlotIdx < maxSlots) {
        empty.otherSlots.set(3, nextSlotIdx++);
      }
    }

    // 2. If another distinct in_list ad exists (or otherServers had <2 items), place inside Öne Çıkan Sunucular
    if (featuredServers.length >= 2 && nextSlotIdx < maxSlots) {
      empty.featuredAfterIdx = featuredServers.length >= 3 ? 1 : 0;
      empty.featuredSlotIdx = nextSlotIdx++;
    }

    // 3. Additional distinct slot if 3+ in_list ads exist or earlier lists had <2 items
    if (upcomingServers.length >= 2 && nextSlotIdx < maxSlots) {
      empty.upcomingAfterIdx = upcomingServers.length >= 3 ? 1 : 0;
      empty.upcomingSlotIdx = nextSlotIdx++;
    }

    if (premiumServers.length >= 2 && nextSlotIdx < maxSlots) {
      empty.premiumAfterIdx = premiumServers.length >= 3 ? 1 : 0;
      empty.premiumSlotIdx = nextSlotIdx++;
    }

    return empty;
  })();

  return (
    <div className="min-h-screen bg-[#08090D]">
      {/* Center 5-Page Ad Slider & Search Bar */}
      <section aria-label="Öne Çıkan Reklam Vitrini" className="border-b border-white/[0.08] bg-[#08090D]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-3 sm:pt-4 pb-5 space-y-4">
          <HomeAdSlider placements={sliderPlacements} />

          <div className="pt-0.5 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 text-center sm:text-left">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-wide text-[#F5F2EB]">
              Güncel Metin2 Private Server Listesi ve Açılış Takvimi
            </h1>
            <p className="text-xs text-[#9A958C]">Yeni Dünyalar. Yeni Maceralar.</p>
          </div>

          {/* Search Bar */}
          <form
            onSubmit={handleHeroSearch}
            className="p-2 rounded-xl bg-[#10131C]/95 border border-white/[0.12] shadow-xl flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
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

          {/* Lucky Wheel Trigger */}
          <div className="flex justify-center pt-0.5">
            <button
              type="button"
              onClick={() => setLuckyWheelOpen(true)}
              aria-label="Şansını Dene! Rastgele Sunucu Çarkını Aç"
              className="group inline-flex items-center gap-2.5 px-4 py-2 min-h-[44px] rounded-xl bg-[#101420] border border-[#D4AF37]/35 hover:border-[#D4AF37]/80 hover:bg-[#141A29] shadow-[0_6px_20px_rgba(0,0,0,0.4)] transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <LuckyWheelMiniIcon className="w-6 h-6 shrink-0 transition-transform duration-500 group-hover:rotate-45" />
              <span className="font-display text-sm font-bold text-[#E8C966] group-hover:text-[#F8E6AC] transition-colors">
                Şansını Dene!
              </span>
            </button>
          </div>
        </div>
      </section>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-10">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-5 text-sm text-rose-300">
            {error}
          </div>
        )}

        {/* 1. BÖLÜM: PREMIUM SUNUCULAR (En Üst Sıra) */}
        <section
          aria-label="Premium Sunucular"
          className="rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-b from-[#15120B]/70 via-[#101218]/90 to-[#0B0D13] p-4 sm:p-6 shadow-[0_10px_34px_rgba(212,175,55,0.06)]"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#E8C966] mb-1">
                <Crown className="w-4 h-4 text-[#D4AF37]" />
                <span>En Üst Seviye Vitrin</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F8F3E3]">
                Premium Sunucular
              </h2>
              <p className="mt-1 text-sm text-[#B8B2A6]">
                Platformun en prestijli ve en yüksek öncelikli seçkin sunucuları.
              </p>
            </div>
            <AppLink
              to="/sunucular"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Tüm Rehberi Gör</span>
              <ArrowRight className="w-4 h-4" />
            </AppLink>
          </div>

          {loading ? (
            <div className="flex flex-col gap-4">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-[430px] md:h-48 rounded-xl bg-[#101218] border border-[#D4AF37]/20 animate-pulse"
                />
              ))}
            </div>
          ) : premiumServers.length > 0 ? (
            <div className="flex flex-col gap-4">
              {premiumServers.map((srv, idx) => (
                <div key={srv.id} className="contents">
                  <ServerCard server={srv} layout="strip" eagerCover={idx === 0 && !hasSliderLcp} />
                  {inListDistribution.premiumAfterIdx === idx && (
                    <InListAd
                      ads={usableInListAds}
                      initialIndex={inListDistribution.premiumSlotIdx}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-[#D4AF37]/20 bg-[#0B0D13]/70 p-8 text-center text-sm text-[#9A958C]">
              Şu anda aktif Premium sunucu kaydı bulunmuyor.
            </div>
          )}
        </section>

        {/* 2. BÖLÜM: ÖNE ÇIKAN SUNUCULAR (Premium Hemen Altı) */}
        <section
          aria-label="Öne Çıkan Sunucular"
          className="rounded-2xl border border-amber-500/20 bg-[#0D1017] p-4 sm:p-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-amber-300 mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Öncelikli Listeleme</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Öne Çıkan Sunucular
              </h2>
              <p className="mt-1 text-sm text-[#9A958C]">
                Öne Çıkan paketine sahip, normal listelemenin üzerinde yer alan sunucular.
              </p>
            </div>
            <AppLink
              to="/reklam"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-300 hover:text-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Paketleri İncele</span>
              <ArrowRight className="w-4 h-4" />
            </AppLink>
          </div>

          {loading ? (
            <div className="flex flex-col gap-4">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-[430px] md:h-48 rounded-xl bg-[#101218] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : featuredServers.length > 0 ? (
            <div className="flex flex-col gap-4">
              {featuredServers.map((srv, idx) => (
                <div key={srv.id} className="contents">
                  <ServerCard server={srv} layout="strip" />
                  {inListDistribution.featuredAfterIdx === idx && (
                    <InListAd
                      ads={usableInListAds}
                      initialIndex={inListDistribution.featuredSlotIdx}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-8 text-center text-sm text-[#9A958C]">
              Şu anda öne çıkan sunucu kaydı bulunmuyor.
            </div>
          )}
        </section>

        {/* 3. BÖLÜM: STANDART & ÜCRETSİZ SUNUCULAR (Diğer Sunucular) */}
        <section
          aria-label="Standart ve Ücretsiz Sunucular"
          className="rounded-2xl border border-white/[0.08] bg-[#0B0D13]/90 p-4 sm:p-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Diğer Sunucular
              </h2>
              <p className="mt-1 text-sm text-[#9A958C]">
                {listTab === 'all'
                  ? 'Standart ve ücretsiz listelemede yer alan aktif sunucular.'
                  : listTab === 'recent'
                    ? 'Platforma en yeni eklenen ve onaylanan sunucular.'
                    : 'Oyuncu ilgisi ve oy sayısına göre yükselen sunucular.'}
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101218] border border-white/[0.08] self-start overflow-x-auto max-w-full">
              <button
                type="button"
                onClick={() => setListTab('all')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  listTab === 'all'
                    ? 'bg-[#D4AF37] text-[#08090D]'
                    : 'text-[#B8B2A6] hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Tümü</span>
              </button>
              <button
                type="button"
                onClick={() => setListTab('recent')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

          {loading ? (
            <div className="flex flex-col gap-4">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="h-[430px] md:h-48 rounded-xl bg-[#101218] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : otherServers.length > 0 ? (
            <div className="flex flex-col gap-4">
              {otherServers.map((srv, idx) => {
                const slotIdx = inListDistribution.otherSlots.get(idx);
                return (
                  <div key={srv.id} className="contents">
                    <ServerCard server={srv} layout="strip" />
                    {slotIdx !== undefined && (
                      <InListAd ads={usableInListAds} initialIndex={slotIdx} />
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-8 text-center text-sm text-[#9A958C]">
              Bu kategoride henüz normal sunucu kaydı bulunmuyor.
            </div>
          )}
        </section>

        {/* Ad Banner Slot (only mounted when banner or mobile side ad is active) */}
        {(activeBanner || hasAnyMobileSideAd) && (
          <section
            aria-label="Sponsorlu Reklam Alanı"
            className={!activeBanner ? 'lg:hidden' : undefined}
          >
            {activeBanner && <AdBanner campaign={activeBanner} />}
            <MobileInlineAd
              placement={mobileInlinePlacement}
              leftPlacement={leftPlacement}
              rightPlacement={rightPlacement}
              leftAds={leftAds}
              rightAds={rightAds}
            />
          </section>
        )}

        {/* Server Categories */}
        <section>
          <div className="mb-6">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
              Oyun Tarzına Göre Kategoriler
            </h2>
            <p className="mt-1.5 text-sm text-[#9A958C]">
              Oynamak istediğiniz sunucu yapısına göre doğrudan filtreleyin.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {(data?.categories ?? []).map((cat) => (
              <AppLink
                key={cat.id}
                to={
                  SEO_COLLECTION_PATH_BY_CATEGORY_NAME[cat.name] ??
                  `/sunucular?type=${encodeURIComponent(cat.name)}`
                }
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
              </AppLink>
            ))}
          </div>
        </section>

        {/* Upcoming Launches */}
        <section aria-label="Yaklaşan Sunucu Açılışları">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-[#E8C966] mb-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>Açılış Takvimi</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F5F2EB]">
                Yaklaşan Sunucu Açılışları
              </h2>
            </div>
            <AppLink
              to="/sunucular?status=upcoming&sort=opening_soon"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Tüm Takvimi Aç</span>
              <ArrowRight className="w-4 h-4" />
            </AppLink>
          </div>

          {upcomingServers.length > 0 ? (
            <div className="flex flex-col gap-4">
              {upcomingServers.map((srv, idx) => (
                <div key={srv.id} className="contents">
                  <ServerCard server={srv} layout="strip" />
                  {inListDistribution.upcomingAfterIdx === idx && (
                    <InListAd
                      ads={usableInListAds}
                      initialIndex={inListDistribution.upcomingSlotIdx}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.08] bg-[#101218] p-8 text-center text-sm text-[#9A958C]">
              Yaklaşan açılış takviminde henüz normal sunucu bulunmuyor.
            </div>
          )}
        </section>

        {/* Latest Announcements */}
        <section className="pt-4 border-t border-white/[0.07]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-7">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">Son Duyurular</h2>
              <p className="mt-1 text-sm text-[#9A958C]">
                Server Bul geliştirme notları ve sunucu sahipleri için bilgilendirmeler.
              </p>
            </div>
            <AppLink
              to="/reklam"
              className="inline-block text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap cursor-pointer"
            >
              Reklam & İş Birliği
            </AppLink>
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

        {/* Natural Metin2 Server Guide & Category Hub */}
        <section
          aria-label="Metin2 Private Server Rehberi"
          className="pt-4 border-t border-white/[0.07]"
        >
          <div className="rounded-2xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="max-w-3xl space-y-2">
                <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                  Server Bul ile Doğru Metin2 Sunucusunu Keşfedin
                </h2>
                <p className="text-sm text-[#B8B2A6] leading-relaxed">
                  Server Bul, Türkiye’deki güncel Metin2 private server projelerini seviye
                  aralıkları, drop oranları, açılış takvimleri ve topluluk oylarıyla tek noktada
                  karşılaştırmanızı sağlar. Oyun tarzınıza en uygun dünyayı seçmek için kategori
                  rehberlerimizi ve özel sıralama listelerimizi doğrudan inceleyebilirsiniz.
                </p>
              </div>
              <AppLink
                to="/sunucular"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap shrink-0"
              >
                <span>Gelişmiş Filtreleme</span>
                <ArrowRight className="w-4 h-4" />
              </AppLink>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl bg-[#0B0D13] border border-white/[0.06] p-5 space-y-2.5">
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                  Emek ve Klasik Yapılar
                </h3>
                <p className="text-xs sm:text-sm text-[#9A958C] leading-relaxed">
                  Uzun soluklu ticaret ekonomisi ve dengeli gelişim arayanlar için klasik{' '}
                  <AppLink
                    to="/metin2-emek-server"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    Metin2 Emek server
                  </AppLink>
                  , düşük oranlı{' '}
                  <AppLink
                    to="/metin2-zor-emek-server"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    Metin2 Zor Emek server
                  </AppLink>{' '}
                  ve dengeli tempolu{' '}
                  <AppLink
                    to="/metin2-orta-emek-server"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    Metin2 Orta Emek server
                  </AppLink>{' '}
                  listelerini inceleyin.
                </p>
              </div>

              <div className="rounded-xl bg-[#0B0D13] border border-white/[0.06] p-5 space-y-2.5">
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                  PvP ve Farm Odaklı Dünyalar
                </h3>
                <p className="text-xs sm:text-sm text-[#9A958C] leading-relaxed">
                  Hızlı lonca savaşları ve turnuvalar için{' '}
                  <AppLink
                    to="/metin2-pvp-serverler"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    Metin2 PvP serverler
                  </AppLink>{' '}
                  sayfasına göz atın; boss, metin taşı ve zindan odaklı gelişim için güncel{' '}
                  <AppLink
                    to="/metin2-farm-server"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    Metin2 Farm server
                  </AppLink>{' '}
                  seçeneklerini karşılaştırın.
                </p>
              </div>

              <div className="rounded-xl bg-[#0B0D13] border border-white/[0.06] p-5 space-y-2.5">
                <h3 className="font-display text-base font-bold text-[#F5F2EB]">
                  Açılış Takvimi ve Popüler Sıralama
                </h3>
                <p className="text-xs sm:text-sm text-[#9A958C] leading-relaxed">
                  İlk günden yerinizi almak için{' '}
                  <AppLink
                    to="/yeni-acilan-metin2-serverler"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    yeni açılan Metin2 serverler
                  </AppLink>{' '}
                  takvimini takip edin veya topluluk oylarıyla öne çıkan{' '}
                  <AppLink
                    to="/en-iyi-metin2-serverler"
                    className="text-[#E8C966] hover:underline font-medium"
                  >
                    en iyi Metin2 serverler
                  </AppLink>{' '}
                  sıralamasını inceleyin.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {luckyWheelOpen && (
        <Suspense fallback={null}>
          <LuckyWheelModal
            open={luckyWheelOpen}
            onClose={() => setLuckyWheelOpen(false)}
            onNavigateToServer={(slug) => navigate(`/sunucular/${slug}`)}
          />
        </Suspense>
      )}
    </div>
  );
}
