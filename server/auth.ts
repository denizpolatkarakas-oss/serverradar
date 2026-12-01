import crypto from 'node:crypto';
import { isSafeStorageKey } from './storage-shared.ts';

let ephemeralSessionSecret: string | null = null;

export function resolveSessionSecret(
  explicitSecret?: string,
  fallbackMaterial?: string
): string | undefined {
  const override = explicitSecret?.trim();
  if (override && override.length >= 16) return override;
  const material = fallbackMaterial?.trim();
  if (material && material.length >= 16) {
    return crypto
      .createHmac('sha256', 'serverradar-session-signing-v1')
      .update(material)
      .digest('hex');
  }
  return undefined;
}

function getSessionSecret(secretOverride?: string): string {
  const override = secretOverride?.trim();
  if (override && override.length >= 16) return override;

  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  const resolvedFromProc = resolveSessionSecret(
    procEnv?.SESSION_SECRET,
    procEnv?.SUPABASE_SECRET_KEY
  );
  if (resolvedFromProc) return resolvedFromProc;

  if (!ephemeralSessionSecret) {
    ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSessionSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface TokenPayload {
  uid: string | number;
  role: 'user' | 'admin';
  exp: number;
}

export function signToken(
  userId: string | number,
  role: 'user' | 'admin',
  ttlSeconds = 60 * 60 * 24,
  secretOverride?: string
): string {
  const payload: TokenPayload = {
    uid: userId,
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifyToken(token: string, secretOverride?: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    const validUid = typeof decoded?.uid === 'number' || (typeof decoded?.uid === 'string' && decoded.uid.length > 0);
    if (!decoded || !validUid || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function slugifyTr(input: string): string {
  const map: Record<string, string> = {
    ç: 'c',
    Ç: 'c',
    ğ: 'g',
    Ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    Ö: 'o',
    ş: 's',
    Ş: 's',
    ü: 'u',
    Ü: 'u',
  };
  return input
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'sunucu';
}

export function sanitizeSafeUrl(value: string, allowRelativeAsset = false): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (allowRelativeAsset && !trimmed.includes('..') && !trimmed.includes('\\')) {
    if (trimmed.startsWith('/src/assets/images/')) {
      return trimmed;
    }
    if (trimmed.startsWith('/api/ads/media/')) {
      const storageKey = trimmed.slice('/api/ads/media/'.length).split('?')[0];
      if (isSafeStorageKey(storageKey)) {
        return `/api/ads/media/${storageKey}`;
      }
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeSafeTargetUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('/') &&
    !trimmed.startsWith('//') &&
    !trimmed.includes('\\') &&
    !/[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return trimmed;
  }
  return sanitizeSafeUrl(trimmed, false);
}

export function hashVisitorIdentifier(ip: string, userAgent: string): string {
  return crypto
    .createHash('sha256')
    .update(`${ip}::${userAgent}`)
    .digest('hex')
    .slice(0, 24);
}

export interface SupportGuestTokenPayload {
  sub: 'support_guest';
  jti: string;
  iat: number;
  exp: number;
}

export function hashSupportGuestToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signSupportGuestToken(
  ttlSeconds = 60 * 60 * 24 * 7,
  secretOverride?: string
): { token: string; tokenHash: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SupportGuestTokenPayload = {
    sub: 'support_guest',
    jti: crypto.randomBytes(18).toString('hex'),
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(`support-guest:${encoded}`)
    .digest('base64url');
  const token = `${encoded}.${signature}`;
  return {
    token,
    tokenHash: hashSupportGuestToken(token),
  };
}

export function verifySupportGuestToken(
  token: string,
  secretOverride?: string
): SupportGuestTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret(secretOverride))
    .update(`support-guest:${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SupportGuestTokenPayload;
    if (
      !decoded ||
      decoded.sub !== 'support_guest' ||
      typeof decoded.jti !== 'string' ||
      decoded.jti.length < 16 ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

