export const ISTANBUL_TIMEZONE = 'Europe/Istanbul';

const NAIVE_DATETIME_LOCAL_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EXPLICIT_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const SQLITE_UTC_DATETIME_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/;

const istanbulPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ISTANBUL_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const istanbulDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: ISTANBUL_TIMEZONE,
  day: '2-digit',
  month: 'long',
  year: 'numeric',
});

const istanbulDateTimeFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: ISTANBUL_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const istanbulShortDateFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: ISTANBUL_TIMEZONE,
  day: '2-digit',
  month: 'short',
});

export interface IstanbulDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
  monthKey: string;
  timeKey: string;
  dateTimeLocal: string;
}

function readPartsMap(date: Date): Record<string, number> {
  const parts = istanbulPartsFormatter.formatToParts(date);
  const out: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      out[part.type] = Number(part.value);
    }
  }
  return out;
}

/**
 * Converts wall-clock date/time components in Europe/Istanbul into exact UTC epoch milliseconds
 * without hardcoded hour offsets.
 */
export function istanbulWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  const targetUtcAsIfWall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  if (Number.isNaN(targetUtcAsIfWall)) return null;

  const firstProbe = readPartsMap(new Date(targetUtcAsIfWall));
  const firstObserved = Date.UTC(
    firstProbe.year,
    firstProbe.month - 1,
    firstProbe.day,
    firstProbe.hour,
    firstProbe.minute,
    firstProbe.second,
    ms
  );
  const firstOffset = firstObserved - targetUtcAsIfWall;
  let candidate = targetUtcAsIfWall - firstOffset;

  // Second pass guards against any transition boundary
  const secondProbe = readPartsMap(new Date(candidate));
  const secondObserved = Date.UTC(
    secondProbe.year,
    secondProbe.month - 1,
    secondProbe.day,
    secondProbe.hour,
    secondProbe.minute,
    secondProbe.second,
    ms
  );
  const drift = secondObserved - targetUtcAsIfWall;
  if (drift !== 0) {
    candidate -= drift;
  }

  return candidate;
}

/**
 * Parses an ISO string, SQLite UTC datetime string, or naive Europe/Istanbul input into UTC epoch ms.
 */
export function parseTimestampUtcMs(
  value: string | Date | number | null | undefined
): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const t = value.getTime();
    return Number.isNaN(t) ? null : t;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  const trimmed = value.trim();
  if (!trimmed) return null;

  if (EXPLICIT_TZ_RE.test(trimmed)) {
    const t = Date.parse(trimmed);
    return Number.isNaN(t) ? null : t;
  }

  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC
  if (SQLITE_UTC_DATETIME_RE.test(trimmed)) {
    const t = Date.parse(`${trimmed.replace(' ', 'T')}Z`);
    return Number.isNaN(t) ? null : t;
  }

  // Naive datetime-local ('YYYY-MM-DDTHH:mm') -> interpret as Europe/Istanbul
  const dtMatch = NAIVE_DATETIME_LOCAL_RE.exec(trimmed);
  if (dtMatch) {
    const [, y, m, d, hh, mm, ss = '0', mss = '0'] = dtMatch;
    return istanbulWallClockToUtcMs(
      Number(y),
      Number(m),
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss),
      Number(mss.padEnd(3, '0'))
    );
  }

  // Date-only ('YYYY-MM-DD') -> midnight Europe/Istanbul
  const dateMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateMatch) {
    const [, y, m, d] = dateMatch;
    return istanbulWallClockToUtcMs(Number(y), Number(m), Number(d), 0, 0, 0, 0);
  }

  const fallback = Date.parse(trimmed);
  return Number.isNaN(fallback) ? null : fallback;
}

/**
 * Parses a date or datetime string (including naive datetime-local inputs or discovery date + time)
 * using Europe/Istanbul when timezone is omitted, and returns a canonical UTC ISO string.
 */
export function parseIstanbulInputToUtcIso(
  value: string | Date | number | null | undefined,
  fallbackTimeHm?: string | null
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) {
      const timeMatch = /^(\d{2}):(\d{2})/.exec((fallbackTimeHm || '').trim());
      const [, y, m, d] = DATE_ONLY_RE.exec(trimmed)!;
      const hh = timeMatch ? Number(timeMatch[1]) : 20;
      const mm = timeMatch ? Number(timeMatch[2]) : 0;
      const ms = istanbulWallClockToUtcMs(Number(y), Number(m), Number(d), hh, mm, 0, 0);
      return ms !== null ? new Date(ms).toISOString() : null;
    }
  }
  const ms = parseTimestampUtcMs(value);
  return ms !== null ? new Date(ms).toISOString() : null;
}

export function getIstanbulParts(
  input: string | Date | number = Date.now()
): IstanbulDateParts {
  const ms = parseTimestampUtcMs(input) ?? Date.now();
  const map = readPartsMap(new Date(ms));
  const year = map.year;
  const month = map.month;
  const day = map.day;
  const hour = map.hour === 24 ? 0 : map.hour;
  const minute = map.minute;
  const second = map.second;

  const yStr = String(year).padStart(4, '0');
  const mStr = String(month).padStart(2, '0');
  const dStr = String(day).padStart(2, '0');
  const hhStr = String(hour).padStart(2, '0');
  const mmStr = String(minute).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateKey: `${yStr}-${mStr}-${dStr}`,
    monthKey: `${yStr}-${mStr}`,
    timeKey: `${hhStr}:${mmStr}`,
    dateTimeLocal: `${yStr}-${mStr}-${dStr}T${hhStr}:${mmStr}`,
  };
}

export function toIstanbulDateTimeLocal(
  input: string | Date | number | null | undefined
): string {
  if (input === null || input === undefined || input === '') return '';
  const ms = parseTimestampUtcMs(input);
  if (ms === null) return '';
  return getIstanbulParts(ms).dateTimeLocal;
}

export function fromIstanbulDateTimeLocal(input: string | null | undefined): string | null {
  if (!input || !input.trim()) return null;
  return parseIstanbulInputToUtcIso(input.trim());
}

export function formatDateIstanbul(input: string | Date | number): string {
  const ms = parseTimestampUtcMs(input);
  if (ms === null) return String(input);
  return istanbulDateFormatter.format(new Date(ms));
}

export function formatDateTimeIstanbul(input: string | Date | number): string {
  const ms = parseTimestampUtcMs(input);
  if (ms === null) return String(input);
  return istanbulDateTimeFormatter.format(new Date(ms));
}

export function formatShortDateIstanbul(input: string | Date | number): string {
  const ms = parseTimestampUtcMs(input);
  if (ms === null) return String(input);
  return istanbulShortDateFormatter.format(new Date(ms));
}

export function getIstanbulDateKey(input: string | Date | number = Date.now()): string {
  return getIstanbulParts(input).dateKey;
}

export function getIstanbulMonthKey(input: string | Date | number = Date.now()): string {
  return getIstanbulParts(input).monthKey;
}

export function getIstanbulIsoWeekKey(input: string | Date | number = Date.now()): string {
  const parts = getIstanbulParts(input);
  const utcCalendar = Date.UTC(parts.year, parts.month - 1, parts.day);
  const startOfYear = Date.UTC(parts.year, 0, 1);
  const dayOfYear = Math.floor((utcCalendar - startOfYear) / 86400000);
  const firstDayOfWeek = new Date(startOfYear).getUTCDay();
  const weekNum = Math.floor((dayOfYear + firstDayOfWeek) / 7);
  return `${parts.year}-W${String(weekNum).padStart(2, '0')}`;
}
