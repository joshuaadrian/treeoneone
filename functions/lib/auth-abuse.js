/**
 * Minimal auth abuse log (no PINs). Shown in super-admin usage when present.
 */
import { randomId } from './crypto.js';

export async function logAuthAbuse(env, { kind, reason, email = null, ip = null }) {
  try {
    // Best-effort — never fail the request if logging isn't available yet.
    await env.DB.prepare(
      `INSERT INTO auth_abuse_log (id, kind, reason, email, ip)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(
        randomId(),
        String(kind || 'unknown').slice(0, 40),
        String(reason || '').slice(0, 80),
        email ? String(email).trim().toLowerCase().slice(0, 120) : null,
        ip ? String(ip).slice(0, 64) : null
      )
      .run();
  } catch (err) {
    // Table may not exist until migration runs.
    console.warn('auth_abuse_log', err?.message || err);
  }
}

export async function listAuthAbuse(env, { limit = 40 } = {}) {
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, kind, reason, email, ip, created_at
       FROM auth_abuse_log
       ORDER BY created_at DESC
       LIMIT ?`
    )
      .bind(Math.min(100, Math.max(1, limit)))
      .all();
    return results || [];
  } catch {
    return [];
  }
}
