import { ArrowRight, ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AD_SLOT_CONFIGS } from '../config/adSlots.ts';
import { useRouter } from '../context/RouterContext.tsx';
import {
  apiRequest,
  getClientDeviceType,
  isGifUrl,
  parseTimestampUtcMs,
  safeExternalUrl,
} from '../lib/api.ts';
import type { AdAreaKey, AdPlacement } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';

interface ResolvedPlacement {
  title: string;
  subtitle: string;
  imageUrl: string;
  targetUrl: string | null;
  campaignId: number | null;
  orderId: number | null;
  orderItemId: number | null;
  areaKey: AdAreaKey | null;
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
  if (placement.area_is_active === false) return null;

  const nowMs = Date.now();
  const startsAtMs = parseTimestampUtcMs(placement.starts_at);
  if (startsAtMs !== null && startsAtMs > nowMs) return null;
  const endsAtMs = parseTimestampUtcMs(placement.ends_at);
  if (endsAtMs !== null && endsAtMs <= nowMs) return null;

  const title = (
    placement.title ||
    placement.campaign_title ||
    placement.campaign_server_name ||
    placement.order_server_name ||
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
      placement.order_id ?? '',
      placement.order_item_id ?? '',
      placement.area_key ?? '',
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
    orderId: placement.order_id ?? null,
    orderItemId: placement.order_item_id ?? null,
    areaKey: (placement.area_key as AdAreaKey | null) ?? null,
    slotKey: placement.slot_key,
    cooldownHours: Math.max(1, Number(placement.popup_cooldown_hours || 12)),
    versionKey,
  };
}

function buildTrackingKey(resolved: ResolvedPlacement, deviceType: 'desktop' | 'mobile'): string {
  return [
    resolved.slotKey,
    resolved.areaKey ?? '',
    resolved.orderItemId ?? '',
    resolved.orderId ?? '',
    resolved.campaignId ?? '',
    resolved.versionKey,
    deviceType,
  ].join(':');
}

function hasTrackableTarget(resolved: ResolvedPlacement): boolean {
  return Boolean(
    resolved.orderItemId ||
      resolved.orderId ||
      resolved.campaignId ||
      resolved.areaKey ||
      resolved.slotKey
  );
}

function sendAdEvent(
  resolved: ResolvedPlacement,
  eventType: 'impression' | 'click',
  deviceType: 'desktop' | 'mobile'
): void {
  if (!hasTrackableTarget(resolved)) return;
  apiRequest('/api/analytics/ad-event', {
    method: 'POST',
    body: JSON.stringify({
      campaign_id: resolved.campaignId,
      order_id: resolved.orderId,
      order_item_id: resolved.orderItemId,
      area_key: resolved.areaKey,
      event_type: eventType,
      device_type: deviceType,
      placement_slot: resolved.slotKey,
    }),
  }).catch(() => {});
}

function resolvePlacementList(
  ads?: Array<AdPlacement | null | undefined>,
  fallbackSingle?: AdPlacement | null | undefined,
  secondaryFallback?: AdPlacement | null | undefined
): ResolvedPlacement[] {
  const source =
    ads && ads.length > 0
      ? ads
      : [fallbackSingle, secondaryFallback].filter(Boolean);

  const out: ResolvedPlacement[] = [];
  const seen = new Set<string>();
  for (const raw of source) {
    const res = resolvePlacementDisplay(raw);
    if (!res) continue;
    const dedupeKey = res.orderItemId
      ? `item:${res.orderItemId}`
      : `${res.slotKey}:${res.areaKey ?? ''}:${res.versionKey}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(res);
  }
  return out;
}

function useClientDeviceType(): 'desktop' | 'mobile' {
  const [deviceType, setDeviceType] = useState<'desktop' | 'mobile'>(() => getClientDeviceType());

  useEffect(() => {
    const update = () => {
      setDeviceType(window.innerWidth < 768 ? 'mobile' : 'desktop');
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  return deviceType;
}

function useMediaQueryMatch(query: string, defaultMatch: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return defaultMatch;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    setMatches(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

function useRotatingIndex(count: number, intervalMs = 6000, initialIndex = 0) {
  const [step, setStep] = useState(0);
  const [manualTick, setManualTick] = useState(0);

  const safeIndex =
    count > 0 ? (((initialIndex + step) % count) + count) % count : 0;

  useEffect(() => {
    if (count <= 1) return;
    const timer = setTimeout(() => {
      setStep((prev) => prev + 1);
    }, intervalMs);
    return () => clearTimeout(timer);
  }, [count, safeIndex, manualTick, intervalMs]);

  const goTo = (next: number) => {
    if (count <= 0) return;
    const normalizedNext = ((next % count) + count) % count;
    const normalizedBase = ((initialIndex % count) + count) % count;
    setStep((normalizedNext - normalizedBase + count) % count);
    setManualTick((t) => t + 1);
  };

  return {
    activeIndex: safeIndex,
    goTo,
    prev: () => goTo(safeIndex - 1),
    next: () => goTo(safeIndex + 1),
  };
}

function usePlacementViewportImpression(
  ref: RefObject<HTMLElement | null>,
  resolved: ResolvedPlacement | null,
  deviceType: 'desktop' | 'mobile'
) {
  const trackedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!resolved || !hasTrackableTarget(resolved)) return;
    const key = buildTrackingKey(resolved, deviceType);
    if (trackedKeysRef.current.has(key)) return;
    const node = ref.current;
    if (!node) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible && !trackedKeysRef.current.has(key)) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (trackedKeysRef.current.has(key)) return;
            trackedKeysRef.current.add(key);
            sendAdEvent(resolved, 'impression', deviceType);
          }, 400);
        } else if (!visible && timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.35 }
    );

    observer.observe(node);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [ref, resolved, deviceType]);
}

function recordPlacementClick(resolved: ResolvedPlacement, deviceType: 'desktop' | 'mobile') {
  sendAdEvent(resolved, 'click', deviceType);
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

function RotationMiniControls({
  count,
  activeIndex,
  onPrev,
  onNext,
}: {
  count: number;
  activeIndex: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  if (count <= 1) return null;
  return (
    <div className="inline-flex items-center gap-1 bg-[#08090D]/80 border border-white/[0.1] rounded-md px-1.5 py-0.5 text-[10px] font-mono-tabular text-[#D1CCC2]">
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onPrev();
        }}
        aria-label="Önceki reklam"
        className="hover:text-[#E8C966] cursor-pointer p-0.5"
      >
        <ChevronLeft className="w-3 h-3" />
      </button>
      <span>
        {activeIndex + 1}/{count}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onNext();
        }}
        aria-label="Sonraki reklam"
        className="hover:text-[#E8C966] cursor-pointer p-0.5"
      >
        <ChevronRight className="w-3 h-3" />
      </button>
    </div>
  );
}

export function DesktopSideRailAd({
  placement,
  ads,
  side,
}: {
  placement?: AdPlacement | null | undefined;
  ads?: AdPlacement[];
  side: 'left' | 'right';
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isLgViewport = useMediaQueryMatch('(min-width: 1024px)', true);
  const resolvedList = useMemo(() => resolvePlacementList(ads, placement), [ads, placement]);
  const { activeIndex, prev, next } = useRotatingIndex(resolvedList.length, 6500);
  const resolved = resolvedList[activeIndex] ?? null;
  const slotConfig = AD_SLOT_CONFIGS[side === 'left' ? 'desktop_left' : 'desktop_right'];
  usePlacementViewportImpression(containerRef, isLgViewport ? resolved : null, 'desktop');

  if (!isLgViewport || !resolved) {
    return null;
  }

  const isGifCreative = isGifUrl(resolved.imageUrl);

  return (
    <aside
      ref={containerRef}
      aria-label={side === 'left' ? 'Sol Reklam Alanı' : 'Sağ Reklam Alanı'}
      className={slotConfig.desktopRailClass}
    >
      <div className="sticky top-[76px]">
        <div className="relative rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/80 transition-colors shadow-lg">
          <PlacementLinkWrapper resolved={resolved} deviceType="desktop" className="group block">
            <div className={`relative ${slotConfig.desktopFrameClass} bg-[#0B0D13] overflow-hidden flex items-center justify-center`}>
              {resolved.imageUrl ? (
                <ResilientImage
                  src={resolved.imageUrl}
                  alt={resolved.title}
                  fallbackTitle={resolved.title}
                  respectReducedMotion
                  className={
                    isGifCreative
                      ? 'w-full h-full block object-contain object-center'
                      : `${
                          slotConfig.desktopImageClass || `w-full h-full ${slotConfig.objectFitClass}`
                        } group-hover:scale-[1.02] transition-transform duration-300`
                  }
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

          {resolvedList.length > 1 && (
            <div className="px-3 pb-2.5 bg-[#101218] flex justify-end">
              <RotationMiniControls
                count={resolvedList.length}
                activeIndex={activeIndex}
                onPrev={prev}
                onNext={next}
              />
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

export function TopPlacementBanner({
  desktopPlacement,
  mobilePlacement,
  ads,
}: {
  desktopPlacement?: AdPlacement | null | undefined;
  mobilePlacement?: AdPlacement | null | undefined;
  ads?: AdPlacement[];
}) {
  const desktopRef = useRef<HTMLDivElement | null>(null);
  const mobileRef = useRef<HTMLDivElement | null>(null);
  const isMdViewport = useMediaQueryMatch('(min-width: 768px)', true);
  const slotConfig = AD_SLOT_CONFIGS.desktop_top;

  const resolvedList = useMemo(
    () => resolvePlacementList(ads, desktopPlacement, mobilePlacement),
    [ads, desktopPlacement, mobilePlacement]
  );
  const { activeIndex, prev, next } = useRotatingIndex(resolvedList.length, 6500);
  const activeResolved = resolvedList[activeIndex] ?? null;

  usePlacementViewportImpression(desktopRef, isMdViewport ? activeResolved : null, 'desktop');
  usePlacementViewportImpression(mobileRef, !isMdViewport ? activeResolved : null, 'mobile');

  if (!activeResolved) {
    return null;
  }

  const isGifCreative = isGifUrl(activeResolved.imageUrl);

  return (
    <div className="border-b border-white/[0.06]">
      {isMdViewport ? (
        <div ref={desktopRef} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
          <div className="relative rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/80 transition-colors shadow-lg">
            <PlacementLinkWrapper resolved={activeResolved} deviceType="desktop" className="group block">
              <div className={`relative ${slotConfig.desktopFrameClass} bg-[#0B0D13] overflow-hidden flex items-center justify-center`}>
                {activeResolved.imageUrl ? (
                  <ResilientImage
                    src={activeResolved.imageUrl}
                    alt={activeResolved.title}
                    fallbackTitle={activeResolved.title}
                    respectReducedMotion
                    className={
                      isGifCreative
                        ? 'w-full h-full block object-contain object-center'
                        : slotConfig.desktopImageClass ||
                          `w-full h-full ${slotConfig.objectFitClass} group-hover:scale-[1.01] transition-transform duration-300`
                    }
                  />
                ) : (
                  <div className="w-full h-[120px] flex items-center justify-center px-6">
                    <span className="font-display text-lg font-bold text-[#E8C966]">
                      {activeResolved.title}
                    </span>
                  </div>
                )}
                <span className="pointer-events-none absolute top-2.5 left-3 px-2 py-0.5 rounded bg-[#08090D]/85 border border-[#D4AF37]/40 text-[10px] font-semibold text-[#E8C966]">
                  Sponsorlu
                </span>
              </div>

              <div className="px-4 py-2.5 bg-[#101218] border-t border-white/[0.06] flex items-center justify-between gap-4">
                <div className="min-w-0 flex items-center gap-3">
                  <span className="font-display text-sm font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
                    {activeResolved.title}
                  </span>
                  {activeResolved.subtitle && (
                    <span className="text-xs text-[#9A958C] truncate hidden lg:inline">
                      · {activeResolved.subtitle}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <RotationMiniControls
                    count={resolvedList.length}
                    activeIndex={activeIndex}
                    onPrev={prev}
                    onNext={next}
                  />
                  {activeResolved.targetUrl && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0 group-hover:bg-[#E8C966] transition-colors">
                      <span>İncele</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </div>
            </PlacementLinkWrapper>
          </div>
        </div>
      ) : (
        <div ref={mobileRef} className="px-3 py-2.5">
          <div className="rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218]">
            <PlacementLinkWrapper resolved={activeResolved} deviceType="mobile" className="group block">
              <div className={`relative ${slotConfig.mobileFrameClass} bg-[#0B0D13] overflow-hidden flex items-center justify-center`}>
                {activeResolved.imageUrl ? (
                  <ResilientImage
                    src={activeResolved.imageUrl}
                    alt={activeResolved.title}
                    fallbackTitle={activeResolved.title}
                    respectReducedMotion
                    className={
                      isGifCreative
                        ? 'w-full h-full block object-contain object-center'
                        : slotConfig.mobileImageClass || `w-full h-full ${slotConfig.objectFitClass}`
                    }
                  />
                ) : (
                  <div className="w-full h-[96px] flex items-center justify-center px-4 text-center">
                    <span className="font-display text-sm font-bold text-[#E8C966]">
                      {activeResolved.title}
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
                    {activeResolved.title}
                  </div>
                  {activeResolved.subtitle && (
                    <div className="text-[11px] text-[#9A958C] truncate">
                      {activeResolved.subtitle}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <RotationMiniControls
                    count={resolvedList.length}
                    activeIndex={activeIndex}
                    onPrev={prev}
                    onNext={next}
                  />
                  {activeResolved.targetUrl && (
                    <span className="px-2.5 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-[11px] font-semibold shrink-0">
                      Aç
                    </span>
                  )}
                </div>
              </div>
            </PlacementLinkWrapper>
          </div>
        </div>
      )}
    </div>
  );
}

function MobileSideCard({
  ads,
  fallbackPlacement,
  slotKey,
  label,
}: {
  ads?: AdPlacement[];
  fallbackPlacement?: AdPlacement | null | undefined;
  slotKey: 'desktop_left' | 'desktop_right';
  label: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const resolvedList = useMemo(
    () => resolvePlacementList(ads, fallbackPlacement),
    [ads, fallbackPlacement]
  );
  const { activeIndex, prev, next } = useRotatingIndex(resolvedList.length, 6500);
  const resolved = resolvedList[activeIndex] ?? null;
  const slotConfig = AD_SLOT_CONFIGS[slotKey];
  usePlacementViewportImpression(ref, resolved, 'mobile');

  if (!resolved) return null;

  const isGifCreative = isGifUrl(resolved.imageUrl);

  return (
    <div ref={ref}>
      <div className="rounded-xl overflow-hidden border border-[#D4AF37]/35 bg-[#101218] hover:border-[#D4AF37]/75 transition-colors">
        <PlacementLinkWrapper resolved={resolved} deviceType="mobile" className="group block">
          {resolved.imageUrl && (
            <div className={`relative ${slotConfig.mobileFrameClass} bg-[#0B0D13] overflow-hidden flex items-center justify-center`}>
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                respectReducedMotion
                className={
                  isGifCreative
                    ? 'w-full h-full block object-contain object-center'
                    : slotConfig.mobileImageClass ||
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
                <div className="text-xs text-[#9A958C] line-clamp-1 mt-0.5">
                  {resolved.subtitle}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <RotationMiniControls
                count={resolvedList.length}
                activeIndex={activeIndex}
                onPrev={prev}
                onNext={next}
              />
              {resolved.targetUrl && (
                <span className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0">
                  Ziyaret Et
                </span>
              )}
            </div>
          </div>
        </PlacementLinkWrapper>
      </div>
    </div>
  );
}

export function MobileInlineAd({
  placement,
  leftPlacement,
  rightPlacement,
  leftAds,
  rightAds,
}: {
  placement?: AdPlacement | null | undefined;
  leftPlacement?: AdPlacement | null | undefined;
  rightPlacement?: AdPlacement | null | undefined;
  leftAds?: AdPlacement[];
  rightAds?: AdPlacement[];
}) {
  const isLgViewport = useMediaQueryMatch('(min-width: 1024px)', true);
  const leftList = useMemo(
    () => resolvePlacementList(leftAds, leftPlacement),
    [leftAds, leftPlacement]
  );
  const rightList = useMemo(
    () => resolvePlacementList(rightAds, rightPlacement, placement),
    [rightAds, rightPlacement, placement]
  );

  const hasLeft = leftList.length > 0;
  const hasRight = rightList.length > 0;

  if (isLgViewport || (!hasLeft && !hasRight)) return null;

  return (
    <div
      className={`my-6 grid gap-4 ${
        hasLeft && hasRight ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
      }`}
    >
      {hasLeft && (
        <MobileSideCard
          ads={leftAds}
          fallbackPlacement={leftPlacement}
          slotKey="desktop_left"
          label="Sol Vitrin"
        />
      )}
      {hasRight && (
        <MobileSideCard
          ads={rightAds}
          fallbackPlacement={rightPlacement ?? placement}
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
  ads,
}: {
  desktopPlacement?: AdPlacement | null | undefined;
  mobilePlacement?: AdPlacement | null | undefined;
  ads?: AdPlacement[];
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

  const resolvedList = useMemo(
    () => resolvePlacementList(ads, desktopPlacement, mobilePlacement),
    [ads, desktopPlacement, mobilePlacement]
  );

  // Pick the first popup ad that hasn't been dismissed in cooldown window
  const resolved = useMemo(() => {
    if (resolvedList.length === 0) return null;
    for (const candidate of resolvedList) {
      const sKey = `sr_popup_session_${candidate.slotKey}_${candidate.versionKey}`;
      const cKey = `sr_popup_dismissed_${candidate.slotKey}_${candidate.versionKey}`;
      let suppressed = false;
      try {
        if (window.sessionStorage.getItem(sKey) === '1') {
          suppressed = true;
        } else {
          const raw = window.localStorage.getItem(cKey);
          if (raw) {
            const dismissedAt = Number(raw);
            const cooldownMs = candidate.cooldownHours * 3600 * 1000;
            if (Number.isFinite(dismissedAt) && Date.now() - dismissedAt < cooldownMs) {
              suppressed = true;
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
      if (!suppressed) return candidate;
    }
    return null;
  }, [resolvedList]);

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
      // Ignore storage errors
    }
  };

  useEffect(() => {
    if (!cooldownStorageKey || !sessionStorageKey) {
      setOpen(false);
      return;
    }

    const timer = setTimeout(() => {
      setOpen(true);
    }, 800);

    return () => clearTimeout(timer);
  }, [cooldownStorageKey, sessionStorageKey]);

  const handleDismiss = () => {
    setOpen(false);
    persistDismissal(cooldownStorageKey, sessionStorageKey);
  };

  useEffect(() => {
    if (!open || !resolved) return;

    const impKey = buildTrackingKey(resolved, deviceType);
    if (hasTrackableTarget(resolved) && impressionSentRef.current !== impKey) {
      impressionSentRef.current = impKey;
      sendAdEvent(resolved, 'impression', deviceType);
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
              <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">
                {resolved.subtitle}
              </p>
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

export function HomeAdSlider({
  placements = [],
}: {
  placements?: Array<AdPlacement | undefined>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackedKeysRef = useRef<Set<string>>(new Set());

  const activeSlides = useMemo(() => resolvePlacementList(placements), [placements]);
  const { activeIndex, goTo, prev, next } = useRotatingIndex(activeSlides.length, 5500);
  const activeSlide = activeSlides[activeIndex] ?? null;

  useEffect(() => {
    if (!activeSlide || !hasTrackableTarget(activeSlide)) return;
    const deviceType = getClientDeviceType();
    const impKey = buildTrackingKey(activeSlide, deviceType);
    if (trackedKeysRef.current.has(impKey)) return;

    const node = containerRef.current;
    if (!node) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible && !trackedKeysRef.current.has(impKey)) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            if (trackedKeysRef.current.has(impKey)) return;
            trackedKeysRef.current.add(impKey);
            sendAdEvent(activeSlide, 'impression', deviceType);
          }, 350);
        } else if (!visible && timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.35 }
    );

    observer.observe(node);
    return () => {
      if (timer) clearTimeout(timer);
      observer.disconnect();
    };
  }, [activeSlide]);

  if (activeSlides.length === 0 || !activeSlide) {
    return null;
  }

  const deviceType = getClientDeviceType();

  return (
    <div
      ref={containerRef}
      aria-roledescription="carousel"
      aria-label="Ana Sayfa Orta Reklam Alanı"
      className="relative rounded-2xl overflow-hidden border border-[#D4AF37]/30 bg-[#101218] shadow-2xl"
    >
      <div className="relative overflow-hidden">
        <PlacementLinkWrapper
          resolved={activeSlide}
          deviceType={deviceType}
          className="group block w-full"
        >
          <div className="relative w-full h-[220px] sm:h-[320px] md:h-[380px] lg:h-[420px] bg-[#0B0D13] flex items-center justify-center overflow-hidden">
            {activeSlide.imageUrl ? (
              <ResilientImage
                src={activeSlide.imageUrl}
                alt={activeSlide.title}
                fallbackTitle={activeSlide.title}
                className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.01]"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-6 text-center">
                <span className="font-display text-xl sm:text-3xl font-bold text-[#E8C966]">
                  {activeSlide.title}
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded-md bg-[#08090D]/85 border border-[#D4AF37]/40 text-[11px] font-semibold text-[#E8C966]">
              Sponsorlu{activeSlides.length > 1 ? ` · ${activeIndex + 1}/${activeSlides.length}` : ''}
            </span>
          </div>

          <div className="px-4 sm:px-6 py-3 bg-[#101218] border-t border-white/[0.06] flex items-center justify-between gap-4 min-h-[60px]">
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-base font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
                {activeSlide.title}
              </div>
              {activeSlide.subtitle && (
                <div className="text-xs text-[#9A958C] truncate mt-0.5">
                  {activeSlide.subtitle}
                </div>
              )}
            </div>
            {activeSlide.targetUrl && (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0 group-hover:bg-[#E8C966] transition-colors">
                <span>İncele</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </span>
            )}
          </div>
        </PlacementLinkWrapper>

        {activeSlides.length > 1 && (
          <>
            <button
              type="button"
              onClick={prev}
              aria-label="Önceki reklam"
              className="absolute left-2.5 sm:left-4 top-[110px] sm:top-[160px] md:top-[190px] lg:top-[210px] -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#08090D]/85 border border-[#D4AF37]/40 text-[#F5F2EB] hover:text-[#E8C966] hover:border-[#D4AF37] backdrop-blur-sm flex items-center justify-center shadow-lg transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={next}
              aria-label="Sonraki reklam"
              className="absolute right-2.5 sm:right-4 top-[110px] sm:top-[160px] md:top-[190px] lg:top-[210px] -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#08090D]/85 border border-[#D4AF37]/40 text-[#F5F2EB] hover:text-[#E8C966] hover:border-[#D4AF37] backdrop-blur-sm flex items-center justify-center shadow-lg transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {activeSlides.length > 1 && (
        <div className="px-4 py-2.5 bg-[#0C0E14] border-t border-white/[0.06] flex items-center justify-center gap-2">
          {activeSlides.map((slide, index) => {
            const isCurrent = index === activeIndex;
            return (
              <button
                key={`${slide.slotKey}-${slide.orderItemId ?? index}-${slide.versionKey}`}
                type="button"
                onClick={() => goTo(index)}
                aria-label={`${index + 1}. reklama git`}
                aria-current={isCurrent ? 'true' : undefined}
                className={`h-2.5 rounded-full transition-all duration-300 cursor-pointer ${
                  isCurrent ? 'w-7 bg-[#D4AF37]' : 'w-2.5 bg-white/20 hover:bg-white/45'
                }`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

export function InListAd({
  ads = [],
  initialIndex = 0,
  className = '',
}: {
  ads?: AdPlacement[];
  initialIndex?: number;
  className?: string;
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const resolvedList = useMemo(() => resolvePlacementList(ads), [ads]);
  const { activeIndex, prev, next } = useRotatingIndex(resolvedList.length, 6500, initialIndex);
  const resolved = resolvedList[activeIndex] ?? null;
  const deviceType = useClientDeviceType();

  usePlacementViewportImpression(containerRef, resolved, deviceType);

  if (!resolved) return null;

  return (
    <aside
      ref={containerRef}
      aria-label="Liste İçi Sponsorlu Reklam"
      data-ad-placement="in_list"
      className={className}
    >
      <div className="rounded-xl border border-[#D4AF37]/45 bg-gradient-to-b from-[#17140D] via-[#101218] to-[#0E1016] hover:border-[#D4AF37]/85 transition-all shadow-[0_6px_26px_rgba(212,175,55,0.08)] overflow-hidden">
        <div className="h-[2px] w-full bg-gradient-to-r from-[#9C7A1F]/70 via-[#F4E3A1] to-[#9C7A1F]/70" />
        <PlacementLinkWrapper
          resolved={resolved}
          deviceType={deviceType}
          className="group block"
        >
          <div className="relative w-full h-[112px] sm:h-[140px] md:h-[156px] lg:h-[176px] bg-[#0B0D13] overflow-hidden">
            {resolved.imageUrl ? (
              <ResilientImage
                src={resolved.imageUrl}
                alt={resolved.title}
                fallbackTitle={resolved.title}
                className="w-full h-full block object-cover object-center group-hover:scale-[1.015] transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center px-6 text-center">
                <span className="font-display text-base sm:text-lg font-bold text-[#E8C966]">
                  {resolved.title}
                </span>
              </div>
            )}
            <span className="pointer-events-none absolute top-2.5 left-3 px-2.5 py-0.5 rounded bg-[#08090D]/90 border border-[#D4AF37]/50 text-[10px] font-semibold tracking-wide text-[#E8C966] shadow">
              Sponsorlu · Liste İçi
            </span>
          </div>

          <div className="px-3.5 sm:px-5 py-2.5 sm:py-3 bg-[#101218]/95 border-t border-[#D4AF37]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-[10px] font-semibold text-[#E8C966] uppercase tracking-wider">
                Sponsorlu Sunucu Tanıtımı
              </div>
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-[#F8F3E3] group-hover:text-[#E8C966] transition-colors truncate max-w-full">
                  {resolved.title}
                </h3>
                {resolved.subtitle && (
                  <p className="text-xs text-[#9A958C] truncate max-w-full">
                    · {resolved.subtitle}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
              <RotationMiniControls
                count={resolvedList.length}
                activeIndex={activeIndex}
                onPrev={prev}
                onNext={next}
              />
              {resolved.targetUrl && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-semibold group-hover:bg-[#E8C966] transition-colors whitespace-nowrap">
                  <span>Ziyaret Et</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              )}
            </div>
          </div>
        </PlacementLinkWrapper>
      </div>
    </aside>
  );
}

export function AboveFooterAd({ ads = [] }: { ads?: AdPlacement[] }) {
  const containerRef = useRef<HTMLElement | null>(null);
  const resolvedList = useMemo(() => resolvePlacementList(ads), [ads]);
  const { activeIndex, prev, next } = useRotatingIndex(resolvedList.length, 6500);
  const resolved = resolvedList[activeIndex] ?? null;
  const deviceType = useClientDeviceType();

  usePlacementViewportImpression(containerRef, resolved, deviceType);

  if (!resolved) return null;

  return (
    <section
      ref={containerRef}
      aria-label="Footer Üstü Reklam Alanı"
      data-ad-placement="above_footer"
      className="border-t border-white/[0.06] bg-[#08090D]"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5">
        <div className="rounded-xl overflow-hidden border border-[#D4AF37]/40 bg-[#101218] hover:border-[#D4AF37]/80 transition-colors shadow-lg">
          <PlacementLinkWrapper
            resolved={resolved}
            deviceType={deviceType}
            className="group block"
          >
            <div className="relative w-full h-[116px] sm:h-[140px] md:h-[156px] lg:h-[176px] bg-[#0B0D13] overflow-hidden">
              {resolved.imageUrl ? (
                <ResilientImage
                  src={resolved.imageUrl}
                  alt={resolved.title}
                  fallbackTitle={resolved.title}
                  className="w-full h-full block object-cover object-center group-hover:scale-[1.01] transition-transform duration-300"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center px-6">
                  <span className="font-display text-lg font-bold text-[#E8C966]">
                    {resolved.title}
                  </span>
                </div>
              )}
              <span className="pointer-events-none absolute top-2.5 left-3 px-2.5 py-0.5 rounded bg-[#08090D]/90 border border-[#D4AF37]/45 text-[10px] font-semibold text-[#E8C966]">
                Sponsorlu
              </span>
            </div>

            <div className="px-3.5 sm:px-4 py-2.5 bg-[#101218] border-t border-white/[0.06] flex items-center justify-between gap-3 sm:gap-4">
              <div className="min-w-0 flex items-center gap-2 sm:gap-3">
                <span className="font-display text-xs sm:text-sm font-bold text-[#F5F2EB] truncate group-hover:text-[#E8C966] transition-colors">
                  {resolved.title}
                </span>
                {resolved.subtitle && (
                  <span className="text-xs text-[#9A958C] truncate hidden sm:inline">
                    · {resolved.subtitle}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <RotationMiniControls
                  count={resolvedList.length}
                  activeIndex={activeIndex}
                  onPrev={prev}
                  onNext={next}
                />
                {resolved.targetUrl && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#D4AF37] text-[#08090D] text-xs font-semibold shrink-0 group-hover:bg-[#E8C966] transition-colors">
                    <span>İncele</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </div>
          </PlacementLinkWrapper>
        </div>
      </div>
    </section>
  );
}
