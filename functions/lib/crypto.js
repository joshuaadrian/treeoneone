import { parseUtc } from './time.js';

export function randomId() {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256(value) {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string equality (equal length required for meaningful timing safety). */
export function timingSafeEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  const len = Math.max(left.length, right.length);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let i = 0; i < len; i += 1) {
    const x = left.charCodeAt(i) || 0;
    const y = right.charCodeAt(i) || 0;
    mismatch |= x ^ y;
  }
  return mismatch === 0;
}

export function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60_000);
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * 86_400_000);
}

export function toIso(date) {
  return date.toISOString();
}

export function isExpired(iso) {
  const d = parseUtc(iso);
  if (!d) return true;
  return d.getTime() <= Date.now();
}
