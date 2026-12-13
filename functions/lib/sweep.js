/**
 * Best-effort cleanup for free-tier headroom. Cap work per invocation.
 */

const ORPHAN_PHOTO_HOURS = 24;
const ORPHAN_LIMIT = 20;
const AUTH_PURGE_LIMIT = 50;

/**
 * Delete unattached photos older than 24h (R2 + D1) and expired auth rows.
 * Safe to call from waitUntil after spot create.
 */
export async function sweepOrphansAndAuth(env) {
  const summary = { photos: 0, auth: 0 };
  try {
    const { results: orphans } = await env.DB.prepare(
      `SELECT id, r2_key, byte_size FROM photos
       WHERE spot_id IS NULL
         AND created_at < datetime('now', ?)
       ORDER BY created_at ASC
       LIMIT ?`
    )
      .bind(`-${ORPHAN_PHOTO_HOURS} hours`, ORPHAN_LIMIT)
      .all();

    for (const row of orphans || []) {
      try {
        if (row.r2_key) await env.PHOTOS.delete(row.r2_key);
      } catch (e) {
        console.warn('orphan r2 delete', row.id, e);
      }
      await env.DB.prepare(`DELETE FROM photos WHERE id = ? AND spot_id IS NULL`)
        .bind(row.id)
        .run();
      summary.photos += 1;
    }

    // Expired / used login tokens and pending handoffs
    await env.DB.prepare(
      `DELETE FROM login_tokens WHERE id IN (
         SELECT id FROM login_tokens
         WHERE expires_at < datetime('now') OR used_at IS NOT NULL
         LIMIT ?
       )`
    )
      .bind(AUTH_PURGE_LIMIT)
      .run();

    await env.DB.prepare(
      `DELETE FROM pending_logins WHERE id IN (
         SELECT id FROM pending_logins
         WHERE expires_at < datetime('now') OR claimed_at IS NOT NULL
         LIMIT ?
       )`
    )
      .bind(AUTH_PURGE_LIMIT)
      .run();

    await env.DB.prepare(
      `DELETE FROM sessions WHERE id IN (
         SELECT id FROM sessions WHERE expires_at < datetime('now') LIMIT ?
       )`
    )
      .bind(AUTH_PURGE_LIMIT)
      .run();

    await env.DB.prepare(
      `DELETE FROM auth_rate_limits WHERE id IN (
         SELECT id FROM auth_rate_limits
         WHERE window_start < datetime('now', '-2 days')
         LIMIT ?
       )`
    )
      .bind(AUTH_PURGE_LIMIT)
      .run();

    summary.auth = 1;
  } catch (err) {
    console.error('sweep error', err);
  }
  return summary;
}
