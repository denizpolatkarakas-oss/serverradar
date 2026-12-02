import { parseTimestampUtcMs } from '../shared/timezone.ts';

/**
 * Merkezi Açma/Kapatma Anahtarı (Kill Switch)
 * Otomatik oy ve gösterim sistemini kod düzeyinde veya AUTO_METRICS_ENABLED ortam
 * değişkeni (true/false) ile tek noktadan devre dışı bırakabilirsiniz.
 * Kapatıldığında yeni artış yapılmaz; mevcut sayılar korunur ve gerçek kullanıcı
 * oyları/gösterimleri normal şekilde çalışmaya devam eder.
 */
export const AUTO_METRICS_DEFAULT_ENABLED = true;

export interface AutoMetricsStage {
  stage: 1 | 2 | 3 | 4 | 5;
  label: string;
  delayMs: number;
  voteMin: number;
  voteMax: number;
  viewMin: number;
  viewMax: number;
}

export const AUTO_METRICS_STAGES: readonly AutoMetricsStage[] = [
  {
    stage: 1,
    label: '10 dakika',
    delayMs: 10 * 60 * 1000,
    voteMin: 30,
    voteMax: 40,
    viewMin: 113,
    viewMax: 150,
  },
  {
    stage: 2,
    label: '1 saat',
    delayMs: 60 * 60 * 1000,
    voteMin: 110,
    voteMax: 140,
    viewMin: 311,
    viewMax: 324,
  },
  {
    stage: 3,
    label: '5 saat',
    delayMs: 5 * 60 * 60 * 1000,
    voteMin: 350,
    voteMax: 370,
    viewMin: 543,
    viewMax: 645,
  },
  {
    stage: 4,
    label: '12 saat',
    delayMs: 12 * 60 * 60 * 1000,
    voteMin: 819,
    voteMax: 870,
    viewMin: 1995,
    viewMax: 2190,
  },
  {
    stage: 5,
    label: '24 saat',
    delayMs: 24 * 60 * 60 * 1000,
    voteMin: 1240,
    voteMax: 1454,
    viewMin: 2985,
    viewMax: 3405,
  },
] as const;

export const MAX_AUTO_METRICS_STAGE = 5;

function parseEnvBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return null;
  const norm = raw.trim().toLowerCase();
  if (!norm) return null;
  if (norm === 'false' || norm === '0' || norm === 'off' || norm === 'no' || norm === 'disabled') {
    return false;
  }
  if (norm === 'true' || norm === '1' || norm === 'on' || norm === 'yes' || norm === 'enabled') {
    return true;
  }
  return null;
}

export function isAutoMetricsEnabled(override?: string | boolean | null): boolean {
  const parsedOverride = parseEnvBoolean(override);
  if (parsedOverride !== null) {
    return parsedOverride;
  }
  const procEnv = (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env;
  const parsedEnv = parseEnvBoolean(procEnv?.AUTO_METRICS_ENABLED);
  if (parsedEnv !== null) {
    return parsedEnv;
  }
  return AUTO_METRICS_DEFAULT_ENABLED;
}

/**
 * Node.js 22 ve Cloudflare Workers ile tam uyumlu Web Crypto tabanlı
 * önyargısız (uniform) rastgele tam sayı üreticisi [min, max].
 */
export function secureRandomInt(min: number, max: number): number {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  if (hi <= lo) return lo;

  const span = hi - lo + 1;
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const maxUint32 = 0xffffffff;
    const limit = maxUint32 - (maxUint32 % span);
    const buf = new Uint32Array(1);
    while (true) {
      cryptoApi.getRandomValues(buf);
      const val = buf[0];
      if (val < limit) {
        return lo + (val % span);
      }
    }
  }

  return lo + Math.floor(Math.random() * span);
}

/**
 * Bir aşama için belirtilen aralıktan doğal görünümlü, diğer sunuculardan mümkün olduğunca
 * farklı ve bir önceki aşama değerinden asla düşük olmayan rastgele tam sayı seçer.
 */
export function pickStageMetricValue(
  min: number,
  max: number,
  prevAutoValue: number,
  avoidValues?: Set<number>
): number {
  const safeFloor = Math.max(0, Math.floor(prevAutoValue));
  const lo = Math.max(Math.floor(min), safeFloor);
  const hi = Math.max(lo, Math.floor(max));
  const span = hi - lo + 1;

  if (span <= 1) {
    avoidValues?.add(lo);
    return lo;
  }

  // Tercihen yuvarlak 50 katlarından ve diğer sunucularla çakışan değerlerden kaçın
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const candidate = secureRandomInt(lo, hi);
    if (span >= 15 && candidate % 50 === 0) continue;
    if (avoidValues && avoidValues.has(candidate)) continue;
    avoidValues?.add(candidate);
    return candidate;
  }

  // Yuvarlak sayı kısıtını gevşeterek sadece çakışmayı önle
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidate = secureRandomInt(lo, hi);
    if (avoidValues && avoidValues.has(candidate)) continue;
    avoidValues?.add(candidate);
    return candidate;
  }

  const fallback = secureRandomInt(lo, hi);
  avoidValues?.add(fallback);
  return fallback;
}

/**
 * Sunucunun oluşturulma zamanına göre (created_at) şu ana kadar hak kazanılmış
 * en yüksek aşamayı (0..5) döndürür.
 */
export function getDueStageNumber(
  createdAt: string | Date | number | null | undefined,
  nowMs = Date.now()
): number {
  const createdMs = parseTimestampUtcMs(createdAt);
  if (createdMs === null || !Number.isFinite(nowMs)) return 0;
  const elapsedMs = nowMs - createdMs;
  if (elapsedMs < 0) return 0;

  let due = 0;
  for (const stageDef of AUTO_METRICS_STAGES) {
    if (elapsedMs >= stageDef.delayMs) {
      due = stageDef.stage;
    } else {
      break;
    }
  }
  return due;
}

export interface ComputedAutoMetricsStep {
  stage: number;
  nextAutoVotes: number;
  nextAutoViews: number;
  voteDelta: number;
  viewDelta: number;
}

export function computeAutoMetricsStep(
  stageNumber: number,
  prevAutoVotes: number,
  prevAutoViews: number,
  avoidVotes?: Set<number>,
  avoidViews?: Set<number>
): ComputedAutoMetricsStep | null {
  const stageDef = AUTO_METRICS_STAGES.find((s) => s.stage === stageNumber);
  if (!stageDef) return null;

  const safePrevVotes = Math.max(0, Math.floor(prevAutoVotes));
  const safePrevViews = Math.max(0, Math.floor(prevAutoViews));

  const nextAutoVotes = pickStageMetricValue(
    stageDef.voteMin,
    stageDef.voteMax,
    safePrevVotes,
    avoidVotes
  );
  const nextAutoViews = pickStageMetricValue(
    stageDef.viewMin,
    stageDef.viewMax,
    safePrevViews,
    avoidViews
  );

  return {
    stage: stageDef.stage,
    nextAutoVotes,
    nextAutoViews,
    voteDelta: Math.max(0, nextAutoVotes - safePrevVotes),
    viewDelta: Math.max(0, nextAutoViews - safePrevViews),
  };
}
