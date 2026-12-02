import { ArrowUpRight, Calendar, Crown, ExternalLink, MessageSquare, Sparkles } from 'lucide-react';
import { useRouter } from '../context/RouterContext.tsx';
import { formatDateTr, getStatusLabel, safeExternalUrl } from '../lib/api.ts';
import type { ServerItem, ServerPackageTier } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';
import { ServerEmblem } from './ServerEmblem.tsx';

interface ServerCardProps {
  server: ServerItem;
  highlightMode?: boolean;
}

export function ServerCard({ server, highlightMode = false }: ServerCardProps) {
  const { navigate } = useRouter();
  const safeWeb = safeExternalUrl(server.website_url);
  const safeDiscord = safeExternalUrl(server.discord_url);

  const tier: ServerPackageTier =
    server.package_tier ??
    (server.is_sponsored ? 'premium' : server.is_featured ? 'featured' : 'none');

  const isPremium = tier === 'premium';
  const isFeatured = tier === 'featured' || (tier === 'none' && highlightMode);

  const statusColor =
    server.status === 'online'
      ? 'text-emerald-400'
      : server.status === 'upcoming'
        ? 'text-[#E8C966]'
        : 'text-rose-400';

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
          alt={`${server.name} kapak görseli`}
          fallbackTitle={server.name}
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

        <div className="mt-auto pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs text-[#9A958C]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Calendar className="w-3.5 h-3.5 text-[#D4AF37]/80 shrink-0" />
            <span className="truncate tabular-nums">{formatDateTr(server.opening_date)}</span>
          </div>
          {server.is_demo && (
            <span className="text-[11px] text-[#7D786F] shrink-0">Örnek Vitrin</span>
          )}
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
