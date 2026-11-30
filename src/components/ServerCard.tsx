import { ArrowUpRight, Calendar, ExternalLink, MessageSquare } from 'lucide-react';
import { useRouter } from '../context/RouterContext.tsx';
import { formatDateTr, getStatusLabel, safeExternalUrl } from '../lib/api.ts';
import type { ServerItem } from '../types/index.ts';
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

  const statusColor =
    server.status === 'online'
      ? 'text-emerald-400'
      : server.status === 'upcoming'
        ? 'text-[#E8C966]'
        : 'text-rose-400';

  return (
    <article
      className={`group relative flex flex-col bg-[#101218] rounded-xl overflow-hidden border transition-all duration-200 hover:-translate-y-0.5 ${
        server.is_sponsored || highlightMode
          ? 'border-[#D4AF37]/45 hover:border-[#D4AF37]/75'
          : 'border-white/[0.08] hover:border-white/20'
      }`}
    >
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
        <div className="absolute inset-0 bg-gradient-to-t from-[#101218] via-[#101218]/35 to-transparent" />

        {/* Quiet top-right editorial marker only when sponsored or featured (no pill sandwiches) */}
        {(server.is_sponsored || server.is_featured) && (
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[11px] font-medium tracking-wide text-[#E8C966]">
            {server.is_sponsored ? 'Sponsorlu' : 'Öne Çıkan'}
          </div>
        )}

        <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
          <ServerEmblem variant={server.logo_variant} size="md" />
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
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
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#D4AF37] text-[#08090D] font-semibold text-xs hover:bg-[#E8C966] transition-colors cursor-pointer whitespace-nowrap"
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
