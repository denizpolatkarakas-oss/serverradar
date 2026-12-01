import { ArrowRight, ExternalLink, Megaphone, X } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { AD_SLOT_CONFIGS } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import { apiRequest, parseTimestampUtcMs, safeExternalUrl } from '../lib/api.ts';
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
  versionKey: string;
}

function buildPlacementVersionKey(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function resolvePlacementDisplay(
  placement: AdPlacement | null | undefined
): ResolvedPlacement | null {
  if (!placement || !placement.is_active || placement.status !== 'active') return null;

  const nowMs = Date.now();
  const startsAtMs = parseTimestampUtcMs(placement.starts_at);
  if (startsAtMs !== null && startsAtMs > nowMs) return null;
  const endsAtMs = parseTimestampUtcMs(placement.ends_at);
  if (endsAtMs !== null && endsAtMs <= nowMs) return null;

  const title = (
    placement.title ||
    placement.campaign_title ||
    placement.campaign_server_name ||
    ''
  ).trim();
  const subtitle = (placement.subtitle || placement.campaign_subtitle || '').trim();
  const imageUrl = (placement.image_url || placement.campaign_image || '').trim();
  const targetUrl = safeExternalUrl(placement.target_url || placement.campaign_target_url || '');

  if (!imageUrl && !title) return null;

  const versionKey = buildPlacementVersionKey(
    [
      placement.updated_at || '',
      placement.campaign_id ?? '',
      imageUrl,
      title,
      placement.starts_at || '',
      placement.ends_at || '',
    ].join('|')
  );

  return {
    title: title || 'Sponsorlu Tanıtım',
    subtitle,
    imageUrl,
    targetUrl,
    campaignId: placement.campaign_id ?? null,
    slotKey: placement.slot_key,
    cooldownHours: Math.max(1, Number(placement.popup_cooldown_hours || 12)),
    versionKey,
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
  const { navigate } = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resolved = resolvePlacementDisplay(placement);
  const slotConfig = AD_SLOT_CONFIGS[side === 'left' ? 'desktop_left' : 'desktop_right'];
  usePlacementViewportImpression(containerRef, resolved, 'desktop');

  if (!resolved) {
    return (
      <aside
        aria-label={side === 'left' ? 'Sol Reklam Alanı' : 'Sağ Reklam Alanı'}
        className={slotConfig.desktopRailClass}
      >
        <div className="sticky top-24">
          <button
            type="button"
            onClick={() => navigate('/reklam')}
            className={`group w-full ${slotConfig.emptyDesktopClass} rounded-xl border border-dashed border-[#D4AF37]/25 bg-[#101218]/65 hover:border-[#D4AF37]/60 hover:bg-[#101218] transition-all p-4 flex flex-col items-center justify-center text-center gap-3 cursor-pointer`}
          >
            <div className="w-10 h-10 rounded-full bg-[#D4AF37]/10 border border-[#D4AF37]/25 flex items-center justify-center text-[#E8C966]">
              <Megaphone className="w-4 h-4" />
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E8C966]">
                {slotConfig.shortLabel}
              </div>
              <p className="text-xs text-[#9A958C] leading-relaxed">
                Dikey vitrin reklam alanı. Masaüstü ve mobilde görünür.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#161A24] border border-white/[0.08] text-[11px] font-semibold text-[#F5F2EB] group-hover:border-[#D4AF37]/50 group-hover:text-[#E8C966] transition-colors">
              <span>Reklam Ver</span>
              <ArrowRight className="w-3 h-3" />
            </span>
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside
      ref={containerRef}
      aria-label={side === 'left' ? 'Sol Reklam Alanı' : 'Sağ Reklam Alanı'}
      className={slotConfig.desktopRailClass}
    >
      <div className="sticky top-24">
        <PlacementLinkWrapper
          resolved={resolved}
          deviceType="desktop"
          className="group block rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/80 transition-colors shadow-lg"
        >
          <div className={`relative ${slotConfig.desktopFrameClass} bg-[#0B0D13] overflow-hidden`}>
            {resolved.imageUrl ? (
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                className={`${
                  slotConfig.desktopImageClass || `w-full h-full ${slotConfig.objectFitClass}`
                } group-hover:scale-[1.02] transition-transform duration-300`}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-4 text-center">
                <span className="font-display text-base font-bold text-[#E8C966]">
                  {resolved.title}
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[10px] font-medium text-[#E8C966]">
              Sponsorlu
            </span>
          </div>

          {(resolved.title || resolved.subtitle || resolved.targetUrl) && (
            <div className="p-3 bg-[#101218] border-t border-white/[0.06] space-y-1">
              <div className="font-display text-xs font-bold text-[#F5F2EB] line-clamp-2 group-hover:text-[#E8C966] transition-colors">
                {resolved.title}
              </div>
              {resolved.subtitle && (
                <div className="text-[11px] text-[#9A958C] line-clamp-2">{resolved.subtitle}</div>
              )}
              {resolved.targetUrl && (
                <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E8C966] pt-0.5">
                  <span>Ziyaret Et</span>
                  <ExternalLink className="w-3 h-3" />
                </div>
              )}
            </div>
          )}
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
  mobilePlacement?: AdPlacement | null | undefined;
}) {
  const { navigate } = useRouter();
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const mobileRef = useRef<HTMLDivElement | null>(null);
  const slotConfig = AD_SLOT_CONFIGS.desktop_top;

  // Desktop setting automatically drives mobile too; mobile slot acts only as fallback
  const resolvedDesktop = resolvePlacementDisplay(desktopPlacement);
  const resolvedMobile = resolvedDesktop || resolvePlacementDisplay(mobilePlacement);

  usePlacementViewportImpression(desktopRef, resolvedDesktop, 'desktop');
  usePlacementViewportImpression(mobileRef, resolvedMobile, 'mobile');

  if (!resolvedDesktop && !resolvedMobile) {
    return (
      <div className="bg-[#0B0D13] border-b border-white/[0.06]">
        <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-3">
          <button
            type="button"
            onClick={() => navigate('/reklam')}
            className={`group w-full ${slotConfig.emptyResponsiveClass} rounded-xl border border-dashed border-[#D4AF37]/25 bg-[#101218]/65 hover:border-[#D4AF37]/60 hover:bg-[#101218] transition-all px-4 sm:px-6 flex items-center justify-between gap-4 text-left cursor-pointer`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#D4AF37]/10 border border-[#D4AF37]/25 flex items-center justify-center text-[#E8C966] shrink-0">
                <Megaphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#E8C966]">
                  {slotConfig.label}
                </div>
                <div className="text-xs text-[#9A958C] truncate">
                  Masaüstü ve mobil üst vitrin alanı · Sponsorlu afişiniz tüm sayfalarda üstte yer alsın.
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161A24] border border-white/[0.08] text-xs font-semibold text-[#F5F2EB] group-hover:border-[#D4AF37]/50 group-hover:text-[#E8C966] transition-colors shrink-0">
              <span>Reklam Ver</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#0B0D13] border-b border-white/[0.06]">
      {resolvedDesktop && (
        <div ref={desktopRef} className="hidden md:block max-w-[1100px] mx-auto px-4 sm:px-6 py-3">
          <PlacementLinkWrapper
            resolved={resolvedDesktop}
            deviceType="desktop"
            className="group block rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/80 transition-colors shadow-lg"
          >
            <div className={`relative ${slotConfig.desktopFrameClass} bg-[#0B0D13] overflow-hidden`}>
              {resolvedDesktop.imageUrl ? (
                <ResilientImage
                  src={resolvedDesktop.imageUrl}
                  alt={resolvedDesktop.title}
                  fallbackTitle={resolvedDesktop.title}
                  className={
                    slotConfig.desktopImageClass ||
                    `w-full h-full ${slotConfig.objectFitClass} group-hover:scale-[1.01] transition-transform duration-300`
                  }
                />
              ) : (
                <div className="w-full h-[120px] flex items-center justify-center px-6">
                  <span className="font-display text-lg font-bold text-[#E8C966]">
                    {resolvedDesktop.title}
                  </span>
                </div>
              )}
              <span className="pointer-events-none absolute top-2.5 left-3 px-2 py-0.5 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[10px] font-semibold text-[#E8C966]">
                Sponsorlu
              </span>
            </div>

            {(resolvedDesktop.title || resolvedDesktop.subtitle || resolvedDesktop.targetUrl) && (
              <div className="px-4 py-2.5 bg-[#101218] border-t border-white/[0.06] flex items-center justify-between gap-4">
                <div className="min-w-0 flex items-center gap-3">
                  <span className="font-display text-sm font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
                    {resolvedDesktop.title}
                  </span>
                  {resolvedDesktop.subtitle && (
                    <span className="text-xs text-[#9A958C] truncate hidden lg:inline">
                      · {resolvedDesktop.subtitle}
                    </span>
                  )}
                </div>
                {resolvedDesktop.targetUrl && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0 group-hover:bg-[#E8C966] transition-colors">
                    <span>İncele</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            )}
          </PlacementLinkWrapper>
        </div>
      )}

      {resolvedMobile && (
        <div ref={mobileRef} className="md:hidden px-3 py-2.5">
          <PlacementLinkWrapper
            resolved={resolvedMobile}
            deviceType="mobile"
            className="group block rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218]"
          >
            <div className={`relative ${slotConfig.mobileFrameClass} bg-[#0B0D13] overflow-hidden`}>
              {resolvedMobile.imageUrl ? (
                <ResilientImage
                  src={resolvedMobile.imageUrl}
                  alt={resolvedMobile.title}
                  fallbackTitle={resolvedMobile.title}
                  className={
                    slotConfig.mobileImageClass || `w-full h-full ${slotConfig.objectFitClass}`
                  }
                />
              ) : (
                <div className="w-full h-[96px] flex items-center justify-center px-4 text-center">
                  <span className="font-display text-sm font-bold text-[#E8C966]">
                    {resolvedMobile.title}
                  </span>
                </div>
              )}
              <span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[10px] font-semibold text-[#E8C966]">
                Sponsorlu
              </span>
            </div>

            <div className="px-3 py-2 bg-[#101218] border-t border-white/[0.06] flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="font-display text-xs font-bold text-[#F5F2EB] truncate">
                  {resolvedMobile.title}
                </div>
                {resolvedMobile.subtitle && (
                  <div className="text-[11px] text-[#9A958C] truncate">{resolvedMobile.subtitle}</div>
                )}
              </div>
              {resolvedMobile.targetUrl && (
                <span className="px-2.5 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-[11px] font-semibold shrink-0">
                  Aç
                </span>
              )}
            </div>
          </PlacementLinkWrapper>
        </div>
      )}
    </div>
  );
}

function MobileSideCard({
  placement,
  slotKey,
  label,
}: {
  placement: AdPlacement | null | undefined;
  slotKey: 'desktop_left' | 'desktop_right';
  label: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const resolved = resolvePlacementDisplay(placement);
  const slotConfig = AD_SLOT_CONFIGS[slotKey];
  usePlacementViewportImpression(ref, resolved, 'mobile');

  if (!resolved) return null;

  return (
    <div ref={ref}>
      <PlacementLinkWrapper
        resolved={resolved}
        deviceType="mobile"
        className="group block rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/75 transition-colors"
      >
        {resolved.imageUrl && (
          <div className={`relative ${slotConfig.mobileFrameClass} bg-[#0B0D13] overflow-hidden`}>
            <ResilientImage
              src={resolved.imageUrl}
              alt={resolved.title}
              fallbackTitle={resolved.title}
              className={
                slotConfig.mobileImageClass ||
                `w-full h-full block ${slotConfig.objectFitClass} object-center`
              }
            />
            <span className="pointer-events-none absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[10px] font-semibold text-[#E8C966]">
              Sponsorlu · {label}
            </span>
          </div>
        )}
        <div className="p-3.5 flex items-center justify-between gap-3 border-t border-white/[0.06]">
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-[#F5F2EB] truncate">
              {resolved.title}
            </div>
            {resolved.subtitle && (
              <div className="text-xs text-[#9A958C] line-clamp-1 mt-0.5">{resolved.subtitle}</div>
            )}
          </div>
          {resolved.targetUrl && (
            <span className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0">
              Ziyaret Et
            </span>
          )}
        </div>
      </PlacementLinkWrapper>
    </div>
  );
}

export function MobileInlineAd({
  placement,
  leftPlacement,
  rightPlacement,
}: {
  placement?: AdPlacement | null | undefined;
  leftPlacement?: AdPlacement | null | undefined;
  rightPlacement?: AdPlacement | null | undefined;
}) {
  const hasLeft = Boolean(resolvePlacementDisplay(leftPlacement));
  const resolvedRightOrLegacy = resolvePlacementDisplay(rightPlacement)
    ? rightPlacement
    : resolvePlacementDisplay(placement)
      ? placement
      : undefined;
  const hasRight = Boolean(resolvedRightOrLegacy);

  if (!hasLeft && !hasRight) return null;

  return (
    <div
      className={`xl:hidden my-6 grid gap-4 ${
        hasLeft && hasRight ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
      }`}
    >
      {hasLeft && (
        <MobileSideCard placement={leftPlacement} slotKey="desktop_left" label="Sol Vitrin" />
      )}
      {hasRight && (
        <MobileSideCard
          placement={resolvedRightOrLegacy}
          slotKey="desktop_right"
          label="Sağ Vitrin"
        />
      )}
    </div>
  );
}

export function AdPopupModal({
  desktopPlacement,
  mobilePlacement,
}: {
  desktopPlacement: AdPlacement | null | undefined;
  mobilePlacement?: AdPlacement | null | undefined;
}) {
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [open, setOpen] = useState(false);
  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const impressionSentRef = useRef<string | null>(null);
  const slotConfig = AD_SLOT_CONFIGS.desktop_popup;

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Unified desktop configuration automatically drives mobile popup too
  const resolvedDesktop = resolvePlacementDisplay(desktopPlacement);
  const resolvedMobile = resolvePlacementDisplay(mobilePlacement);
  const resolved = isMobileViewport
    ? resolvedDesktop || resolvedMobile
    : resolvedDesktop;
  const deviceType: 'desktop' | 'mobile' = isMobileViewport ? 'mobile' : 'desktop';

  const cooldownStorageKey = resolved
    ? `sr_popup_dismissed_${resolved.slotKey}_${resolved.versionKey}`
    : null;
  const sessionStorageKey = resolved
    ? `sr_popup_session_${resolved.slotKey}_${resolved.versionKey}`
    : null;

  const persistDismissal = (cKey: string | null, sKey: string | null) => {
    try {
      if (sKey) window.sessionStorage.setItem(sKey, '1');
      if (cKey) window.localStorage.setItem(cKey, String(Date.now()));
    } catch {
      // Ignore storage access restriction
    }
  };

  useEffect(() => {
    if (!resolved || !cooldownStorageKey || !sessionStorageKey) {
      setOpen(false);
      return;
    }

    let suppressed = false;
    try {
      if (window.sessionStorage.getItem(sessionStorageKey) === '1') {
        suppressed = true;
      }
      if (!suppressed) {
        const raw = window.localStorage.getItem(cooldownStorageKey);
        if (raw) {
          const dismissedAt = Number(raw);
          const cooldownMs = resolved.cooldownHours * 3600 * 1000;
          if (Number.isFinite(dismissedAt) && Date.now() - dismissedAt < cooldownMs) {
            suppressed = true;
          }
        }
      }
    } catch {
      // Ignore storage access restriction
    }

    if (suppressed) {
      setOpen(false);
      return;
    }

    const timer = setTimeout(() => {
      setOpen(true);
    }, 800);

    return () => clearTimeout(timer);
  }, [cooldownStorageKey, sessionStorageKey, resolved?.cooldownHours, Boolean(resolved)]);

  const handleDismiss = () => {
    setOpen(false);
    persistDismissal(cooldownStorageKey, sessionStorageKey);
  };

  useEffect(() => {
    if (!open || !resolved) return;

    const impKey = `${resolved.slotKey}:${resolved.versionKey}:${deviceType}`;
    if (resolved.campaignId && impressionSentRef.current !== impKey) {
      impressionSentRef.current = impKey;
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
      if (e.key === 'Escape') {
        setOpen(false);
        persistDismissal(cooldownStorageKey, sessionStorageKey);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, resolved, deviceType, cooldownStorageKey, sessionStorageKey]);

  if (!open || !resolved) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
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
        className={`relative w-full max-h-[92vh] overflow-y-auto rounded-2xl border border-[#D4AF37]/45 bg-[#101218] shadow-2xl ${
          isMobileViewport ? 'max-w-sm' : 'max-w-xl'
        }`}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleDismiss();
          }}
          aria-label="Reklamı Kapat"
          className="absolute top-3 right-3 z-20 w-8 h-8 rounded-full bg-[#08090D]/90 border border-white/20 text-[#E8E6E1] hover:text-[#E8C966] hover:border-[#D4AF37]/60 flex items-center justify-center cursor-pointer transition-colors"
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
            <div
              className={`relative w-full bg-[#08090D] overflow-hidden ${
                isMobileViewport ? slotConfig.mobileFrameClass : slotConfig.desktopFrameClass
              }`}
            >
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                className={
                  (isMobileViewport
                    ? slotConfig.mobileImageClass
                    : slotConfig.desktopImageClass) ||
                  `w-full h-full block ${slotConfig.objectFitClass} object-center`
                }
              />
              <span className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded bg-[#08090D]/85 border border-[#D4AF37]/30 text-[11px] font-medium text-[#E8C966]">
                Sponsorlu Duyuru
              </span>
            </div>
          )}

          <div className="p-4 sm:p-6 space-y-3 border-t border-white/[0.06]">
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
