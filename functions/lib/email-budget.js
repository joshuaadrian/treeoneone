import { centralDayKey } from './time.js';
import { envInt } from './usage.js';

export function getEmailCaps(env) {
  return {
    /** Global Resend budget — stay under free 100/day. */
    maxPerDay: envInt(env, 'EMAIL_DAILY_CAP', 80),
    /** Last N sends reserved for auth PIN emails. */
    authReserve: envInt(env, 'EMAIL_AUTH_RESERVE', 20),
  };
}

/**
 * @param {'auth'|'notify'} purpose
 * @returns {Promise<boolean>} true if a send slot was claimed
 */
export async function claimEmailSend(env, purpose = 'notify') {
  const caps = getEmailCaps(env);
  // Daily email budget resets at midnight America/Chicago.
  const day = centralDayKey();
  const row = await env.DB.prepare(
    `SELECT emails_today, emails_day FROM usage_totals WHERE id = 1`
  ).first();

  let used = 0;
  if (row?.emails_day === day) used = row.emails_today || 0;

  if (used >= caps.maxPerDay) return false;
  if (purpose !== 'auth' && used >= caps.maxPerDay - caps.authReserve) return false;

  if (row?.emails_day === day) {
    await env.DB.prepare(
      `UPDATE usage_totals
       SET emails_today = emails_today + 1, updated_at = datetime('now')
       WHERE id = 1`
    ).run();
  } else {
    await env.DB.prepare(
      `UPDATE usage_totals
       SET emails_today = 1, emails_day = ?, updated_at = datetime('now')
       WHERE id = 1`
    )
      .bind(day)
      .run();
  }
  return true;
}

export async function getEmailUsage(env) {
  const caps = getEmailCaps(env);
  const day = centralDayKey();
  const row = await env.DB.prepare(
    `SELECT emails_today, emails_day FROM usage_totals WHERE id = 1`
  ).first();
  const used = row?.emails_day === day ? row.emails_today || 0 : 0;
  return {
    day,
    timezone: 'America/Chicago',
    used,
    cap: caps.maxPerDay,
    authReserve: caps.authReserve,
    notifyRemaining: Math.max(0, caps.maxPerDay - caps.authReserve - used),
    authRemaining: Math.max(0, caps.maxPerDay - used),
  };
}

/**
 * Fixed-window counter. Returns false if over limit.
 * Increments on success path (when under limit).
 */
export async function checkRateLimit(env, key, max, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `SELECT window_start, count FROM auth_rate_limits WHERE key = ?`
  )
    .bind(key)
    .first();

  if (!row || now - row.window_start >= windowSeconds) {
    await env.DB.prepare(
      `INSERT INTO auth_rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1`
    )
      .bind(key, now)
      .run();
    return true;
  }

  if (row.count >= max) return false;

  await env.DB.prepare(
    `UPDATE auth_rate_limits SET count = count + 1 WHERE key = ?`
  )
    .bind(key)
    .run();
  return true;
}

/** Read-only: true if key is currently at/over max within the window. */
export async function isRateLimited(env, key, max, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `SELECT window_start, count FROM auth_rate_limits WHERE key = ?`
  )
    .bind(key)
    .first();
  if (!row) return false;
  if (now - row.window_start >= windowSeconds) return false;
  return row.count >= max;
}

/**
 * Bump a failure counter. Returns { count, limited } where limited means
 * the counter is now at or over max (caller should treat as locked).
 */
export async function bumpFailureCount(env, key, max, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `SELECT window_start, count FROM auth_rate_limits WHERE key = ?`
  )
    .bind(key)
    .first();

  if (!row || now - row.window_start >= windowSeconds) {
    await env.DB.prepare(
      `INSERT INTO auth_rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1`
    )
      .bind(key, now)
      .run();
    return { count: 1, limited: 1 >= max };
  }

  const next = (row.count || 0) + 1;
  await env.DB.prepare(`UPDATE auth_rate_limits SET count = ? WHERE key = ?`)
    .bind(next, key)
    .run();
  return { count: next, limited: next >= max };
}

/** Force a key into a limited state for the window (e.g. email lockout). */
export async function setRateLimited(env, key, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO auth_rate_limits (key, window_start, count) VALUES (?, ?, 9999)
     ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 9999`
  )
    .bind(key, now)
    .run();
}

export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/** Auth PIN send limits (D1-backed). */
export const AUTH_SEND_LIMITS = {
  emailPerHour: 3,
  emailPerDay: 6,
  ipPerHour: 5,
  ipPerDay: 20,
  emailCooldownSec: 60,
};

/** Auth PIN verify / brute-force limits. */
export const AUTH_VERIFY_LIMITS = {
  failsPerEmailPerHour: 10,
  emailLockoutSec: 3600,
  failsPerIpPerHour: 20,
};
