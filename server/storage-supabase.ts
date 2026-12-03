import {
  AD_GIF_MAX_BYTES,
  isSafeStorageKey,
  type AdMediaStorageAdapter,
  type AllowedAdImageMime,
} from './storage-shared.ts';
import { getSupabaseServerClient, type SupabaseRuntimeEnv } from './supabase.ts';

const SUPABASE_BUCKET_NAME = 'ad-banners';
const ALLOWED_BUCKET_MIMES: AllowedAdImageMime[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
];

export interface R2BucketLike {
  put(
    key: string,
    value: Uint8Array | ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<{
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
}

export function createR2MediaStorage(bucket: R2BucketLike): AdMediaStorageAdapter {
  return {
    provider: 'r2',

    async putObject(key: string, data: Uint8Array, mimeType: AllowedAdImageMime): Promise<void> {
      if (!isSafeStorageKey(key)) throw new Error('Geçersiz dosya anahtarı.');
      await bucket.put(key, data, { httpMetadata: { contentType: mimeType } });
    },

    async getObject(key: string): Promise<{ data: Uint8Array; mimeType?: string } | null> {
      if (!isSafeStorageKey(key)) return null;
      const obj = await bucket.get(key);
      if (!obj) return null;
      const buf = await obj.arrayBuffer();
      return {
        data: new Uint8Array(buf),
        mimeType: obj.httpMetadata?.contentType,
      };
    },
  };
}

export function createSupabaseMediaStorage(
  getEnv?: () => SupabaseRuntimeEnv
): AdMediaStorageAdapter {
  let bucketEnsured = false;

  async function ensureBucket() {
    if (bucketEnsured) return;
    const supabase = getSupabaseServerClient(getEnv?.());
    const { data: buckets, error } = await supabase.storage.listBuckets();
    const existing = !error ? buckets?.find((b) => b.name === SUPABASE_BUCKET_NAME) : undefined;
    if (existing) {
      const currentMimes = Array.isArray(existing.allowed_mime_types)
        ? existing.allowed_mime_types
        : [];
      const currentLimit = Number(existing.file_size_limit || 0);
      if (!currentMimes.includes('image/gif') || currentLimit < AD_GIF_MAX_BYTES) {
        await supabase.storage.updateBucket(SUPABASE_BUCKET_NAME, {
          public: false,
          fileSizeLimit: AD_GIF_MAX_BYTES,
          allowedMimeTypes: ALLOWED_BUCKET_MIMES,
        });
      }
      bucketEnsured = true;
      return;
    }
    const { error: createErr } = await supabase.storage.createBucket(SUPABASE_BUCKET_NAME, {
      public: false,
      fileSizeLimit: AD_GIF_MAX_BYTES,
      allowedMimeTypes: ALLOWED_BUCKET_MIMES,
    });
    if (createErr && !createErr.message.toLowerCase().includes('already exists')) {
      throw new Error(`Supabase Storage bucket hatası: ${createErr.message}`);
    }
    bucketEnsured = true;
  }

  return {
    provider: 'supabase_storage',

    async putObject(key: string, data: Uint8Array, mimeType: AllowedAdImageMime): Promise<void> {
      if (!isSafeStorageKey(key)) throw new Error('Geçersiz dosya anahtarı.');
      await ensureBucket();
      const supabase = getSupabaseServerClient(getEnv?.());
      const { error } = await supabase.storage.from(SUPABASE_BUCKET_NAME).upload(key, data, {
        contentType: mimeType,
        upsert: false,
      });
      if (error) {
        throw new Error(`Görsel yükleme hatası: ${error.message}`);
      }
    },

    async getObject(key: string): Promise<{ data: Uint8Array; mimeType?: string } | null> {
      if (!isSafeStorageKey(key)) return null;
      const supabase = getSupabaseServerClient(getEnv?.());
      const { data, error } = await supabase.storage.from(SUPABASE_BUCKET_NAME).download(key);
      if (error || !data) return null;
      const buf = await data.arrayBuffer();
      return {
        data: new Uint8Array(buf),
        mimeType: data.type || undefined,
      };
    },
  };
}
