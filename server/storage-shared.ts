import crypto from 'node:crypto';

export const AD_IMAGE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB

export type AllowedAdImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ValidatedAdImage {
  mimeType: AllowedAdImageMime;
  extension: 'jpg' | 'png' | 'webp';
  storageKey: string;
}

export interface AdMediaStorageAdapter {
  readonly provider: 'supabase_storage' | 'local_fs' | 'r2';
  putObject(key: string, data: Uint8Array, mimeType: AllowedAdImageMime): Promise<void>;
  getObject(key: string): Promise<{ data: Uint8Array; mimeType?: string } | null>;
}

const SAFE_STORAGE_KEY_REGEX = /^ad-\d+-[a-f0-9-]+\.(jpg|png|webp)$/;

export function isSafeStorageKey(key: string): boolean {
  return SAFE_STORAGE_KEY_REGEX.test(key);
}

export function detectImageSignature(
  bytes: Uint8Array
): { mimeType: AllowedAdImageMime; extension: 'jpg' | 'png' | 'webp' } | null {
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

  return null;
}

export function validateAdImageFile(
  bytes: Uint8Array,
  declaredMime: string | undefined | null,
  originalFilename?: string | null
): { ok: true; file: ValidatedAdImage } | { ok: false; error: string } {
  if (bytes.byteLength === 0) {
    return { ok: false, error: 'Boş dosya yüklenemez.' };
  }
  if (bytes.byteLength > AD_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      error: 'Görsel boyutu en fazla 4 MB olabilir.',
    };
  }

  const detected = detectImageSignature(bytes);
  if (!detected) {
    return {
      ok: false,
      error:
        'Geçersiz dosya içeriği. Yalnızca gerçek JPG, JPEG, PNG veya WebP görselleri yüklenebilir.',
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
    };
    if (ext && !allowedExtMap[detected.mimeType].includes(ext)) {
      return {
        ok: false,
        error: 'Dosya uzantısı ile gerçek görsel biçimi uyuşmuyor.',
      };
    }
  }

  const randomId = crypto.randomUUID();
  const storageKey = `ad-${Date.now()}-${randomId}.${detected.extension}`;

  return {
    ok: true,
    file: {
      mimeType: detected.mimeType,
      extension: detected.extension,
      storageKey,
    },
  };
}
