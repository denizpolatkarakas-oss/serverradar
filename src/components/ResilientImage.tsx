import { Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { resolveLocalImageWebpVariants } from '../../shared/imageVariants.ts';
import { getAuthToken, isGifUrl } from '../lib/api.ts';

interface ResilientImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  useBearerAuth?: boolean;
  eager?: boolean;
  fetchPriority?: 'high' | 'low' | 'auto';
  width?: number;
  height?: number;
  sizes?: string;
}

export function ResilientImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  useBearerAuth = false,
  eager = false,
  fetchPriority,
  width,
  height,
  sizes,
}: ResilientImageProps) {
  const [failed, setFailed] = useState(false);
  const [resolvedSrc, setResolvedSrc] = useState<string>(src);
  const [detectedMime, setDetectedMime] = useState<string>('');

  const isGifSource = isGifUrl(src) || detectedMime === 'image/gif';

  useEffect(() => {
    setFailed(false);
    setDetectedMime('');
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

  const webpVariants =
    !useBearerAuth && !isGifSource ? resolveLocalImageWebpVariants(resolvedSrc) : null;
  const imgElement = (
    <img
      src={resolvedSrc}
      alt={alt}
      width={width}
      height={height}
      referrerPolicy="no-referrer"
      decoding={isGifSource ? 'auto' : 'async'}
      loading={eager || isGifSource ? 'eager' : 'lazy'}
      fetchPriority={fetchPriority}
      onError={() => setFailed(true)}
      className={className}
    />
  );

  if (webpVariants) {
    return (
      <picture className="contents">
        <source
          srcSet={`${webpVariants.webp720} 720w, ${webpVariants.webp1376} 1376w`}
          sizes={sizes || '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 640px'}
          type="image/webp"
        />
        {imgElement}
      </picture>
    );
  }

  return imgElement;
}
