import {
  ArrowUpRight,
  Calendar,
  Crown,
  ExternalLink,
  Eye,
  MessageSquare,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import { useRouter } from '../context/RouterContext.tsx';
import { formatDateTr, getStatusLabel, safeExternalUrl } from '../lib/api.ts';
import type { ServerItem, ServerPackageTier } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';
import { ServerEmblem } from './ServerEmblem.tsx';

function formatCount(value: number | undefined | null): string {
  return new Intl.NumberFormat('tr-TR').format(Math.max(0, Math.round(Number(value) || 0)));
}

interface ServerCardProps {
  server: ServerItem;
  highlightMode?: boolean;
  layout?: 'grid' | 'strip';
}

export function ServerCard({
  server,
  highlightMode = false,
  layout = 'grid',
}: ServerCardProps) {
  const { navigate } = useRouter();
  const safeWeb = safeExternalUrl(server.website_url);
  const safeDiscord = safeExternalUrl(server.discord_url);

  const tier: ServerPackageTier =
    server.package_tier ??
    (server.is_sponsored ? 'premium' : server.is_featured ? 'featured' : 'none');

  const isPremium = tier === 'premium';
  const isFeatured = tier === 'featured' || (tier === 'none' && highlightMode);
  const isStandard = tier === 'none' && !isFeatured && Boolean(server.has_standard_package);

  const statusColor =
    server.status === 'online'
      ? 'text-emerald-400'
      : server.status === 'upcoming'
        ? 'text-[#E8C966]'
        : 'text-rose-400';

  if (layout === 'strip') {
    const stripClass = isPremium
      ? 'border-[#D4AF37]/55 bg-gradient-to-r from-[#17130C] via-[#11131B] to-[#101218] hover:border-[#D4AF37]/85 shadow-[0_6px_28px_rgba(212,175,55,0.09)]'
      : isFeatured
        ? 'border-amber-500/35 bg-[#11141E] hover:border-amber-400/65 shadow-[0_4px_18px_rgba(245,158,11,0.05)]'
        : 'border-white/[0.08] bg-[#101218] hover:border-white/20';

    return (
      <article
        className={`group relative w-full flex flex-col rounded-xl overflow-hidden border transition-all duration-200 ${stripClass}`}
      >
        {isPremium && (
          <div className="h-[2px] w-full bg-gradient-to-r from-[#9C7A1F]/70 via-[#E8C966]/90 to-[#9C7A1F]/70" />
        )}
        {!isPremium && isFeatured && (
          <div className="h-px w-full bg-gradient-to-r from-amber-600/40 via-amber-400/70 to-amber-600/40" />
        )}

        <div className="flex flex-col md:flex-row items-stretch">
          {/* Left Cover Visual */}
          <div
            role="button"
            tabIndex={0}
            aria-label={`${server.name} detaylarını incele`}
            onClick={() => navigate(`/sunucular/${server.slug}`)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate(`/sunucular/${server.slug}`);
              }
            }}
            className={`relative w-full aspect-[16/9] max-h-[210px] md:max-h-none md:aspect-auto md:w-[264px] lg:w-[300px] shrink-0 overflow-hidden bg-[#0B0D13] cursor-pointer ${
              isPremium ? 'md:min-h-[192px]' : 'md:min-h-[176px]'
            }`}
          >
            <ResilientImage
              src={server.cover_image}
              alt={`${server.name} (${server.server_type}) Metin2 private server kapak görseli`}
              fallbackTitle={server.name}
              width={600}
              height={338}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#08090D]/80 via-[#08090D]/20 to-black/25" />

            {/* Tier Label */}
            <div className="absolute top-3 left-3">
              {isPremium ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-[11px] font-bold tracking-wide shadow">
                  <Crown className="w-3 h-3" />
                  <span>Premium</span>
                </span>
              ) : isFeatured ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0B0D13]/90 border border-amber-400/45 text-[11px] font-semibold tracking-wide text-amber-300">
                  <Sparkles className="w-3 h-3" />
                  <span>Öne Çıkan</span>
                </span>
              ) : isStandard ? (
                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#0B0D13]/90 border border-white/20 text-[11px] font-medium text-[#E8E6E1]">
                  Standart
                </span>
              ) : (
                <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#0B0D13]/85 border border-white/10 text-[11px] font-medium text-[#A8A298]">
                  Ücretsiz
                </span>
              )}
            </div>
          </div>

          {/* Center Server Details */}
          <div className="flex-1 min-w-0 p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-2.5 min-w-0">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <ServerEmblem variant={server.logo_variant} size="md" />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => navigate(`/sunucular/${server.slug}`)}
                    className="text-left w-full cursor-pointer"
                  >
                    <h3
                      className={`font-display text-lg sm:text-xl font-bold truncate transition-colors ${
                        isPremium
                          ? 'text-[#F8F3E3] group-hover:text-[#F4E3A1]'
                          : 'text-[#F5F2EB] group-hover:text-[#E8C966]'
                      }`}
                    >
                      {server.name}
                    </h3>
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#B5AFA5]">
                    <span className="font-medium text-[#E2DDD3]">{server.server_type}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{server.level_range}</span>
                    <span aria-hidden="true">·</span>
                    <span className={statusColor}>{getStatusLabel(server.status)}</span>
                  </div>
                </div>
              </div>

              <span
                title="Gösterim sayısı"
                aria-label={`${formatCount(server.detail_views)} gösterim`}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.03] border border-white/[0.06] text-[11px] font-mono-tabular text-[#9A958C] shrink-0"
              >
                <Eye className="w-3.5 h-3.5 text-[#9A958C]/85 shrink-0" />
                <span>{formatCount(server.detail_views)}</span>
              </span>
            </div>

            <p className="text-sm text-[#A8A298] leading-relaxed line-clamp-2">
              {server.short_description}
            </p>

            <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs text-[#9A958C]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <Calendar className="w-3.5 h-3.5 text-[#D4AF37]/80 shrink-0" />
                  <span className="tabular-nums truncate">{formatDateTr(server.opening_date)}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="hidden sm:inline text-white/20"
                >
                  ·
                </span>
                <span className="hidden sm:inline tabular-nums text-[#8E897F]">
                  EXP {server.rates?.exp || '%100'} · Drop {server.rates?.drop || '%100'} · Yang{' '}
                  {server.rates?.yang || '%100'}
                </span>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="inline-flex items-center gap-1.5 tabular-nums text-[#C9C3B8]">
                  <ThumbsUp className="w-3.5 h-3.5 text-[#D4AF37]/80 shrink-0" />
                  <span>{formatCount(server.votes)} Oy</span>
                </span>
                {server.is_demo && (
                  <span className="text-[11px] text-[#7D786F]">Örnek Vitrin</span>
                )}
              </div>
            </div>
          </div>

          {/* Right Action Column */}
          <div className="md:w-[196px] lg:w-[216px] shrink-0 p-4 sm:p-5 border-t md:border-t-0 md:border-l border-white/[0.06] bg-[#0B0D13]/50 flex flex-row md:flex-col items-center md:items-stretch justify-between md:justify-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate(`/sunucular/${server.slug}`)}
              className={`flex-1 md:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap ${
                isPremium
                  ? 'bg-[#D4AF37] text-[#08090D] font-bold hover:bg-[#E8C966]'
                  : 'bg-[#D4AF37] text-[#08090D] font-semibold hover:bg-[#E8C966]'
              }`}
            >
              <span>Detayları İncele</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>

            {(safeWeb || safeDiscord) && (
              <div className="flex items-center gap-2 shrink-0">
                {safeWeb && (
                  <a
                    href={safeWeb}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Resmi Web Sitesi"
                    aria-label={`${server.name} Web Sitesi`}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#161A24] border border-white/[0.08] text-xs font-medium text-[#D1CCC2] hover:text-[#E8C966] hover:border-[#D4AF37]/40 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden md:inline">Site</span>
                  </a>
                )}

                {safeDiscord && (
                  <a
                    href={safeDiscord}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Discord Sunucusu"
                    aria-label={`${server.name} Discord`}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#161A24] border border-white/[0.08] text-xs font-medium text-[#D1CCC2] hover:text-[#E8C966] hover:border-[#D4AF37]/40 transition-colors whitespace-nowrap"
                  >
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden md:inline">Discord</span>
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }

  const articleClass = isPremium
    ? 'border-[#D4AF37]/80 bg-gradient-to-b from-[#17140D] to-[#101218] hover:border-[#F4E3A1] shadow-[0_8px_32px_rgba(212,175,55,0.14)]'
    : isFeatured
      ? 'border-amber-500/45 bg-[#12151E] hover:border-amber-400/75 shadow-[0_4px_20px_rgba(245,158,11,0.08)]'
      : 'border-white/[0.08] bg-[#101218] hover:border-white/20';

  return (
    <article
      className={`group relative flex flex-col rounded-xl overflow-hidden border transition-all duration-200 hover:-translate-y-0.5 ${articleClass}`}
    >
      {isPremium && (
        <div className="h-1 w-full bg-gradient-to-r from-[#B8860B] via-[#F4E3A1] to-[#D4AF37]" />
      )}
      {!isPremium && isFeatured && (
        <div className="h-0.5 w-full bg-gradient-to-r from-amber-600/60 via-amber-400/80 to-amber-600/60" />
      )}

      {/* 16:9 Cover */}
      <div
        className="relative aspect-video w-full overflow-hidden bg-[#0B0D13] cursor-pointer"
        onClick={() => navigate(`/sunucular/${server.slug}`)}
      >
        <ResilientImage
          src={server.cover_image}
          alt={`${server.name} (${server.server_type}) Metin2 private server kapak görseli`}
          fallbackTitle={server.name}
          width={640}
          height={360}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <div
          className={`absolute inset-0 bg-gradient-to-t ${
            isPremium ? 'from-[#17140D] via-[#101218]/35' : 'from-[#101218] via-[#101218]/35'
          } to-transparent`}
        />

        {isPremium && (
          <div className="absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#D4AF37] text-[#08090D] text-[11px] font-bold tracking-wide shadow-md">
            <Crown className="w-3 h-3" />
            <span>Premium</span>
          </div>
        )}
        {!isPremium && isFeatured && (
          <div className="absolute top-3 right-3 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#08090D]/90 border border-amber-400/50 text-[11px] font-semibold tracking-wide text-amber-300">
            <Sparkles className="w-3 h-3" />
            <span>Öne Çıkan</span>
          </div>
        )}

        <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
          <ServerEmblem variant={server.logo_variant} size="md" />
          <div className="min-w-0 flex-1">
            <h3
              className={`font-display text-lg font-bold truncate transition-colors ${
                isPremium
                  ? 'text-[#F8F3E3] group-hover:text-[#F4E3A1]'
                  : 'text-[#F5F2EB] group-hover:text-[#E8C966]'
              }`}
            >
              {server.name}
            </h3>
            <div className="flex items-center gap-2 text-xs text-[#B5AFA5] truncate">
              <span>{server.server_type}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{server.level_range}</span>
              <span aria-hidden="true">·</span>
              <span className={statusColor}>{getStatusLabel(server.status)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex flex-col flex-1 p-5 pt-4">
        <p className="text-sm text-[#A8A298] leading-relaxed line-clamp-2 mb-4">
          {server.short_description}
        </p>

        <div className="mt-auto pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs text-[#9A958C]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Calendar className="w-3.5 h-3.5 text-[#D4AF37]/80 shrink-0" />
              <span className="truncate tabular-nums">{formatDateTr(server.opening_date)}</span>
            </span>
            {server.is_demo && (
              <span className="text-[11px] text-[#7D786F] shrink-0">Örnek Vitrin</span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="inline-flex items-center gap-1.5 tabular-nums text-[#C9C3B8]">
              <ThumbsUp className="w-3.5 h-3.5 text-[#D4AF37]/80 shrink-0" />
              <span>{formatCount(server.votes)} Oy</span>
            </span>
            <span
              title="Gösterim sayısı"
              aria-label={`${formatCount(server.detail_views)} gösterim`}
              className="inline-flex items-center gap-1.5 font-mono-tabular text-[#9A958C]"
            >
              <Eye className="w-3.5 h-3.5 text-[#9A958C]/85 shrink-0" />
              <span>{formatCount(server.detail_views)}</span>
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(`/sunucular/${server.slug}`)}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-xs transition-all cursor-pointer whitespace-nowrap ${
              isPremium
                ? 'bg-gradient-to-r from-[#D4AF37] to-[#E8C966] text-[#08090D] font-bold hover:brightness-105'
                : 'bg-[#D4AF37] text-[#08090D] font-semibold hover:bg-[#E8C966]'
            }`}
          >
            <span>Detayları İncele</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>

          {safeWeb && (
            <a
              href={safeWeb}
              target="_blank"
              rel="noopener noreferrer"
              title="Resmi Web Sitesi"
              aria-label={`${server.name} Web Sitesi`}
              className="p-2.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-[#D1CCC2] hover:text-[#E8C966] hover:border-[#D4AF37]/40 transition-colors shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          )}

          {safeDiscord && (
            <a
              href={safeDiscord}
              target="_blank"
              rel="noopener noreferrer"
              title="Discord Sunucusu"
              aria-label={`${server.name} Discord`}
              className="p-2.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-[#D1CCC2] hover:text-[#E8C966] hover:border-[#D4AF37]/40 transition-colors shrink-0"
            >
              <MessageSquare className="w-4 h-4" />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
