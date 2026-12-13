/**
 * Shared UTC / America/Chicago time helpers for API serialization,
 * daily caps, and server-side copy (email / push).
 *
 * D1 `datetime('now')` returns UTC wall time without a zone suffix
 * (e.g. '2026-12-13 03:07:12'). Treat those as UTC when parsing.
 */

export const APP_TZ = 'America/Chicago';

/**
 * Parse a Date, ISO string, or legacy D1 UTC datetime into a Date.
 * Bare 'YYYY-MM-DD HH:MM:SS' / 'YYYY-MM-DDTHH:MM:SS' (no Z/offset) → UTC.
 */
export function parseUtc(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const s = String(value).trim();
  if (!s) return null;

  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // Date-only
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const normalized = s.includes('T') ? s : s.replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Serialize any timestamp as ISO 8601 UTC with a trailing Z. */
export function toUtcIso(value) {
  const d = parseUtc(value);
  if (!d) return null;
  return d.toISOString();
}

/**
 * D1-friendly UTC datetime string ('YYYY-MM-DD HH:MM:SS') for comparing
 * against values written by datetime('now') or ISO strings in SQL.
 */
export function toD1UtcDatetime(value) {
  const d = parseUtc(value);
  if (!d) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function tzOffsetMs(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = {};
  for (const p of dtf.formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - date.getTime();
}

/** Convert a Central wall-clock civil time to a UTC Date. */
export function zonedTimeToUtc(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  timeZone = APP_TZ
) {
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = tzOffsetMs(new Date(utc), timeZone);
  utc = Date.UTC(year, month - 1, day, hour, minute, second) - offset;
  const offset2 = tzOffsetMs(new Date(utc), timeZone);
  return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - offset2);
}

/** Calendar day key in America/Chicago, e.g. '2026-12-12'. */
export function centralDayKey(date = new Date()) {
  const d = date instanceof Date ? date : parseUtc(date);
  if (!d) return null;
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * UTC [start, end) bounds for the America/Chicago calendar day
 * containing `date` (or for an explicit 'YYYY-MM-DD' key).
 */
export function centralDayUtcBounds(date = new Date()) {
  const key =
    typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? date
      : centralDayKey(date);
  if (!key) return null;
  const [y, m, d] = key.split('-').map(Number);
  const start = zonedTimeToUtc(y, m, d, 0, 0, 0, APP_TZ);
  // Next calendar day (handles month/year rollover via Date.UTC math on civil date)
  const nextCivil = new Date(Date.UTC(y, m - 1, d + 1));
  const end = zonedTimeToUtc(
    nextCivil.getUTCFullYear(),
    nextCivil.getUTCMonth() + 1,
    nextCivil.getUTCDate(),
    0,
    0,
    0,
    APP_TZ
  );
  return {
    key,
    start,
    end,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    startD1: toD1UtcDatetime(start),
    endD1: toD1UtcDatetime(end),
  };
}

/** Absolute Central display, e.g. 'Dec 12, 2026, 8:53 PM CT'. */
export function formatCentral(value, { suffix = true } = {}) {
  const d = parseUtc(value);
  if (!d) return '';
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
  return suffix ? `${formatted} CT` : formatted;
}
