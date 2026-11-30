const DEFAULT_USER_AGENT = 'ServerRadarDiscoveryBot/1.0 (+https://serverradar.tr)';
const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 512 * 1024; // 512 KB cap per fetch for Cloudflare Workers safety

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isPrivateOrReservedIPv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && octets[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && octets[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && octets[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrBlockedHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '').trim();
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.arpa')
  ) {
    return true;
  }

  // Block integer / hex / octal IPv4 representations (e.g. 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) {
    return true;
  }

  const ipv4 = parseIPv4(host);
  if (ipv4) {
    return isPrivateOrReservedIPv4(ipv4);
  }

  // Block IPv6 private, loopback, link-local, or IPv4-mapped addresses
  if (host.includes(':')) {
    const clean = host.split('%')[0];
    if (clean === '::' || clean === '::1') return true;
    if (/^(fc|fd)[0-9a-f]{2}:/i.test(clean)) return true; // fc00::/7 ULA
    if (/^fe[89ab][0-9a-f]:/i.test(clean)) return true; // fe80::/10 link-local
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice(7);
      const mappedV4 = parseIPv4(mapped);
      if (mappedV4) return isPrivateOrReservedIPv4(mappedV4);
      return true;
    }
    return true; // Deny direct raw IPv6 literals for external crawling
  }

  // Must look like a public domain name with a TLD
  if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
    return true;
  }

  return false;
}

export function validateExternalCrawlUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) {
    return { ok: false, reason: 'URL boş veya çok uzun.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Geçersiz URL formatı.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: 'Yalnızca HTTP ve HTTPS protokollerine izin verilir.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL içinde kimlik bilgisi kullanılamaz.' };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return { ok: false, reason: 'Yalnızca standart web portları (80/443) desteklenir.' };
  }

  if (isPrivateOrBlockedHostname(parsed.hostname)) {
    return { ok: false, reason: 'Yerel ağ, özel IP veya dahili adreslere erişim engellendi (SSRF koruması).' };
  }

  return { ok: true, url: parsed };
}

export function canonicalDomainFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const check = validateExternalCrawlUrl(rawUrl);
  if (!check.ok) return null;
  return check.url.hostname.toLowerCase().replace(/^www\./, '');
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

export function sanitizePlainText(input: string | null | undefined, maxLen = 2000): string {
  if (!input) return '';
  const withoutScripts = input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const decoded = decodeHtmlEntities(withoutScripts)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return decoded.slice(0, maxLen);
}

export interface SafeFetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  blockedByChallenge?: boolean;
  error?: string;
}

async function readBodyWithCap(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    const txt = await res.text();
    return txt.slice(0, maxBytes);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
        }
        try {
          await reader.cancel();
        } catch {
          // ignore cancel errors
        }
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  const combined = new Uint8Array(chunks.reduce((acc, c) => acc + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

export function detectAccessChallenge(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 429) {
    return true;
  }
  const sample = body.slice(0, 8000);
  return (
    /Just a moment\.\.\./i.test(sample) ||
    /cf-browser-verification|cf_chl_opt|challenge-platform/i.test(sample) ||
    /Verify You're Human|g-recaptcha|hcaptcha\.com\/1\/api\.js/i.test(sample) ||
    /Please enable cookies|Attention Required! \| Cloudflare/i.test(sample)
  );
}

export async function safeFetchExternal(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    accept?: string;
    method?: 'GET' | 'HEAD';
    onSubrequest?: () => boolean;
  } = {}
): Promise<SafeFetchResult> {
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 6000, 1500), 10000);
  const method = options.method ?? 'GET';

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const check = validateExternalCrawlUrl(currentUrl);
    if (!check.ok) {
      return {
        ok: false,
        status: 0,
        finalUrl: currentUrl,
        contentType: '',
        body: '',
        error: check.reason,
      };
    }

    if (options.onSubrequest && !options.onSubrequest()) {
      return {
        ok: false,
        status: 0,
        finalUrl: check.url.toString(),
        contentType: '',
        body: '',
        error: 'SUBREQUEST_BUDGET_EXHAUSTED',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(check.url.toString(), {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept:
            options.accept ||
            'text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.7',
        },
      });
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error && err.name === 'AbortError'
        ? `İstek zaman aşımına uğradı (${timeoutMs} ms).`
        : err instanceof Error
          ? err.message
          : 'Ağ hatası oluştu.';
      return {
        ok: false,
        status: 0,
        finalUrl: check.url.toString(),
        contentType: '',
        body: '',
        error: msg,
      };
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        return {
          ok: false,
          status: res.status,
          finalUrl: check.url.toString(),
          contentType: '',
          body: '',
          error: 'Yönlendirme hedefi eksik.',
        };
      }
      try {
        currentUrl = new URL(loc, check.url).toString();
      } catch {
        return {
          ok: false,
          status: res.status,
          finalUrl: check.url.toString(),
          contentType: '',
          body: '',
          error: 'Geçersiz yönlendirme adresi.',
        };
      }
      continue;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (method === 'HEAD') {
      return {
        ok: res.status >= 200 && res.status < 400,
        status: res.status,
        finalUrl: check.url.toString(),
        contentType,
        body: '',
      };
    }

    const allowedText =
      !contentType ||
      contentType.includes('text/') ||
      contentType.includes('xml') ||
      contentType.includes('rss') ||
      contentType.includes('atom') ||
      contentType.includes('json') ||
      contentType.includes('xhtml');

    if (!allowedText) {
      return {
        ok: false,
        status: res.status,
        finalUrl: check.url.toString(),
        contentType,
        body: '',
        error: `Desteklenmeyen içerik türü: ${contentType.slice(0, 60)}`,
      };
    }

    const body = await readBodyWithCap(res, MAX_RESPONSE_BYTES);
    const blocked = detectAccessChallenge(res.status, body);

    return {
      ok: res.ok && !blocked,
      status: res.status,
      finalUrl: check.url.toString(),
      contentType,
      body,
      blockedByChallenge: blocked,
      error: blocked
        ? `Kaynak erişim koruması veya CAPTCHA nedeniyle atlandı (HTTP ${res.status}).`
        : !res.ok
          ? `HTTP ${res.status} hatası.`
          : undefined,
    };
  }

  return {
    ok: false,
    status: 0,
    finalUrl: currentUrl,
    contentType: '',
    body: '',
    error: 'Çok fazla yönlendirme (maksimum 3).',
  };
}

export interface RobotsPolicy {
  disallowedPrefixes: string[];
}

export function parseRobotsTxt(rawRobots: string): RobotsPolicy {
  const lines = rawRobots.split(/\r?\n/);
  let currentGroupMatches = false;
  let seenDirectiveInGroup = false;
  const specificDisallows: string[] = [];
  const wildcardDisallows: string[] = [];
  let inSpecificAgent = false;
  let inWildcardAgent = false;

  for (const rawLine of lines) {
    const line = rawLine.split('#')[0].trim();
    if (!line) {
      currentGroupMatches = false;
      seenDirectiveInGroup = false;
      inSpecificAgent = false;
      inWildcardAgent = false;
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === 'user-agent') {
      if (seenDirectiveInGroup) {
        currentGroupMatches = false;
        seenDirectiveInGroup = false;
        inSpecificAgent = false;
        inWildcardAgent = false;
      }
      const agent = val.toLowerCase();
      if (agent === 'serverradardiscoverybot') {
        inSpecificAgent = true;
        currentGroupMatches = true;
      } else if (agent === '*') {
        inWildcardAgent = true;
        currentGroupMatches = true;
      }
      continue;
    }

    seenDirectiveInGroup = true;
    if (!currentGroupMatches) continue;

    if (key === 'disallow' && val) {
      if (inSpecificAgent) specificDisallows.push(val);
      else if (inWildcardAgent) wildcardDisallows.push(val);
    }
  }

  return {
    disallowedPrefixes: specificDisallows.length > 0 ? specificDisallows : wildcardDisallows,
  };
}

export function isPathAllowedByRobots(policy: RobotsPolicy, pathname: string): boolean {
  for (const prefix of policy.disallowedPrefixes) {
    if (prefix === '/') return false;
    const cleanPrefix = prefix.replace(/\*.*$/, '');
    if (cleanPrefix && pathname.startsWith(cleanPrefix)) {
      return false;
    }
  }
  return true;
}

export async function fetchRobotsPolicy(
  originUrl: string,
  cache: Map<string, RobotsPolicy>,
  timeoutMs = 3500,
  onSubrequest?: () => boolean
): Promise<RobotsPolicy> {
  let origin: string;
  try {
    origin = new URL(originUrl).origin;
  } catch {
    return { disallowedPrefixes: [] };
  }

  const cached = cache.get(origin);
  if (cached) return cached;

  const res = await safeFetchExternal(`${origin}/robots.txt`, {
    timeoutMs,
    accept: 'text/plain,*/*',
    onSubrequest,
  });

  if (res.error === 'SUBREQUEST_BUDGET_EXHAUSTED') {
    return { disallowedPrefixes: [] };
  }

  const policy = res.ok && res.body ? parseRobotsTxt(res.body) : { disallowedPrefixes: [] };
  cache.set(origin, policy);
  return policy;
}
