import {
  ArrowLeft,
  Calendar,
  Crown,
  ExternalLink,
  Eye,
  MessageSquare,
  Sparkles,
  ThumbsUp,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { buildServerSeoMetadata, getServerCategorySeoLink } from '../../shared/seo.ts';
import { AppLink } from '../components/AppLink.tsx';
import { Countdown } from '../components/Countdown.tsx';
import { ResilientImage } from '../components/ResilientImage.tsx';
import { ServerCard } from '../components/ServerCard.tsx';
import { ServerEmblem } from '../components/ServerEmblem.tsx';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, formatDateTr, getStatusLabel, safeExternalUrl } from '../lib/api.ts';
import type { ServerItem } from '../types/index.ts';

interface DetailResponse {
  server: ServerItem;
  related: ServerItem[];
}

export function ServerDetailPage({ slug }: { slug: string }) {
  const { setSeoMeta } = useRouter();
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [voteFeedback, setVoteFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [voting, setVoting] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    setVoteFeedback(null);

    apiRequest<DetailResponse>(`/api/servers/${encodeURIComponent(slug)}`, { cache: 'no-store' })
      .then((res) => {
        if (!mounted) return;
        setData(res);
        const seoMeta = buildServerSeoMetadata(res.server);
        setSeoMeta(seoMeta.title, seoMeta.description, {
          canonicalUrl: seoMeta.canonicalUrl,
          robots: 'index, follow',
          ogType: 'website',
          imageUrl: seoMeta.imageUrl,
          jsonLd: seoMeta.jsonLd,
        });
        // Record genuine server detail view (deduped server-side per visitor)
        apiRequest<{ recorded: boolean; detail_views?: number }>('/api/analytics/pageview', {
          method: 'POST',
          body: JSON.stringify({
            path: `/sunucular/${res.server.slug}`,
            page_type: 'server_detail',
            server_id: res.server.id,
          }),
        })
          .then((pvRes) => {
            if (mounted && typeof pvRes.detail_views === 'number') {
              setData((prev) =>
                prev && prev.server.id === res.server.id
                  ? { ...prev, server: { ...prev.server, detail_views: pvRes.detail_views! } }
                  : prev
              );
            }
          })
          .catch(() => {});
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Sunucu bilgisi alınamadı.');
          setSeoMeta(
            'Sunucu Bulunamadı – Server Bul',
            'Aradığınız Metin2 private server kaydı bulunamadı veya yayın süresi sona erdi.',
            {
              canonicalUrl: null,
              robots: 'noindex, nofollow',
              jsonLd: null,
            }
          );
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [slug, setSeoMeta]);

  const handleVote = async () => {
    if (!data || voting) return;
    setVoting(true);
    setVoteFeedback(null);
    try {
      const res = await apiRequest<{ votes: number; message: string }>(
        `/api/servers/${data.server.id}/vote`,
        { method: 'POST' }
      );
      setData({
        ...data,
        server: { ...data.server, votes: res.votes },
      });
      setVoteFeedback({ type: 'ok', text: res.message });
    } catch (err) {
      setVoteFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Oy verilemedi.',
      });
    } finally {
      setVoting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090D] py-12">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
          <div className="h-72 rounded-xl bg-[#101218] animate-pulse" />
          <div className="h-48 rounded-xl bg-[#101218] animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#08090D] py-20 px-4">
        <div className="max-w-lg mx-auto rounded-xl bg-[#101218] border border-white/[0.08] p-8 text-center space-y-4">
          <h1 className="font-display text-2xl font-bold text-[#F5F2EB]">Sunucu Bulunamadı</h1>
          <p className="text-sm text-[#9A958C]">{error || 'İstenen sunucu kaydına ulaşılamadı.'}</p>
          <AppLink
            to="/sunucular"
            className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold cursor-pointer"
          >
            Sunucu Rehberine Dön
          </AppLink>
        </div>
      </div>
    );
  }

  const { server, related } = data;
  const categoryLink = getServerCategorySeoLink(server.server_type);
  const safeWeb = safeExternalUrl(server.website_url);
  const safeDiscord = safeExternalUrl(server.discord_url);
  const safeYoutube = safeExternalUrl(server.social_links?.youtube);
  const safeInstagram = safeExternalUrl(server.social_links?.instagram);

  return (
    <div className="min-h-screen bg-[#08090D] pb-20">
      {/* Large Cover Header */}
      <div className="relative h-72 sm:h-96 border-b border-white/[0.08] overflow-hidden">
        <ResilientImage
          src={server.cover_image}
          alt={`${server.name} (${server.server_type}) Metin2 private server kapak görseli`}
          fallbackTitle={server.name}
          eager={true}
          fetchPriority="high"
          width={1200}
          height={675}
          sizes="100vw"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#08090D] via-[#08090D]/65 to-[#08090D]/30" />

        <div className="absolute inset-0 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppLink
              to="/sunucular"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#08090D]/80 border border-white/[0.1] text-xs font-medium text-[#E8E6E1] hover:border-[#D4AF37] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Rehbere Dön</span>
            </AppLink>

            <nav
              aria-label="Sayfa yolu"
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#08090D]/75 border border-white/[0.08] text-[11px] text-[#B5AFA5]"
            >
              <AppLink
                to="/"
                className="hover:text-[#E8C966] transition-colors cursor-pointer"
              >
                Ana Sayfa
              </AppLink>
              <span aria-hidden="true">/</span>
              <AppLink
                to="/sunucular"
                className="hover:text-[#E8C966] transition-colors cursor-pointer"
              >
                Sunucular
              </AppLink>
              {categoryLink && (
                <>
                  <span aria-hidden="true">/</span>
                  <AppLink
                    to={categoryLink.path}
                    className="hover:text-[#E8C966] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {categoryLink.label}
                  </AppLink>
                </>
              )}
              <span aria-hidden="true">/</span>
              <span className="text-[#F5F2EB] font-medium truncate max-w-[180px]">
                {server.name}
              </span>
            </nav>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
            <div className="flex items-end gap-4">
              <ServerEmblem variant={server.logo_variant} size="lg" />
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#E8C966] mb-1">
                  {server.package_tier === 'premium' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#D4AF37] text-[#08090D] font-bold text-[11px]">
                      <Crown className="w-3 h-3" />
                      <span>Premium</span>
                    </span>
                  )}
                  {server.package_tier === 'featured' && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 font-semibold text-[11px]">
                      <Sparkles className="w-3 h-3" />
                      <span>Öne Çıkan</span>
                    </span>
                  )}
                  {categoryLink ? (
                    <AppLink
                      to={categoryLink.path}
                      className="hover:text-[#F4E3A1] underline decoration-[#D4AF37]/40 underline-offset-2 transition-colors"
                    >
                      {server.server_type}
                    </AppLink>
                  ) : (
                    <span>{server.server_type}</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{server.level_range} Seviye</span>
                  <span aria-hidden="true">·</span>
                  <span>{getStatusLabel(server.status)}</span>
                </div>
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#F5F2EB]">
                  {server.name}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleVote}
                disabled={voting}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-60"
              >
                <ThumbsUp className="w-4 h-4" />
                <span className="tabular-nums">
                  Oy Ver ({new Intl.NumberFormat('tr-TR').format(server.votes)})
                </span>
              </button>
              {safeWeb && (
                <a
                  href={safeWeb}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12151F] border border-white/[0.12] text-xs font-semibold text-[#F5F2EB] hover:border-[#D4AF37] transition-colors"
                >
                  <span>Web Sitesi</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              {safeDiscord && (
                <a
                  href={safeDiscord}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#12151F] border border-white/[0.12] text-xs font-semibold text-[#F5F2EB] hover:border-[#D4AF37] transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Discord</span>
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 space-y-12">
        {voteFeedback && (
          <div
            className={`rounded-lg px-4 py-3 text-sm border ${
              voteFeedback.type === 'ok'
                ? 'bg-emerald-950/30 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
            }`}
          >
            {voteFeedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left: Description & Gallery */}
          <div className="lg:col-span-2 space-y-8">
            <section className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 sm:p-8 space-y-4">
              <h2 className="font-display text-xl font-bold text-[#F5F2EB]">Sunucu Tanıtımı</h2>
              <p className="text-sm sm:text-base text-[#D1CCC2] leading-relaxed">
                {server.short_description}
              </p>
              <div className="pt-4 border-t border-white/[0.06] text-sm text-[#A8A298] leading-relaxed whitespace-pre-line">
                {server.description}
              </div>
            </section>

            {/* Screenshots */}
            {server.screenshots.length > 0 && (
              <section className="space-y-4">
                <h2 className="font-display text-xl font-bold text-[#F5F2EB]">
                  Ekran Görüntüleri ve Tanıtım Görselleri
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {server.screenshots.map((imgUrl, index) => (
                    <button
                      key={`${imgUrl}-${index}`}
                      type="button"
                      onClick={() => setLightboxSrc(imgUrl)}
                      className="aspect-video rounded-xl overflow-hidden border border-white/[0.08] hover:border-[#D4AF37]/60 transition-colors cursor-pointer bg-[#101218]"
                    >
                      <ResilientImage
                        src={imgUrl}
                        alt={`${server.name} (${server.server_type}) tanıtım ekran görüntüsü ${index + 1}`}
                        fallbackTitle={server.name}
                        width={800}
                        height={450}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          {/* Right: Countdown, Rates, Links */}
          <aside className="space-y-6">
            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-4">
              <div className="flex items-center justify-between text-xs text-[#9A958C]">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>Açılış Tarihi</span>
                </span>
                <span className="tabular-nums text-[#E8E6E1]">
                  {formatDateTr(server.opening_date)}
                </span>
              </div>
              <Countdown targetDate={server.opening_date} />
            </div>

            <div className="rounded-xl bg-[#101218] border border-white/[0.08] p-6 space-y-4">
              <h2 className="font-display text-base font-bold text-[#F5F2EB]">
                Sunucu Oranları ve Bilgiler
              </h2>
              <dl className="space-y-3 text-sm">
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <dt className="text-[#9A958C]">Tür</dt>
                  <dd className="font-medium text-[#F5F2EB]">
                    {categoryLink ? (
                      <AppLink
                        to={categoryLink.path}
                        className="text-[#E8C966] hover:text-[#F4E3A1] transition-colors"
                      >
                        {server.server_type}
                      </AppLink>
                    ) : (
                      server.server_type
                    )}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <dt className="text-[#9A958C]">Seviye Aralığı</dt>
                  <dd className="font-mono-tabular text-[#E8C966]">{server.level_range}</dd>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <dt className="text-[#9A958C]">EXP Oranı</dt>
                  <dd className="font-mono-tabular text-[#F5F2EB]">{server.rates?.exp || '%100'}</dd>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <dt className="text-[#9A958C]">Eşya Drop</dt>
                  <dd className="font-mono-tabular text-[#F5F2EB]">{server.rates?.drop || '%100'}</dd>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-white/[0.06]">
                  <dt className="text-[#9A958C]">Yang Drop</dt>
                  <dd className="font-mono-tabular text-[#F5F2EB]">{server.rates?.yang || '%100'}</dd>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <dt className="inline-flex items-center gap-1.5 text-[#9A958C]">
                    <Eye className="w-3.5 h-3.5" />
                    <span>İnceleme</span>
                  </dt>
                  <dd className="font-mono-tabular text-[#F5F2EB]">
                    {new Intl.NumberFormat('tr-TR').format(server.detail_views)}
                  </dd>
                </div>
              </dl>

              {(safeYoutube || safeInstagram) && (
                <div className="pt-4 border-t border-white/[0.06] flex flex-wrap gap-2">
                  {safeYoutube && (
                    <a
                      href={safeYoutube}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:text-[#E8C966]"
                    >
                      YouTube
                    </a>
                  )}
                  {safeInstagram && (
                    <a
                      href={safeInstagram}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs text-[#D1CCC2] hover:text-[#E8C966]"
                    >
                      Instagram
                    </a>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Related Servers */}
        {related.length > 0 && (
          <section className="pt-8 border-t border-white/[0.07]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
              <h2 className="font-display text-2xl font-bold text-[#F5F2EB]">
                Benzer {server.server_type} Sunucuları
              </h2>
              {categoryLink && (
                <AppLink
                  to={categoryLink.path}
                  className="text-xs sm:text-sm font-medium text-[#E8C966] hover:text-[#F4E3A1] transition-colors whitespace-nowrap"
                >
                  Tüm {server.server_type} Serverleri Gör
                </AppLink>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {related.map((item) => (
                <ServerCard key={item.id} server={item} />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Lightbox Modal */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            aria-label="Görseli kapat"
            className="absolute top-5 right-5 p-2 rounded-lg bg-[#101218] text-white border border-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="max-w-5xl w-full" onClick={(e) => e.stopPropagation()}>
            <ResilientImage
              src={lightboxSrc}
              alt={`${server.name} (${server.server_type}) büyük tanıtım ekran görüntüsü`}
              width={1280}
              height={720}
              className="w-full max-h-[85vh] object-contain rounded-xl"
            />
          </div>
        </div>
      )}
    </div>
  );
}
