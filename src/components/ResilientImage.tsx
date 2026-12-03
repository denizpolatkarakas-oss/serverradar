import { Shield } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getAuthToken, isGifUrl } from '../lib/api.ts';

interface ResilientImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  useBearerAuth?: boolean;
  respectReducedMotion?: boolean;
}

function usePrefersReducedMotion(enabled: boolean): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) {
      setReduced(false);
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [enabled]);

  return reduced;
}

export function ResilientImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  useBearerAuth = false,
  respectReducedMotion = false,
}: ResilientImageProps) {
  const [failed, setFailed] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState<string>(src);
  const [detectedMime, setDetectedMime] = useState<string>('');
  const [pausedFrameReady, setPausedFrameReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const prefersReducedMotion = usePrefersReducedMotion(respectReducedMotion);
  const isGifSource = isGifUrl(src) || detectedMime === 'image/gif';
  const shouldFreezeGif = Boolean(respectReducedMotion && prefersReducedMotion && isGifSource);

  useEffect(() => {
    setFailed(false);
    setDetectedMime('');
    setPausedFrameReady(false);
    if (!src) {
      setResolvedSrc('');
      return;
    }

    const shouldFetchWithBearer =
      useBearerAuth && src.startsWith('/api/ads/media/') && Boolean(getAuthToken());

    if (!shouldFetchWithBearer) {
      setResolvedSrc(src);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;
    const token = getAuthToken();

    fetch(src, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('Image load failed');
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setDetectedMime(blob.type || '');
          setResolvedSrc(objectUrl);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src, useBearerAuth]);

  const handleImageLoad = () => {
    if (!shouldFreezeGif || !imgRef.current || !canvasRef.current) {
      setPausedFrameReady(false);
      return;
    }
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img.naturalWidth || !img.naturalHeight) return;
    try {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        setPausedFrameReady(true);
      }
    } catch {
      setPausedFrameReady(false);
    }
  };

  useEffect(() => {
    if (!shouldFreezeGif) {
      setPausedFrameReady(false);
    } else if (imgRef.current?.complete) {
      handleImageLoad();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldFreezeGif, resolvedSrc]);

  if (!src || !resolvedSrc || failed) {
    return (
      <div
        className={`min-h-[120px] flex flex-col items-center justify-center bg-gradient-to-br from-[#121622] via-[#0B0D14] to-[#1A1114] text-[#9A958C] border border-white/[0.06] ${className}`}
        role="img"
        aria-label={alt}
      >
        <Shield className="w-8 h-8 text-[#D4AF37]/50 mb-2" />
        {fallbackTitle && (
          <span className="font-display text-xs tracking-wider text-[#D4AF37]/80 px-4 text-center truncate max-w-full">
            {fallbackTitle}
          </span>
        )}
      </div>
    );
  }

  return (
    <>
      {shouldFreezeGif && (
        <canvas
          ref={canvasRef}
          aria-label={alt}
          role="img"
          className={pausedFrameReady ? className : 'hidden'}
        />
      )}
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        decoding="async"
        onLoad={handleImageLoad}
        onError={() => setFailed(true)}
        className={shouldFreezeGif && pausedFrameReady ? 'hidden' : className}
        loading="lazy"
      />
    </>
  );
}
