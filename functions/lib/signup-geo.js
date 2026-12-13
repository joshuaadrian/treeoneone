/**
 * Geo gate for NEW sign-ups only (existing accounts sign in from anywhere).
 * Uses Cloudflare Workers request.cf (free) — never trust client location.
 *
 * Rule is a single config object so we can later tighten to a radius around
 * Austin (30.2672, -97.7431) using cf.latitude / cf.longitude.
 */

/** @typedef {{ mode: 'region', country: string, regionCode: string, message: string, austin?: { lat: number, lng: number, radiusKm?: number } }} SignupGeoRule */

/** @type {SignupGeoRule} */
export const SIGNUP_GEO_RULE = {
  mode: 'region',
  country: 'US',
  regionCode: 'TX',
  // Reserved for a future radius mode around downtown Austin:
  austin: { lat: 30.2672, lng: -97.7431, radiusKm: 80 },
  message:
    'TreeOneOne is for the Austin area right now. Sign-ups are open to people in Texas.',
};

/**
 * Emails that bypass the geo check (in addition to SUPER_ADMIN_EMAILS).
 * Comma-separated env GEO_BYPASS_EMAILS, e.g. "friend@example.com".
 */
export function parseGeoBypassEmails(env) {
  const fromEnv = (env.GEO_BYPASS_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const supers = (env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...fromEnv, ...supers])];
}

export function isGeoBypassEmail(env, email) {
  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  if (!normalized) return false;
  return parseGeoBypassEmails(env).includes(normalized);
}

/**
 * @param {object|null|undefined} cf - request.cf from Cloudflare
 * @param {SignupGeoRule} [rule]
 * @returns {{ allowed: boolean, reason?: string, country?: string, regionCode?: string }}
 */
export function evaluateSignupGeo(cf, rule = SIGNUP_GEO_RULE) {
  const country = String(cf?.country || '').toUpperCase();
  const regionCode = String(cf?.regionCode || cf?.region || '').toUpperCase();

  if (rule.mode === 'region') {
    if (country === rule.country && regionCode === rule.regionCode) {
      return { allowed: true, country, regionCode };
    }
    return {
      allowed: false,
      reason: 'region_mismatch',
      country: country || null,
      regionCode: regionCode || null,
    };
  }

  // Future: radius mode using cf.latitude / cf.longitude vs rule.austin
  if (rule.mode === 'radius' && rule.austin) {
    const lat = Number(cf?.latitude);
    const lng = Number(cf?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { allowed: false, reason: 'missing_coords', country, regionCode };
    }
    const km = haversineKm(lat, lng, rule.austin.lat, rule.austin.lng);
    if (km <= (rule.austin.radiusKm || 80)) {
      return { allowed: true, country, regionCode };
    }
    return { allowed: false, reason: 'outside_radius', country, regionCode };
  }

  return { allowed: false, reason: 'unknown_rule', country, regionCode };
}

function haversineKm(aLat, aLng, bLat, bLng) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
