import crypto from 'node:crypto';
import type { AdAreaKey, AdPlacementSlotKey, SellableAdProductKey } from './store-types.ts';

export const AD_IMAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB (JPG, PNG, WebP)
export const AD_GIF_MAX_BYTES = 6 * 1024 * 1024; // 6 MB (GIF / Animasyonlu GIF)

export type AllowedAdImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export const GIF_ENABLED_AD_AREAS = new Set<AdAreaKey>([
  'top_banner',
  'right_sidebar',
  'left_sidebar',
]);

export const GIF_ENABLED_SLOT_KEYS = new Set<AdPlacementSlotKey>([
  'desktop_top',
  'mobile_top',
  'desktop_right',
  'mobile_inline',
  'desktop_left',
]);

export const GIF_ENABLED_PRODUCT_KEYS = new Set<SellableAdProductKey>(['wide_package']);

export function isGifAllowedForAreaKey(areaKey: string | null | undefined): boolean {
  if (!areaKey) return false;
  return GIF_ENABLED_AD_AREAS.has(areaKey.trim() as AdAreaKey);
}

export function isGifAllowedForSlotKey(slotKey: string | null | undefined): boolean {
  if (!slotKey) return false;
  const clean = slotKey.trim();
  return (
    GIF_ENABLED_SLOT_KEYS.has(clean as AdPlacementSlotKey) ||
    GIF_ENABLED_AD_AREAS.has(clean as AdAreaKey)
  );
}

export function isGifAllowedForProductKey(productKey: string | null | undefined): boolean {
  if (!productKey) return false;
  const clean = productKey.trim();
  return (
    GIF_ENABLED_PRODUCT_KEYS.has(clean as SellableAdProductKey) ||
    GIF_ENABLED_AD_AREAS.has(clean as AdAreaKey)
  );
}

export function isGifImageReference(value: string | null | undefined): boolean {
  if (!value) return false;
  const clean = value.trim().split('#')[0]?.split('?')[0]?.toLowerCase() || '';
  return clean.endsWith('.gif');
}

export interface GifInspectionResult {
  valid: boolean;
  isAnimated: boolean;
  frameCount: number;
  width: number;
  height: number;
  error?: string;
}

export interface ValidatedAdImage {
  mimeType: AllowedAdImageMime;
  extension: 'jpg' | 'png' | 'webp' | 'gif';
  storageKey: string;
  isAnimated: boolean;
  frameCount: number;
  width: number | null;
  height: number | null;
}

export interface AdMediaStorageAdapter {
  readonly provider: 'supabase_storage' | 'local_fs' | 'r2';
  putObject(key: string, data: Uint8Array, mimeType: AllowedAdImageMime): Promise<void>;
  getObject(key: string): Promise<{ data: Uint8Array; mimeType?: string } | null>;
}

const SAFE_STORAGE_KEY_REGEX = /^ad-\d+-[a-f0-9-]+\.(jpg|png|webp|gif)$/;

export function isSafeStorageKey(key: string): boolean {
  return SAFE_STORAGE_KEY_REGEX.test(key);
}

export function detectImageSignature(
  bytes: Uint8Array
): { mimeType: AllowedAdImageMime; extension: 'jpg' | 'png' | 'webp' | 'gif' } | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: 'image/png', extension: 'png' };
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }

  // GIF: GIF87a or GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { mimeType: 'image/gif', extension: 'gif' };
  }

  return null;
}

export function inspectGifBinary(bytes: Uint8Array): GifInspectionResult {
  const invalid = (error: string): GifInspectionResult => ({
    valid: false,
    isAnimated: false,
    frameCount: 0,
    width: 0,
    height: 0,
    error,
  });

  if (bytes.length < 14) {
    return invalid('Geçersiz veya eksik GIF dosya başlığı.');
  }

  const isGif87a =
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    bytes[4] === 0x37 &&
    bytes[5] === 0x61;
  const isGif89a =
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    bytes[4] === 0x39 &&
    bytes[5] === 0x61;

  if (!isGif87a && !isGif89a) {
    return invalid('Dosya gerçek GIF87a/GIF89a imzasına sahip değil.');
  }

  const width = bytes[6] | (bytes[7] << 8);
  const height = bytes[8] | (bytes[9] << 8);
  if (width < 1 || height < 1 || width > 8192 || height > 8192) {
    return invalid('GIF görsel boyutları geçersiz.');
  }

  const packed = bytes[10];
  let pos = 13;

  // Global Color Table (if bit 7 set)
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    pos += gctSize;
    if (pos > bytes.length) {
      return invalid('GIF renk tablosu bozuk veya eksik.');
    }
  }

  let frameCount = 0;
  let reachedTrailer = false;

  const skipSubBlocks = (): boolean => {
    while (pos < bytes.length) {
      const subLen = bytes[pos++];
      if (subLen === 0) return true;
      pos += subLen;
      if (pos > bytes.length) return false;
    }
    return false;
  };

  while (pos < bytes.length) {
    const introducer = bytes[pos++];

    if (introducer === 0x3b) {
      reachedTrailer = true;
      break;
    }

    if (introducer === 0x21) {
      // Extension block
      if (pos >= bytes.length) {
        return invalid('GIF uzantı bloğu eksik.');
      }
      pos++; // extension label
      if (!skipSubBlocks()) {
        return invalid('GIF uzantı veri blokları bozuk.');
      }
      continue;
    }

    if (introducer === 0x2c) {
      // Image Descriptor (9 bytes)
      if (pos + 9 > bytes.length) {
        return invalid('GIF kare başlığı bozuk.');
      }
      const imgW = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const imgH = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      if (imgW < 1 || imgH < 1) {
        return invalid('GIF kare boyutları geçersiz.');
      }

      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
        pos += lctSize;
        if (pos > bytes.length) {
          return invalid('GIF yerel renk tablosu eksik.');
        }
      }

      if (pos >= bytes.length) {
        return invalid('GIF sıkıştırma başlığı eksik.');
      }
      const lzwMinCodeSize = bytes[pos++];
      if (lzwMinCodeSize < 1 || lzwMinCodeSize > 12) {
        return invalid('GIF LZW kod boyutu geçersiz.');
      }

      if (!skipSubBlocks()) {
        return invalid('GIF kare piksel verisi bozuk.');
      }

      frameCount++;
      if (frameCount > 5000) {
        return invalid('GIF kare sayısı güvenli sınırı aşıyor.');
      }
      continue;
    }

    return invalid('GIF dosya yapısı bozuk veya desteklenmeyen veri içeriyor.');
  }

  if (!reachedTrailer || frameCount < 1) {
    return invalid('Geçerli GIF karesi veya sonlandırma işareti bulunamadı.');
  }

  // Reject unexpected payloads hidden after GIF trailer (allow harmless trailing NUL/whitespace)
  for (let i = pos; i < bytes.length; i++) {
    const b = bytes[i];
    if (b !== 0x00 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x20) {
      return invalid('GIF dosyasının sonunda geçersiz ek veri tespit edildi.');
    }
  }

  return {
    valid: true,
    isAnimated: frameCount >= 2,
    frameCount,
    width,
    height,
  };
}

function containsMarkupOrScriptSignature(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 512);
  let ascii = '';
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) continue;
    if (b >= 32 && b <= 126) {
      ascii += String.fromCharCode(b).toLowerCase();
    } else if (b === 9 || b === 10 || b === 13) {
      ascii += ' ';
    }
  }
  const trimmed = ascii.trimStart();
  return (
    trimmed.startsWith('<svg') ||
    trimmed.startsWith('<?xml') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<script') ||
    ascii.includes('<script') ||
    ascii.includes('<svg') ||
    ascii.includes('javascript:')
  );
}

export function validateAdImageFile(
  bytes: Uint8Array,
  declaredMime: string | undefined | null,
  originalFilename?: string | null,
  options?: { allowGif?: boolean }
): { ok: true; file: ValidatedAdImage } | { ok: false; error: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Boş dosya yüklenemez.' };
  }

  if (containsMarkupOrScriptSignature(bytes)) {
    return {
      ok: false,
      error: 'SVG, HTML veya çalıştırılabilir betik içeren dosyalar güvenlik nedeniyle reddedildi.',
    };
  }

  const detected = detectImageSignature(bytes);
  if (!detected) {
    return {
      ok: false,
      error:
        'Geçersiz dosya içeriği. Yalnızca gerçek JPG, JPEG, PNG, WebP veya izin verilen alanlar için GIF görselleri yüklenebilir.',
    };
  }

  if (detected.mimeType === 'image/gif' && options?.allowGif === false) {
    return {
      ok: false,
      error:
        'GIF formatı yalnızca Üst Banner, Sol Sidebar ve Sağ Sidebar reklam alanlarında kullanılabilir.',
    };
  }

  const maxAllowedBytes =
    detected.mimeType === 'image/gif' ? AD_GIF_MAX_BYTES : AD_IMAGE_MAX_BYTES;
  if (bytes.byteLength > maxAllowedBytes) {
    return {
      ok: false,
      error:
        detected.mimeType === 'image/gif'
          ? 'GIF reklam dosyası en fazla 6 MB olabilir.'
          : 'Görsel boyutu en fazla 4 MB olabilir.',
    };
  }

  const cleanDeclared = String(declaredMime || '')
    .trim()
    .toLowerCase();
  const normalizedDeclared = cleanDeclared === 'image/jpg' ? 'image/jpeg' : cleanDeclared;
  if (normalizedDeclared && normalizedDeclared !== detected.mimeType) {
    return {
      ok: false,
      error: 'Dosya MIME türü ile gerçek dosya içeriği eşleşmiyor.',
    };
  }

  if (originalFilename) {
    const ext = originalFilename.split('.').pop()?.toLowerCase() || '';
    const allowedExtMap: Record<AllowedAdImageMime, string[]> = {
      'image/jpeg': ['jpg', 'jpeg'],
      'image/png': ['png'],
      'image/webp': ['webp'],
      'image/gif': ['gif'],
    };
    if (ext && !allowedExtMap[detected.mimeType].includes(ext)) {
      return {
        ok: false,
        error: 'Dosya uzantısı ile gerçek görsel biçimi uyuşmuyor.',
      };
    }
  }

  let isAnimated = false;
  let frameCount = 1;
  let width: number | null = null;
  let height: number | null = null;

  if (detected.mimeType === 'image/gif') {
    const gifInfo = inspectGifBinary(bytes);
    if (!gifInfo.valid) {
      return {
        ok: false,
        error: gifInfo.error || 'Geçersiz veya bozuk GIF dosyası.',
      };
    }
    isAnimated = gifInfo.isAnimated;
    frameCount = gifInfo.frameCount;
    width = gifInfo.width;
    height = gifInfo.height;
  }

  const randomId = crypto.randomUUID();
  const storageKey = `ad-${Date.now()}-${randomId}.${detected.extension}`;

  return {
    ok: true,
    file: {
      mimeType: detected.mimeType,
      extension: detected.extension,
      storageKey,
      isAnimated,
      frameCount,
      width,
      height,
    },
  };
}
