export async function attachPhotos(env, spots, { includeEmails = false } = {}) {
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
      createdAt: photo.created_at,
    });
    bySpot.set(photo.spot_id, list);
  }

  return spots.map((spot) => ({
    ...serializeSpot(spot, { includeEmails }),
    photos: bySpot.get(spot.id) || [],
  }));
}

export function serializeSpot(row, { includeEmails = false } = {}) {
  const person = (id, email, name) => {
    if (!id) return null;
    const out = { id, name: name || null };
    if (includeEmails) out.email = email || null;
    // Public display label — never email for non-admins
    out.displayName = name || (includeEmails && email ? email : 'A TreeOneOne neighbor');
    return out;
  };
  return {
    id: row.id,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    description: row.description,
    notifyEmail: includeEmails ? row.notify_email || null : undefined,
    status: row.status,
    createdAt: row.created_at,
    createdBy: person(row.created_by, row.creator_email, row.creator_name),
    trimmedAt: row.trimmed_at || null,
    trimmedBy: person(row.trimmed_by, row.trimmer_email, row.trimmer_name),
  };
}

export const SPOT_SELECT = `
  SELECT
    s.*,
    cu.email AS creator_email,
    cu.name AS creator_name,
    tu.email AS trimmer_email,
    tu.name AS trimmer_name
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
