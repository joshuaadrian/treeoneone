/** TreeOneOne serves Austin, Texas. Shared map / geo defaults. */

export const AUSTIN = {
  name: 'Austin, TX',
  lat: 30.2672,
  lng: -97.7431,
  /** City-scale view (downtown + neighborhoods). */
  zoom: 12,
  /**
   * Soft “outside Austin area” radius in km (~metro / nearby suburbs).
   * Submissions beyond this are allowed but warned.
   */
  softRadiusKm: 60,
  viewbox: '-98.2,30.05,-97.3,30.65',
};

/**
 * Raster basemap for Leaflet (must stay free: no API key / billing).
 *
 * NOTE (2026-12): CARTO `*.basemaps.cartocdn.com/light_all/...` now returns
 * HTTP 200 placeholder PNGs that say “API KEY REQUIRED” (carto.com/basemaps/apikey),
 * so Positron is not usable without a paid/registered key. We use OSM raster until
 * a free no-key clean style is wired (e.g. OpenFreeMap / alternate host).
 */
export const BASEMAP_ATTRIBUTION = '© OpenStreetMap contributors';

export const BASEMAP_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

/** Leaflet TileLayer options shared by every map. */
export function basemapTileOptions() {
  return {
    attribution: BASEMAP_ATTRIBUTION,
    maxZoom: 19,
  };
}

/**
 * If the typed address has no city/state/zip, append Austin, TX.
 * Respects inputs that already name Austin or another place.
 */
export function withAustinDefault(address) {
  const s = String(address || '').trim();
  if (!s) return s;
  if (/\bAustin\b/i.test(s)) return s;
  if (/\b\d{5}(-\d{4})?\b/.test(s)) return s;
  if (/,\s*[A-Za-z.]{2,}\s*,\s*[A-Z]{2}\b/i.test(s)) return s;
  if (/,\s*[A-Z]{2}(\s+\d{5})?\s*$/i.test(s)) return s;
  if (
    /\b(TX|Texas|CA|California|NY|New York|FL|Florida|WA|Washington|OR|Oregon|CO|Colorado|IL|Illinois|GA|Georgia|NC|SC|AZ|NV|NM|OK|LA|AR|TN|MO|MN|WI|MI|OH|PA|MA|NJ|VA|MD|DC)\b/i.test(
      s
    ) &&
    !/\bAustin\b/i.test(s)
  ) {
    return s;
  }
  const parts = s.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    if (!/^(TX|Texas)$/i.test(last) && !/\d/.test(last) && last.length > 2) {
      return s;
    }
  }
  return `${s}, Austin, TX`;
}

export function isAustinBiasedQuery(original, normalized) {
  const o = String(original || '').trim();
  const n = String(normalized || '').trim();
  if (/\bAustin\b/i.test(o)) return true;
  if (n !== o && /,\s*Austin,\s*TX$/i.test(n)) return true;
  if (!/,\s*[A-Z]{2}\b/i.test(o) && !/\b\d{5}\b/.test(o)) return true;
  return false;
}

/** Approximate distance between two WGS84 points (km). */
export function distanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

export function isFarFromAustin(lat, lng, radiusKm = AUSTIN.softRadiusKm) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return distanceKm(lat, lng, AUSTIN.lat, AUSTIN.lng) > radiusKm;
}

/** Texas-area bounds for the private home / starting point (matches server). */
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

export function userHomePoint(user) {
  const h = user?.home;
  if (!h) return null;
  const lat = Number(h.lat);
  const lng = Number(h.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, label: h.label || null };
}
