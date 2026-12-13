/**
 * Client display helpers — America/Chicago (CST/CDT).
 * Legacy D1 strings without a Z are treated as UTC.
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

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const normalized = s.includes('T') ? s : s.replace(' ', 'T');
  const d = new Date(`${normalized}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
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

/**
 * Relative label when recent; otherwise absolute Central.
 * e.g. '5 min ago', '2 hr ago', 'Dec 12, 2026, 8:53 PM CT'
 */
export function formatRelativeCentral(value, now = new Date()) {
  const d = parseUtc(value);
  const n = parseUtc(now) || new Date();
  if (!d) return '';
  const diffMs = n.getTime() - d.getTime();
  if (!Number.isFinite(diffMs)) return formatCentral(d);

  const sec = Math.round(diffMs / 1000);
  if (sec < 45) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.round(hr / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatCentral(d);
}

/** @deprecated Prefer formatCentral — kept as the app-wide display name. */
export function formatDate(value) {
  return formatCentral(value);
}
