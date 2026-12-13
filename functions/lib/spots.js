import { distanceKm } from './austin.js';
import { toUtcIso } from './time.js';

/** π/180 — baked into SQLite distance expr for fewer binds */
const DEG2RAD_SQL = 0.017453292519943295;

/**
 * Optional nearLat + nearLng on list queries. Both required when either is present.
 * @returns {null | { nearLat: number, nearLng: number } | { error: string }}
 */
export function parseNearQuery(searchParams) {
  const rawLat = searchParams.get('nearLat');
  const rawLng = searchParams.get('nearLng');
  if (rawLat == null && rawLng == null) return null;
  if (rawLat == null || rawLng == null) {
    return { error: 'nearLat and nearLng are both required' };
  }
  const nearLat = Number(rawLat);
  const nearLng = Number(rawLng);
  if (!Number.isFinite(nearLat) || !Number.isFinite(nearLng)) {
    return { error: 'nearLat and nearLng must be numbers' };
  }
  const coordErr = validateCoords(nearLat, nearLng);
  if (coordErr) return { error: coordErr };
  return { nearLat, nearLng };
}

/** Equirectangular distance expression (meters); bind nearLat, nearLat, nearLng */
export function spotDistanceExprSql() {
  const k = DEG2RAD_SQL;
  return `ROUND(6371000.0 * SQRT(
    POWER((s.lat - ?) * ${k}, 2) +
    POWER(COS(? * ${k}) * (s.lng - ?) * ${k}, 2)
  ))`;
}

export function spotDistanceSelectSql() {
  return `CASE WHEN s.lat IS NULL OR s.lng IS NULL THEN NULL ELSE ${spotDistanceExprSql()} END AS distance_m`;
}

/** ORDER BY fragments: null coords last, then distance ascending (3 binds). */
export function spotDistanceOrderSql() {
  return `CASE WHEN s.lat IS NULL OR s.lng IS NULL THEN 1 ELSE 0 END, CASE WHEN s.lat IS NULL OR s.lng IS NULL THEN 1e15 ELSE ${spotDistanceExprSql()} END`;
}

/** Haversine meters — matches client; for tests and post-fetch sanity checks */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  return Math.round(distanceKm(lat1, lng1, lat2, lng2) * 1000);
}

export function nearDistanceBinds(nearLat, nearLng) {
  return [nearLat, nearLat, nearLng];
}

export async function attachPhotos(env, spots, { includeEmails = false, includeDistance = false } = {}) {
  if (!spots.length) return spots;

  const ids = spots.map((s) => s.id);
  const placeholders = ids.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT id, spot_id, r2_key, content_type, kind, created_at
     FROM photos WHERE spot_id IN (${placeholders})
     ORDER BY created_at ASC`
  )
    .bind(...ids)
    .all();

  const bySpot = new Map();
  for (const photo of results || []) {
    const list = bySpot.get(photo.spot_id) || [];
    list.push({
      id: photo.id,
      kind: photo.kind,
      contentType: photo.content_type,
      url: `/api/photos/${photo.id}`,
      createdAt: toUtcIso(photo.created_at),
    });
    bySpot.set(photo.spot_id, list);
  }

  return spots.map((spot) => ({
    ...serializeSpot(spot, { includeEmails, includeDistance }),
    photos: bySpot.get(spot.id) || [],
  }));
}

export function serializeSpot(row, { includeEmails = false, includeDistance = false } = {}) {
  const person = (id, email, name, avatarKey, avatarUpdatedAt) => {
    if (!id) return null;
    const out = { id, name: name || null };
    if (includeEmails) out.email = email || null;
    // Public display label — never email for non-admins
    out.displayName = name || (includeEmails && email ? email : 'A TreeOneOne neighbor');
    if (avatarKey) {
      const v = encodeURIComponent(String(toUtcIso(avatarUpdatedAt) || avatarUpdatedAt || avatarKey));
      out.avatarUrl = `/api/avatars/${encodeURIComponent(id)}?v=${v}`;
    } else {
      out.avatarUrl = null;
    }
    return out;
  };
  const base = {
    id: row.id,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    description: row.description,
    notifyEmail: includeEmails ? row.notify_email || null : undefined,
    status: row.status,
    createdAt: toUtcIso(row.created_at),
    createdBy: person(
      row.created_by,
      row.creator_email,
      row.creator_name,
      row.creator_avatar_key,
      row.creator_avatar_updated_at
    ),
    trimmedAt: toUtcIso(row.trimmed_at),
    trimmedBy: person(
      row.trimmed_by,
      row.trimmer_email,
      row.trimmer_name,
      row.trimmer_avatar_key,
      row.trimmer_avatar_updated_at
    ),
  };
  if (includeDistance) {
    base.distanceM =
      row.distance_m != null && row.distance_m !== ''
        ? Math.round(Number(row.distance_m))
        : null;
  }
  return base;
}

export const SPOT_SELECT = `
  SELECT
    s.*,
    cu.email AS creator_email,
    cu.name AS creator_name,
    cu.avatar_key AS creator_avatar_key,
    cu.avatar_updated_at AS creator_avatar_updated_at,
    tu.email AS trimmer_email,
    tu.name AS trimmer_name,
    tu.avatar_key AS trimmer_avatar_key,
    tu.avatar_updated_at AS trimmer_avatar_updated_at
  FROM spots s
  LEFT JOIN app_users cu ON cu.id = s.created_by
  LEFT JOIN app_users tu ON tu.id = s.trimmed_by
`;

export function validateAddress(address) {
  if (!address || typeof address !== 'string') return 'Address is required';
  const trimmed = address.trim();
  if (trimmed.length < 3) return 'Address is too short';
  if (trimmed.length > 300) return 'Address is too long';
  return null;
}

export function validateCoords(lat, lng) {
  if (lat == null && lng == null) return null;
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return 'Invalid coordinates';
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return 'Coordinates out of range';
  return null;
}

/** @deprecated Prefer getCaps(env).maxUploadBytes — kept for imports that need a static fallback */
export const MAX_UPLOAD_BYTES = 600 * 1024;

export const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
