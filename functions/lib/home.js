/**
 * Private per-user home / starting point.
 * Validated to Texas-area bounds (Austin service region, TX-wide to match carrier geo).
 */

/** Approximate Texas bounding box (WGS84). */
export const HOME_BOUNDS = {
  south: 25.84,
  north: 36.5,
  west: -106.65,
  east: -93.5,
};

export const HOME_ZOOM = 14;

export function isWithinHomeBounds(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return false;
  return (
    la >= HOME_BOUNDS.south &&
    la <= HOME_BOUNDS.north &&
    ln >= HOME_BOUNDS.west &&
    ln <= HOME_BOUNDS.east
  );
}

export function parseHomeInput(body = {}) {
  const latRaw = body.lat ?? body.homeLat;
  const lngRaw = body.lng ?? body.homeLng;
  const lat = latRaw == null || latRaw === '' ? null : Number(latRaw);
  const lng = lngRaw == null || lngRaw === '' ? null : Number(lngRaw);
  let label = body.label ?? body.homeLabel ?? null;
  if (label != null) {
    label = String(label).trim().slice(0, 120);
    if (!label) label = null;
  }
  return { lat, lng, label };
}

export function homeFieldsFromRow(row) {
  if (!row) return null;
  const lat = row.home_lat == null ? null : Number(row.home_lat);
  const lng = row.home_lng == null ? null : Number(row.home_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    label: row.home_label ? String(row.home_label) : null,
  };
}

/**
 * Persist home on app_users and mirror into notification_prefs for nearby alerts.
 */
export async function setUserHome(env, userId, { lat, lng, label = null }) {
  if (!isWithinHomeBounds(lat, lng)) {
    const err = new Error(
      'Home must be in the Austin / Texas area. Pick a spot in Texas, or clear home.'
    );
    err.status = 400;
    err.code = 'home_out_of_bounds';
    throw err;
  }

  await env.DB.prepare(
    `UPDATE app_users
     SET home_lat = ?, home_lng = ?, home_label = ?
     WHERE id = ?`
  )
    .bind(lat, lng, label, userId)
    .run();

  await env.DB.prepare(
    `INSERT INTO notification_prefs (user_id, home_lat, home_lng, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       home_lat = excluded.home_lat,
       home_lng = excluded.home_lng,
       updated_at = datetime('now')`
  )
    .bind(userId, lat, lng)
    .run();

  return { lat, lng, label };
}

export async function clearUserHome(env, userId) {
  await env.DB.prepare(
    `UPDATE app_users
     SET home_lat = NULL, home_lng = NULL, home_label = NULL
     WHERE id = ?`
  )
    .bind(userId)
    .run();

  await env.DB.prepare(
    `UPDATE notification_prefs
     SET home_lat = NULL, home_lng = NULL, updated_at = datetime('now')
     WHERE user_id = ?`
  )
    .bind(userId)
    .run();
}

export async function loadUserHome(env, userId) {
  const row = await env.DB.prepare(
    `SELECT home_lat, home_lng, home_label FROM app_users WHERE id = ?`
  )
    .bind(userId)
    .first();
  return homeFieldsFromRow(row);
}
