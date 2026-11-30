import { ArrowRight, ExternalLink, X } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, safeExternalUrl } from '../lib/api.ts';
import type { AdPlacement } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';

interface ResolvedPlacement {
  title: string;
  subtitle: string;
  imageUrl: string;
  targetUrl: string | null;
  campaignId: number | null;
  slotKey: string;
  cooldownHours: number;
}

export function resolvePlacementDisplay(placement: AdPlacement | null | undefined): ResolvedPlacement | null {
  if (!placement || !placement.is_active || placement.status !== 'active') return null;

  const title = placement.title || placement.campaign_title || placement.campaign_server_name || 'Sponsorlu Tanıtım';
  const subtitle = placement.subtitle || placement.campaign_subtitle || '';
  const imageUrl = placement.image_url || placement.campaign_image || '';
  const targetUrl = safeExternalUrl(placement.target_url || placement.campaign_target_url || '');

  if (!imageUrl && !title) return null;

  return {
    title,
    subtitle,
    imageUrl,
    targetUrl,
    campaignId: placement.campaign_id ?? null,
    slotKey: placement.slot_key,
    cooldownHours: Math.max(1, Number(placement.popup_cooldown_hours || 12)),
  };
}

function usePlacementViewportImpression(
  ref: RefObject<HTMLElement | null>,
  resolved: ResolvedPlacement | null,
  deviceType: 'desktop' | 'mobile'
) {
  const trackedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!resolved || !resolved.campaignId) return;
    const key = `${resolved.slotKey}:${resolved.campaignId}:${deviceType}`;
    if (trackedRef.current === key) return;
    const node = ref.current;
    if (!node) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible && trackedRef.current !== key) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (trackedRef.current === key) return;
            trackedRef.current = key;
            apiRequest('/api/analytics/ad-event', {
              method: 'POST',
              body: JSON.stringify({
                campaign_id: resolved.campaignId,
                event_type: 'impression',
                device_type: deviceType,
                placement_slot: resolved.slotKey,
              }),
            }).catch(() => {});
          }, 400);
        } else if (!visible && timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.4 }
    );

    observer.observe(node);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [ref, resolved, deviceType]);
}

function recordPlacementClick(resolved: ResolvedPlacement, deviceType: 'desktop' | 'mobile') {
  if (!resolved.campaignId) return;
  apiRequest('/api/analytics/ad-event', {
    method: 'POST',
    body: JSON.stringify({
      campaign_id: resolved.campaignId,
      event_type: 'click',
      device_type: deviceType,
      placement_slot: resolved.slotKey,
    }),
  }).catch(() => {});
}

function PlacementLinkWrapper({
  resolved,
  deviceType,
  className,
  onAfterClick,
  children,
}: {
  resolved: ResolvedPlacement;
  deviceType: 'desktop' | 'mobile';
  className: string;
  onAfterClick?: () => void;
  children: React.ReactNode;
}) {
  const { navigate } = useRouter();
  const target = resolved.targetUrl;

  if (!target) {
    return <div className={className}>{children}</div>;
  }

  if (target.startsWith('/')) {
    return (
      <button
        type="button"
        onClick={() => {
          recordPlacementClick(resolved, deviceType);
          onAfterClick?.();
          navigate(target);
        }}
        className={`text-left w-full cursor-pointer ${className}`}
      >
        {children}
      </button>
    );
  }

  return (
    <a
      href={target}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => {
        recordPlacementClick(resolved, deviceType);
        onAfterClick?.();
      }}
      className={className}
    >
      {children}
    </a>
  );
}

export function DesktopSideRailAd({
  placement,
  side,
}: {
  placement: AdPlacement | null | undefined;
  side: 'left' | 'right';
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resolved = resolvePlacementDisplay(placement);
  usePlacementViewportImpression(containerRef, resolved, 'desktop');

  if (!resolved) return null;

  return (
    <aside
      ref={containerRef}
      aria-label={side === 'left' ? 'Sol Masaüstü Reklam Alanı' : 'Sağ Masaüstü Reklam Alanı'}
      className="hidden 2xl:block w-[168px] shrink-0 py-6"
    >
      <div className="sticky top-24">
        <PlacementLinkWrapper
          resolved={resolved}
          deviceType="desktop"
          className="group block rounded-xl overflow-hidden border border-[#D4AF37]/30 bg-[#101218] hover:border-[#D4AF37]/75 transition-colors"
        >
          <div className="relative h-[420px] w-full bg-[#0B0D13]">
            {resolved.imageUrl && (
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#08090D] via-[#08090D]/25 to-transparent" />
            <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#08090D]/80 border border-[#D4AF37]/40 text-[10px] font-medium text-[#E8C966]">
              Sponsorlu
            </div>
            <div className="absolute inset-x-0 bottom-0 p-3 space-y-1.5">
              <div className="font-display text-sm font-bold text-[#F5F2EB] line-clamp-2 group-hover:text-[#E8C966] transition-colors">
                {resolved.title}
              </div>
              {resolved.subtitle && (
                <div className="text-[11px] text-[#C6C0B5] line-clamp-2">{resolved.subtitle}</div>
              )}
              {resolved.targetUrl && (
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E8C966] pt-1">
                  <span>Ziyaret Et</span>
                  <ExternalLink className="w-3 h-3" />
                </div>
              )}
            </div>
          </div>
        </PlacementLinkWrapper>
      </div>
    </aside>
  );
}

export function TopPlacementBanner({
  desktopPlacement,
  mobilePlacement,
}: {
  desktopPlacement: AdPlacement | null | undefined;
  mobilePlacement: AdPlacement | null | undefined;
}) {
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const mobileRef = useRef<HTMLDivElement | null>(null);
  const resolvedDesktop = resolvePlacementDisplay(desktopPlacement);
  const resolvedMobile = resolvePlacementDisplay(mobilePlacement);

  usePlacementViewportImpression(desktopRef, resolvedDesktop, 'desktop');
  usePlacementViewportImpression(mobileRef, resolvedMobile, 'mobile');

  if (!resolvedDesktop && !resolvedMobile) return null;

  return (
    <div className="bg-[#0B0D13] border-b border-white/[0.06]">
      {resolvedDesktop && (
        <div ref={desktopRef} className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5">
          <PlacementLinkWrapper
            resolved={resolvedDesktop}
            deviceType="desktop"
            className="group relative flex items-center justify-between gap-4 rounded-xl overflow-hidden border border-[#D4AF37]/30 bg-[#101218] hover:border-[#D4AF37]/75 transition-colors px-4 py-2.5"
          >
            <div className="flex items-center gap-4 min-w-0">
              {resolvedDesktop.imageUrl && (
                <div className="w-40 h-14 rounded-lg overflow-hidden shrink-0 border border-white/[0.08]">
                  <ResilientImage
                    src={resolvedDesktop.imageUrl}
                    alt={resolvedDesktop.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#E8C966]">
                  Sponsorlu Üst Alan
                </div>
                <div className="font-display text-sm font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
                  {resolvedDesktop.title}
                </div>
                {resolvedDesktop.subtitle && (
                  <div className="text-xs text-[#9A958C] truncate">{resolvedDesktop.subtitle}</div>
                )}
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0 group-hover:bg-[#E8C966] transition-colors">
              <span>İncele</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </PlacementLinkWrapper>
        </div>
      )}

      {resolvedMobile && (
        <div ref={mobileRef} className="md:hidden px-4 py-2.5">
          <PlacementLinkWrapper
            resolved={resolvedMobile}
            deviceType="mobile"
            className="group flex items-center justify-between gap-3 rounded-xl overflow-hidden border border-[#D4AF37]/30 bg-[#101218] p-2.5"
          >
            <div className="flex items-center gap-3 min-w-0">
              {resolvedMobile.imageUrl && (
                <div className="w-16 h-12 rounded-lg overflow-hidden shrink-0 border border-white/[0.08]">
                  <ResilientImage
                    src={resolvedMobile.imageUrl}
                    alt={resolvedMobile.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-[#E8C966]">Sponsorlu</div>
                <div className="font-display text-xs font-bold text-[#F5F2EB] truncate">
                  {resolvedMobile.title}
                </div>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-[11px] font-semibold shrink-0">
              Aç
            </span>
          </PlacementLinkWrapper>
        </div>
      )}
    </div>
  );
}

export function MobileInlineAd({
  placement,
}: {
  placement: AdPlacement | null | undefined;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const resolved = resolvePlacementDisplay(placement);
  usePlacementViewportImpression(ref, resolved, 'mobile');

  if (!resolved) return null;

  return (
    <div ref={ref} className="md:hidden my-6">
      <PlacementLinkWrapper
        resolved={resolved}
        deviceType="mobile"
        className="group block rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218]"
      >
        {resolved.imageUrl && (
          <div className="relative h-36 w-full">
            <ResilientImage
              src={resolved.imageUrl}
              alt={resolved.title}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#08090D]/90 via-[#08090D]/30 to-transparent" />
            <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#08090D]/80 text-[10px] font-semibold text-[#E8C966]">
              Sponsorlu
            </span>
          </div>
        )}
        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-[#F5F2EB] truncate">
              {resolved.title}
            </div>
            {resolved.subtitle && (
              <div className="text-xs text-[#9A958C] line-clamp-1 mt-0.5">{resolved.subtitle}</div>
            )}
          </div>
          <span className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0">
            Ziyaret Et
          </span>
        </div>
      </PlacementLinkWrapper>
    </div>
  );
}

export function AdPopupModal({
  desktopPlacement,
  mobilePlacement,
}: {
  desktopPlacement: AdPlacement | null | undefined;
  mobilePlacement: AdPlacement | null | undefined;
}) {
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [open, setOpen] = useState(false);
  const modalCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const activePlacement = isMobileViewport ? mobilePlacement : desktopPlacement;
  const resolved = resolvePlacementDisplay(activePlacement);
  const deviceType: 'desktop' | 'mobile' = isMobileViewport ? 'mobile' : 'desktop';

  useEffect(() => {
    if (!resolved) {
      setOpen(false);
      return;
    }

    const storageKey = `sr_popup_dismissed_${resolved.slotKey}`;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const dismissedAt = Number(raw);
        const cooldownMs = resolved.cooldownHours * 3600 * 1000;
        if (Number.isFinite(dismissedAt) && Date.now() - dismissedAt < cooldownMs) {
          setOpen(false);
          return;
        }
      }
    } catch {
      // Ignore storage access restriction
    }

    const timer = setTimeout(() => {
      setOpen(true);
    }, 900);

    return () => clearTimeout(timer);
  }, [resolved?.slotKey, resolved?.cooldownHours, Boolean(resolved)]);

  useEffect(() => {
    if (!open || !resolved) return;
    if (resolved.campaignId) {
      apiRequest('/api/analytics/ad-event', {
        method: 'POST',
        body: JSON.stringify({
          campaign_id: resolved.campaignId,
          event_type: 'impression',
          device_type: deviceType,
          placement_slot: resolved.slotKey,
        }),
      }).catch(() => {});
    }

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open]);

  const handleDismiss = () => {
    setOpen(false);
    if (resolved) {
      try {
        window.localStorage.setItem(`sr_popup_dismissed_${resolved.slotKey}`, String(Date.now()));
      } catch {
        // ignore
      }
    }
  };

  if (!open || !resolved) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sponsorlu Duyuru"
      onClick={(e) => {
        if (modalCardRef.current && !modalCardRef.current.contains(e.target as Node)) {
          handleDismiss();
        }
      }}
    >
      <div
        ref={modalCardRef}
        className={`relative w-full rounded-2xl overflow-hidden border border-[#D4AF37]/45 bg-[#101218] shadow-2xl ${
          isMobileViewport ? 'max-w-sm' : 'max-w-xl'
        }`}
      >
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Reklamı Kapat"
          className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-[#08090D]/85 border border-white/15 text-[#E8E6E1] hover:text-[#E8C966] flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <PlacementLinkWrapper
          resolved={resolved}
          deviceType={deviceType}
          onAfterClick={handleDismiss}
          className="block group"
        >
          {resolved.imageUrl && (
            <div className={`relative w-full bg-[#08090D] ${isMobileViewport ? 'h-48' : 'h-64'}`}>
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#101218] via-transparent to-transparent" />
              <span className="absolute top-3 left-3 px-2.5 py-1 rounded bg-[#08090D]/80 border border-[#D4AF37]/30 text-[11px] font-medium text-[#E8C966]">
                Sponsorlu Duyuru
              </span>
            </div>
          )}

          <div className="p-5 sm:p-6 space-y-3">
            <h3 className="font-display text-lg sm:text-xl font-bold text-[#F5F2EB] group-hover:text-[#E8C966] transition-colors">
              {resolved.title}
            </h3>
            {resolved.subtitle && (
              <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">{resolved.subtitle}</p>
            )}
            <div className="flex items-center justify-between pt-2">
              <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold group-hover:bg-[#E8C966] transition-colors">
                <span>Sunucuyu Ziyaret Et</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
              <span className="text-[11px] text-[#7D786F]">Kapatmak için ESC veya ×</span>
            </div>
          </div>
        </PlacementLinkWrapper>
      </div>
    </div>
  );
}
