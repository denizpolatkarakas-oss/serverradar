import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isSafeStorageKey,
  type AdMediaStorageAdapter,
  type AllowedAdImageMime,
} from './storage-shared.ts';

const UPLOAD_ROOT = path.resolve(process.cwd(), 'data', 'ad-uploads');

function resolveConfinedPath(key: string): string | null {
  if (!isSafeStorageKey(key)) return null;
  const resolved = path.resolve(UPLOAD_ROOT, key);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) return null;
  return resolved;
}

export function createLocalMediaStorage(): AdMediaStorageAdapter {
  return {
    provider: 'local_fs',

    async putObject(key: string, data: Uint8Array, _mimeType: AllowedAdImageMime): Promise<void> {
      const targetPath = resolveConfinedPath(key);
      if (!targetPath) {
        throw new Error('Geçersiz dosya anahtarı.');
      }
      await fs.mkdir(UPLOAD_ROOT, { recursive: true });
      await fs.writeFile(targetPath, data);
    },

    async getObject(key: string): Promise<{ data: Uint8Array } | null> {
      const targetPath = resolveConfinedPath(key);
      if (!targetPath) return null;
      try {
        const buf = await fs.readFile(targetPath);
        return { data: new Uint8Array(buf) };
      } catch {
        return null;
      }
    },
  };
}
