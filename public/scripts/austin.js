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
 * Free CARTO raster basemaps (no API key / billing).
 * `{r}` → `@2x` on retina. Subdomains a–d.
 * @see https://github.com/CartoDB/basemap-styles
 */
export const CARTO_ATTRIBUTION = '© OpenStreetMap contributors © CARTO';

export const CARTO_POSITRON_URL =
  'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';

/** Comparison / alternate style (not the default). */
export const CARTO_VOYAGER_URL =
  'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

/** Leaflet TileLayer options shared by every map. */
export function cartoBasemapOptions() {
  return {
    attribution: CARTO_ATTRIBUTION,
    subdomains: 'abcd',
    maxZoom: 20,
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
