import {
  ArrowRight,
  Compass,
  RefreshCw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, getStatusLabel } from '../lib/api.ts';
import {
  buildSlicePath,
  computeSliceGeometry,
  computeTargetSpinRotation,
  formatWheelLabel,
  getWheelSlicePalette,
  pickUniformRandomIndex,
  polarToCartesian,
  resolveSliceAtPointer,
} from '../lib/wheelMath.ts';
import type { WheelServerItem } from '../types/index.ts';
import { ResilientImage } from './ResilientImage.tsx';
import { ServerEmblem } from './ServerEmblem.tsx';

const SPIN_DURATION_MS = 5000;
const WHEEL_SIZE = 600;
const WHEEL_CENTER = WHEEL_SIZE / 2;
const WHEEL_RADIUS = 266;
const RIM_OUTER_RADIUS = 288;
const PEG_RADIUS = 277;

/**
 * Evaluates a cubic-bezier easing curve (0.25, 0.1, 0.15, 1.0)
 * for a silky start followed by a long, suspenseful deceleration to stop.
 */
function wheelEasing(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const p1x = 0.25;
  const p1y = 0.1;
  const p2x = 0.15;
  const p2y = 1.0;

  const sampleX = (t: number) =>
    3 * (1 - t) * (1 - t) * t * p1x + 3 * (1 - t) * t * t * p2x + t * t * t;
  const sampleY = (t: number) =>
    3 * (1 - t) * (1 - t) * t * p1y + 3 * (1 - t) * t * t * p2y + t * t * t;

  let lo = 0;
  let hi = 1;
  let t = x;
  for (let i = 0; i < 14; i++) {
    t = (lo + hi) * 0.5;
    const est = sampleX(t);
    if (Math.abs(est - x) < 1e-5) break;
    if (est < x) lo = t;
    else hi = t;
  }
  return sampleY(t);
}

export function LuckyWheelMiniIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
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

interface LuckyWheelModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateToServer: (slug: string) => void;
}

export function LuckyWheelModal({
  open,
  onClose,
  onNavigateToServer,
}: LuckyWheelModalProps) {
  const [servers, setServers] = useState<WheelServerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preparingSpin, setPreparingSpin] = useState(false);
  const [isSpinning, setIsSpinning] = useState(false);
  const [winner, setWinner] = useState<WheelServerItem | null>(null);
  const [winnerIndex, setWinnerIndex] = useState<number | null>(null);
  const [pointerServerName, setPointerServerName] = useState<string>('');
  const [pointerFlick, setPointerFlick] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const modalCardRef = useRef<HTMLDivElement | null>(null);
  const wheelRotorRef = useRef<SVGGElement | null>(null);
  const winnerCardRef = useRef<HTMLDivElement | null>(null);
  const rotationRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const flickTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSpinningRef = useRef<boolean>(false);
  const soundEnabledRef = useRef<boolean>(true);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastLoadedAtRef = useRef<number>(0);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const stopAnimations = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (flickTimeoutRef.current !== null) {
      clearTimeout(flickTimeoutRef.current);
      flickTimeoutRef.current = null;
    }
    isSpinningRef.current = false;
    setIsSpinning(false);
    setPreparingSpin(false);
    setPointerFlick(false);
  }, []);

  const getAudioContext = useCallback((): AudioContext | null => {
    if (!soundEnabledRef.current || typeof window === 'undefined') return null;
    try {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtor();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const playTickSound = useCallback(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.032);
      gain.gain.setValueAtTime(0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } catch {
      // Ignore audio failures
    }
  }, [getAudioContext]);

  const playWinChime = useCallback(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      const base = ctx.currentTime;
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = base + i * 0.075;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.065, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      });
    } catch {
      // Ignore audio failures
    }
  }, [getAudioContext]);

  const fetchWheelServers = useCallback(async (showLoader: boolean): Promise<WheelServerItem[]> => {
    if (showLoader) setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ servers: WheelServerItem[]; total: number }>(
        '/api/servers/wheel',
        { cache: 'no-store' }
      );
      const list = Array.isArray(res.servers) ? res.servers : [];
      setServers(list);
      lastLoadedAtRef.current = Date.now();
      return list;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sunucu listesi yüklenemedi.');
      return [];
    } finally {
      if (showLoader) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      stopAnimations();
      return;
    }

    setWinner(null);
    setWinnerIndex(null);
    setPointerServerName('');
    rotationRef.current = 0;
    if (wheelRotorRef.current) {
      wheelRotorRef.current.style.transform = 'rotate3d(0, 0, 1, 0deg)';
    }

    void fetchWheelServers(true);
  }, [open, fetchWheelServers, stopAnimations]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      stopAnimations();
    };
  }, [stopAnimations]);

  const applyWheelRotation = useCallback((deg: number) => {
    rotationRef.current = deg;
    if (wheelRotorRef.current) {
      wheelRotorRef.current.style.transform = `rotate3d(0, 0, 1, ${deg.toFixed(3)}deg)`;
    }
  }, []);

  const handleSpin = useCallback(async () => {
    if (isSpinningRef.current || preparingSpin || loading) return;

    // Prime Web Audio context inside direct user click gesture
    getAudioContext();

    setPreparingSpin(true);
    setError(null);
    setWinner(null);
    setWinnerIndex(null);

    // Ensure the wheel always includes the latest live servers & excludes expired/deleted ones
    let activeList = servers;
    if (activeList.length === 0 || Date.now() - lastLoadedAtRef.current > 2000) {
      try {
        const freshRes = await apiRequest<{ servers: WheelServerItem[]; total: number }>(
          '/api/servers/wheel',
          { cache: 'no-store' }
        );
        if (Array.isArray(freshRes.servers)) {
          activeList = freshRes.servers;
          setServers(freshRes.servers);
          lastLoadedAtRef.current = Date.now();
        }
      } catch {
        // If transient refresh fails and we already have a list, proceed with loaded list
      }
    }

    setPreparingSpin(false);

    if (activeList.length === 0) {
      setError('Şu anda çarkta döndürülebilecek yayında aktif sunucu bulunmuyor.');
      return;
    }

    // Strict equal-probability uniform random pick across all active servers
    const pickedIndex = pickUniformRandomIndex(activeList.length);
    const startRotation = rotationRef.current;
    const targetRotation = computeTargetSpinRotation(startRotation, pickedIndex, activeList.length);

    isSpinningRef.current = true;
    setIsSpinning(true);

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const duration = prefersReducedMotion ? 1200 : SPIN_DURATION_MS;

    const startTime = performance.now();
    let lastSliceIdx = resolveSliceAtPointer(startRotation, activeList.length);
    setPointerServerName(activeList[lastSliceIdx]?.name || '');

    const step = (now: number) => {
      if (!isSpinningRef.current) return;

      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = wheelEasing(t);
      const currentDeg = startRotation + (targetRotation - startRotation) * eased;

      applyWheelRotation(currentDeg);

      const hoveredIdx = resolveSliceAtPointer(currentDeg, activeList.length);
      if (hoveredIdx !== lastSliceIdx) {
        lastSliceIdx = hoveredIdx;
        setPointerServerName(activeList[hoveredIdx]?.name || '');
        if (activeList.length > 1) {
          setPointerFlick(true);
          if (flickTimeoutRef.current) clearTimeout(flickTimeoutRef.current);
          flickTimeoutRef.current = setTimeout(() => setPointerFlick(false), 75);
          playTickSound();
        }
      }

      if (t < 1) {
        rafIdRef.current = requestAnimationFrame(step);
        return;
      }

      // Final settle at exact target rotation and verify pointer-landed slice
      applyWheelRotation(targetRotation);
      const landedIndex = resolveSliceAtPointer(targetRotation, activeList.length);
      const finalWinner = activeList[landedIndex] ?? activeList[pickedIndex]!;

      isSpinningRef.current = false;
      rafIdRef.current = null;
      setIsSpinning(false);
      setPointerFlick(false);
      setWinnerIndex(landedIndex);
      setWinner(finalWinner);
      setPointerServerName(finalWinner.name);
      playWinChime();

      // On compact screens, ensure winner reveal card scrolls comfortably into view inside the modal
      setTimeout(() => {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          winnerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 120);
    };

    rafIdRef.current = requestAnimationFrame(step);
  }, [
    preparingSpin,
    loading,
    servers,
    getAudioContext,
    applyWheelRotation,
    playTickSound,
    playWinChime,
  ]);

  const handleClose = useCallback(() => {
    stopAnimations();
    onClose();
  }, [stopAnimations, onClose]);

  const handleGoToWinner = useCallback(() => {
    if (!winner) return;
    const slug = winner.slug;
    stopAnimations();
    onClose();
    onNavigateToServer(slug);
  }, [winner, stopAnimations, onClose, onNavigateToServer]);

  const pegCount = useMemo(() => {
    if (servers.length >= 12 && servers.length <= 36) return servers.length;
    return 24;
  }, [servers.length]);

  const pegs = useMemo(() => {
    return Array.from({ length: pegCount }, (_, idx) => {
      const angle = (idx * 360) / pegCount;
      return polarToCartesian(WHEEL_CENTER, WHEEL_CENTER, PEG_RADIUS, angle);
    });
  }, [pegCount]);

  if (!open) return null;

  const total = servers.length;
  const hubRadiusClass = total > 28 ? 'w-[76px] h-[76px] sm:w-[88px] sm:h-[88px]' : 'w-20 h-20 sm:w-24 sm:h-24';

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lucky-wheel-title"
      onClick={(e) => {
        if (modalCardRef.current && !modalCardRef.current.contains(e.target as Node)) {
          handleClose();
        }
      }}
    >
      <div
        ref={modalCardRef}
        className="relative w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-2xl border border-[#D4AF37]/40 bg-gradient-to-b from-[#121622] via-[#0C0F18] to-[#08090D] shadow-[0_24px_80px_rgba(0,0,0,0.88)]"
      >
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 sm:px-7 sm:py-5 border-b border-white/[0.08]">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <LuckyWheelMiniIcon className="w-6 h-6 shrink-0" />
              <h2
                id="lucky-wheel-title"
                className="font-display text-xl sm:text-2xl font-bold text-[#F5F2EB] tracking-wide"
              >
                Şans Çarkı
              </h2>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-[#A8A298]">
              {loading
                ? 'Yayındaki aktif sunucular çarka yükleniyor...'
                : total > 0
                  ? `Yayındaki ${total} sunucu arasından tamamen eşit şansla rastgele seçim`
                  : 'Kararsız kalanlar için rastgele sunucu öneri sistemi'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              aria-label={soundEnabled ? 'Çark sesini kapat' : 'Çark sesini aç'}
              title={soundEnabled ? 'Sesi Kapat' : 'Sesi Aç'}
              className="w-10 h-10 rounded-lg bg-[#141824] border border-white/[0.1] text-[#C9C3B8] hover:text-[#E8C966] hover:border-[#D4AF37]/50 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleClose}
              aria-label="Şans Çarkını Kapat"
              className="w-10 h-10 rounded-lg bg-[#141824] border border-white/[0.1] text-[#E8E6E1] hover:text-[#E8C966] hover:border-[#D4AF37]/60 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Modal Content */}
        <div className="p-5 sm:p-7">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-4 text-center">
              <div className="w-16 h-16 rounded-full border-2 border-[#D4AF37]/25 border-t-[#D4AF37] animate-spin" />
              <div className="text-sm text-[#C9C3B8]">Aktif sunucular hazırlanıyor...</div>
            </div>
          ) : error && total === 0 ? (
            <div className="py-12 max-w-md mx-auto text-center space-y-4">
              <div className="font-display text-lg font-bold text-[#F5F2EB]">
                Çark Hazırlanamadı
              </div>
              <p className="text-sm text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => void fetchWheelServers(true)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#D4AF37] text-[#08090D] text-xs font-bold hover:bg-[#E8C966] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Tekrar Dene</span>
              </button>
            </div>
          ) : total === 0 ? (
            <div className="py-12 max-w-md mx-auto text-center space-y-3">
              <div className="font-display text-lg font-bold text-[#F5F2EB]">
                Yayında Sunucu Bulunamadı
              </div>
              <p className="text-sm text-[#9A958C]">
                Şu anda aktif listede yer alan sunucu bulunmadığı için çark başlatılamıyor.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-6 lg:gap-8 items-center">
              {/* Left Column: Interactive Wheel Arena */}
              <div className="flex flex-col items-center">
                <div className="relative w-full max-w-[332px] sm:max-w-[440px] lg:max-w-[470px] aspect-square select-none">
                  {/* Ambient Gold Glow Behind Wheel */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-4 rounded-full transition-opacity duration-500 blur-2xl ${
                      isSpinning
                        ? 'opacity-75 bg-[radial-gradient(circle,rgba(212,175,55,0.28)_0%,rgba(20,24,36,0)_70%)]'
                        : winner
                          ? 'opacity-65 bg-[radial-gradient(circle,rgba(232,201,102,0.24)_0%,rgba(20,24,36,0)_72%)]'
                          : 'opacity-30 bg-[radial-gradient(circle,rgba(212,175,55,0.16)_0%,rgba(20,24,36,0)_72%)]'
                    }`}
                  />

                  {/* Fixed Top Pointer Arrow (12 o'clock) */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -top-2.5 sm:-top-3 left-1/2 z-30 origin-[50%_18%] transition-transform duration-75"
                    style={{
                      transform: `translateX(-50%) rotate(${pointerFlick ? '-14deg' : '0deg'})`,
                    }}
                  >
                    <svg width="44" height="50" viewBox="0 0 44 50" fill="none">
                      <defs>
                        <linearGradient id="pointerGold" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#FAF0CA" />
                          <stop offset="50%" stopColor="#D4AF37" />
                          <stop offset="100%" stopColor="#8B6914" />
                        </linearGradient>
                      </defs>
                      <path
                        d="M22 46L6 14C4.2 10.2 7 4 12.2 4H31.8C37 4 39.8 10.2 38 14L22 46Z"
                        fill="url(#pointerGold)"
                        stroke="#08090D"
                        strokeWidth="2.5"
                      />
                      <circle cx="22" cy="14.5" r="4.5" fill="#08090D" stroke="#FAF0CA" strokeWidth="1.5" />
                    </svg>
                  </div>

                  {/* SVG Wheel */}
                  <svg
                    viewBox={`0 0 ${WHEEL_SIZE} ${WHEEL_SIZE}`}
                    className="w-full h-full drop-shadow-[0_14px_38px_rgba(0,0,0,0.75)]"
                    role="img"
                    aria-label={`${total} sunuculu ServerRadar Şans Çarkı`}
                  >
                    <defs>
                      <linearGradient id="wheelBezelGold" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#F4E3A1" />
                        <stop offset="35%" stopColor="#B88E22" />
                        <stop offset="70%" stopColor="#E8C966" />
                        <stop offset="100%" stopColor="#7C5D12" />
                      </linearGradient>
                      <radialGradient id="wheelRimInner" cx="50%" cy="50%" r="50%">
                        <stop offset="86%" stopColor="#090B12" />
                        <stop offset="100%" stopColor="#1A2033" />
                      </radialGradient>
                      <radialGradient id="winnerOverlayGlow" cx="50%" cy="50%" r="50%">
                        <stop offset="10%" stopColor="#F8E6AC" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#D4AF37" stopOpacity="0.34" />
                      </radialGradient>
                    </defs>

                    {/* Static Outer Metallic Bezel */}
                    <circle
                      cx={WHEEL_CENTER}
                      cy={WHEEL_CENTER}
                      r={RIM_OUTER_RADIUS + 4}
                      fill="#07090E"
                      stroke="url(#wheelBezelGold)"
                      strokeWidth="5"
                    />
                    <circle
                      cx={WHEEL_CENTER}
                      cy={WHEEL_CENTER}
                      r={RIM_OUTER_RADIUS - 3}
                      fill="url(#wheelRimInner)"
                      stroke="#D4AF37"
                      strokeOpacity="0.35"
                      strokeWidth="1.5"
                    />

                    {/* Static Rim Pegs */}
                    {pegs.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={pt.x}
                        cy={pt.y}
                        r={isSpinning && idx % 2 === 0 ? 3.8 : 3.2}
                        fill={isSpinning ? '#FAF0CA' : '#D4AF37'}
                        stroke="#08090D"
                        strokeWidth="1"
                      />
                    ))}

                    {/* Rotating Wheel Group */}
                    <g
                      ref={wheelRotorRef}
                      style={{
                        transformOrigin: '50% 50%',
                        transform: 'rotate3d(0, 0, 1, 0deg)',
                        willChange: isSpinning ? 'transform' : 'auto',
                      }}
                    >
                      {total === 1 ? (
                        <>
                          <circle
                            cx={WHEEL_CENTER}
                            cy={WHEEL_CENTER}
                            r={WHEEL_RADIUS}
                            fill="#16213A"
                            stroke="#D4AF37"
                            strokeWidth="2.5"
                          />
                          <text
                            x={WHEEL_CENTER}
                            y={WHEEL_CENTER - 138}
                            fill="#FAF0CA"
                            fontSize="20"
                            fontWeight="700"
                            textAnchor="middle"
                            dominantBaseline="central"
                            style={{
                              fontFamily: 'var(--font-display)',
                              paintOrder: 'stroke',
                              stroke: 'rgba(8, 9, 13, 0.85)',
                              strokeWidth: 4,
                            }}
                          >
                            {formatWheelLabel(servers[0]!.name, 1).text}
                          </text>
                        </>
                      ) : (
                        servers.map((srv, idx) => {
                          const { startAngle, endAngle, centerAngle } = computeSliceGeometry(idx, total);
                          const palette = getWheelSlicePalette(idx, total);
                          const isWinnerSlice = !isSpinning && winnerIndex === idx;
                          const labelInfo = formatWheelLabel(srv.name, total);
                          const isLeftHalf = centerAngle > 180 && centerAngle < 360;
                          const textRotation = isLeftHalf ? centerAngle + 90 : centerAngle - 90;
                          const labelAnchor = isLeftHalf ? 'start' : 'end';
                          const radialDistance = isLeftHalf ? -246 : 246;

                          return (
                            <g key={srv.id}>
                              <path
                                d={buildSlicePath(
                                  WHEEL_CENTER,
                                  WHEEL_CENTER,
                                  WHEEL_RADIUS,
                                  startAngle,
                                  endAngle
                                )}
                                fill={palette.fill}
                                stroke={isWinnerSlice ? '#F8E6AC' : '#D4AF37'}
                                strokeOpacity={isWinnerSlice ? 1 : total > 32 ? 0.35 : 0.6}
                                strokeWidth={isWinnerSlice ? 2.5 : total > 36 ? 0.8 : 1.3}
                              />
                              {isWinnerSlice && (
                                <path
                                  d={buildSlicePath(
                                    WHEEL_CENTER,
                                    WHEEL_CENTER,
                                    WHEEL_RADIUS,
                                    startAngle,
                                    endAngle
                                  )}
                                  fill="url(#winnerOverlayGlow)"
                                  stroke="#FAF0CA"
                                  strokeWidth="2"
                                />
                              )}
                              <g
                                transform={`translate(${WHEEL_CENTER}, ${WHEEL_CENTER}) rotate(${textRotation.toFixed(3)})`}
                              >
                                <text
                                  x={radialDistance}
                                  y={0}
                                  fill={isWinnerSlice ? '#FFFFFF' : palette.text}
                                  fontSize={labelInfo.fontSize}
                                  fontWeight={isWinnerSlice ? '700' : '600'}
                                  textAnchor={labelAnchor}
                                  dominantBaseline="central"
                                  style={{
                                    fontFamily: 'var(--font-sans)',
                                    letterSpacing: total > 24 ? '0em' : '0.01em',
                                    paintOrder: 'stroke',
                                    stroke: 'rgba(8, 9, 13, 0.9)',
                                    strokeWidth: total > 30 ? 2.2 : 3.2,
                                    strokeLinejoin: 'round',
                                  }}
                                >
                                  {labelInfo.text}
                                </text>
                              </g>
                            </g>
                          );
                        })
                      )}

                      {/* Decorative Inner Gold Collar */}
                      <circle
                        cx={WHEEL_CENTER}
                        cy={WHEEL_CENTER}
                        r={total > 28 ? 50 : 56}
                        fill="#0A0D16"
                        stroke="url(#wheelBezelGold)"
                        strokeWidth="3"
                      />
                    </g>
                  </svg>

                  {/* Center Spin Medallion Button ("ÇEVİR") */}
                  <button
                    type="button"
                    onClick={() => void handleSpin()}
                    disabled={isSpinning || preparingSpin || loading || total === 0}
                    className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 ${hubRadiusClass} rounded-full border-2 border-[#FAF0CA]/80 bg-gradient-to-b from-[#F4E3A1] via-[#D4AF37] to-[#9E7818] text-[#08090D] shadow-[0_0_28px_rgba(212,175,55,0.5)] flex flex-col items-center justify-center transition-transform duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#F4E3A1]/70 ${
                      isSpinning || preparingSpin
                        ? 'cursor-not-allowed opacity-90 scale-95'
                        : 'cursor-pointer hover:scale-105 active:scale-95'
                    }`}
                  >
                    <span className="font-display text-xs sm:text-sm font-extrabold tracking-wider leading-none">
                      {preparingSpin ? '...' : isSpinning ? 'DÖNÜYOR' : 'ÇEVİR'}
                    </span>
                    {!isSpinning && !preparingSpin && (
                      <span className="mt-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-[#291E05]">
                        Şansını Dene
                      </span>
                    )}
                  </button>
                </div>

                {/* Live Pointer Readout */}
                <div className="mt-3 min-h-[24px] text-center text-xs sm:text-sm text-[#B8B2A6]">
                  {isSpinning && pointerServerName ? (
                    <span>
                      İbrede:{' '}
                      <strong className="text-[#E8C966] font-semibold">{pointerServerName}</strong>
                    </span>
                  ) : !winner ? (
                    <span>
                      Çarkı başlatmak için ortadaki <strong className="text-[#E8C966]">ÇEVİR</strong> butonuna tıklayın.
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Right Column: Info / Winner Result Screen */}
              <div ref={winnerCardRef} className="w-full">
                {error && (
                  <div className="mb-4 rounded-xl border border-rose-500/35 bg-rose-950/30 px-4 py-3 text-xs sm:text-sm text-rose-300">
                    {error}
                  </div>
                )}

                {winner && !isSpinning ? (
                  <div
                    key={String(winner.id)}
                    className="rounded-2xl border border-[#D4AF37]/60 bg-gradient-to-b from-[#17130B] via-[#101421] to-[#0B0E17] overflow-hidden shadow-[0_12px_40px_rgba(212,175,55,0.16)] animate-[srFadeScaleIn_280ms_cubic-bezier(0.16,1,0.3,1)]"
                  >
                    {/* Top Winner Gold Bar */}
                    <div className="px-4 py-2.5 bg-gradient-to-r from-[#B8891E]/30 via-[#D4AF37]/25 to-[#B8891E]/30 border-b border-[#D4AF37]/30 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#F4E3A1] tracking-wide">
                        <Sparkles className="w-3.5 h-3.5 text-[#E8C966]" />
                        <span>Şanslı Sunucun Seçildi</span>
                      </span>
                      <span className="text-[11px] font-mono-tabular text-[#D4AF37]">
                        1/{total} Eşit Şans
                      </span>
                    </div>

                    {/* Winner Cover Visual */}
                    <div className="relative aspect-[16/9] w-full bg-[#08090D] overflow-hidden">
                      <ResilientImage
                        src={winner.cover_image}
                        alt={`${winner.name} kapak görseli`}
                        fallbackTitle={winner.name}
                        className="w-full h-full object-cover object-center"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#101421] via-[#101421]/30 to-transparent" />
                      <div className="absolute bottom-3 left-4 right-4 flex items-end gap-3">
                        <ServerEmblem variant={winner.logo_variant} size="md" />
                        <div className="min-w-0 flex-1">
                          <h3 className="font-display text-xl sm:text-2xl font-bold text-[#F8F3E3] truncate">
                            {winner.name}
                          </h3>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#C9C3B8]">
                            <span className="font-medium text-[#E8C966]">{winner.server_type}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{winner.level_range}</span>
                            <span aria-hidden="true">·</span>
                            <span>{getStatusLabel(winner.status)}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Winner Description & Actions */}
                    <div className="p-4 sm:p-5 space-y-4">
                      {winner.short_description && (
                        <p className="text-xs sm:text-sm text-[#B8B2A6] leading-relaxed line-clamp-3">
                          {winner.short_description}
                        </p>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <button
                          type="button"
                          onClick={handleGoToWinner}
                          className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-gradient-to-r from-[#D4AF37] to-[#E8C966] text-[#08090D] text-xs sm:text-sm font-bold hover:brightness-105 transition-all cursor-pointer whitespace-nowrap"
                        >
                          <span>SUNUCUYA GİT</span>
                          <ArrowRight className="w-4 h-4 shrink-0" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleSpin()}
                          disabled={isSpinning || preparingSpin}
                          className="inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-xl bg-[#161B2B] border border-[#D4AF37]/45 text-[#F4E3A1] text-xs sm:text-sm font-semibold hover:bg-[#1E2438] hover:border-[#D4AF37] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <RefreshCw className="w-4 h-4 shrink-0" />
                          <span>TEKRAR ÇEVİR</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#101420]/90 p-5 sm:p-6 space-y-4">
                    <div className="flex items-center gap-2.5 text-[#E8C966]">
                      <Compass className="w-5 h-5 shrink-0" />
                      <h3 className="font-display text-lg font-bold text-[#F5F2EB]">
                        {isSpinning ? 'Sunucun Belirleniyor...' : 'Hangi Sunucuda Başlasam?'}
                      </h3>
                    </div>

                    <p className="text-xs sm:text-sm text-[#A8A298] leading-relaxed">
                      {isSpinning
                        ? 'Çark dönüyor! Okun üzerinde durduğu sunucu saniyeler içinde senin için önerilecek.'
                        : 'Kararsız kaldıysan Şans Çarkını çevir. Sistem, şu anda yayında olan bütün Metin2 sunucuları arasından rastgele bir sunucu seçer.'}
                    </p>

                    <div className="pt-3 border-t border-white/[0.07] space-y-2 text-xs text-[#9A958C]">
                      <div className="flex items-center justify-between gap-2">
                        <span>Çarktaki Yayında Sunucu</span>
                        <strong className="font-mono-tabular text-[#F5F2EB]">{total} Sunucu</strong>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>Seçim Yöntemi</span>
                        <strong className="text-[#E8C966]">Eşit Şans (Adil Rastgele)</strong>
                      </div>
                    </div>

                    {!isSpinning && (
                      <button
                        type="button"
                        onClick={() => void handleSpin()}
                        disabled={preparingSpin}
                        className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-[#D4AF37] text-[#08090D] text-xs sm:text-sm font-bold hover:bg-[#E8C966] transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <LuckyWheelMiniIcon className="w-4 h-4" />
                        <span>{preparingSpin ? 'Hazırlanıyor...' : 'ÇARKI ÇEVİR'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
