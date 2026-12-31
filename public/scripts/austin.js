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
 * Raster basemap for Leaflet.
 *
 * Preferred: CARTO Voyager (`rastertiles/voyager_labels_under`) via
 * `/api/map-config` (Pages secret `CARTO_API_KEY`, free ≤5M non-commercial /
 * ≤1M commercial tile requests per month). Fallback: OpenStreetMap raster —
 * used when the key is missing or keyed tiles error (tileerror storm /
 * 401 / 403) so the map never stays blank.
 */
export const OSM_BASEMAP_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_BASEMAP_ATTRIBUTION = '© OpenStreetMap contributors';

/** @deprecated Use OSM_BASEMAP_*; kept for older imports. */
export const BASEMAP_URL = OSM_BASEMAP_URL;
export const BASEMAP_ATTRIBUTION = OSM_BASEMAP_ATTRIBUTION;

export const CARTO_VOYAGER_URL =
  'https://{s}.basemaps.cartocdn.com/rastertiles/voyager_labels_under/{z}/{x}/{y}{r}.png';
/** CARTO Dark Matter (dark_all) for prefers-color-scheme: dark. */
export const CARTO_DARK_MATTER_URL =
  'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
/** @deprecated Prefer CARTO_VOYAGER_URL. */
export const CARTO_POSITRON_URL = CARTO_VOYAGER_URL;
export const CARTO_BASEMAP_ATTRIBUTION = '© OpenStreetMap contributors, © CARTO';

/** Default config when `/api/map-config` is unavailable. */
export function defaultMapConfig() {
  return {
    provider: 'osm',
    url: OSM_BASEMAP_URL,
    darkUrl: OSM_BASEMAP_URL,
    attribution: OSM_BASEMAP_ATTRIBUTION,
    fallbackUrl: OSM_BASEMAP_URL,
    fallbackAttribution: OSM_BASEMAP_ATTRIBUTION,
  };
}

/**
 * Prefer darkUrl when the app theme is dark (data-theme), falling back to
 * prefers-color-scheme when no explicit theme is set.
 */
export function prefersDarkBasemap() {
  try {
    const attr =
      typeof document !== 'undefined'
        ? document.documentElement.getAttribute('data-theme')
        : null;
    if (attr === 'dark') return true;
    if (attr === 'light') return false;
    return Boolean(
      typeof matchMedia !== 'undefined' &&
        matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

export function basemapUrlForScheme(config = {}, dark = prefersDarkBasemap()) {
  if (dark && config.darkUrl) return config.darkUrl;
  return config.url || config.fallbackUrl || OSM_BASEMAP_URL;
}

/** Leaflet TileLayer options shared by every map. */
export function basemapTileOptions(extra = {}) {
  return {
    attribution: OSM_BASEMAP_ATTRIBUTION,
    maxZoom: 19,
    ...extra,
  };
}

/**
 * Add a Leaflet basemap with automatic OSM fallback after repeated tile failures.
 * @param {import('leaflet').Map} map
 * @param {{ provider?: string, url?: string, attribution?: string, fallbackUrl?: string, fallbackAttribution?: string }} [config]
 */
export function addBasemapLayer(map, config = {}) {
  const fallbackUrl = config.fallbackUrl || OSM_BASEMAP_URL;
  const fallbackAttribution = config.fallbackAttribution || OSM_BASEMAP_ATTRIBUTION;
  const primaryUrl = basemapUrlForScheme(config) || fallbackUrl;
  const primaryAttribution = config.attribution || fallbackAttribution;
  const alreadyOsm =
    config.provider === 'osm' ||
    !primaryUrl ||
    primaryUrl === fallbackUrl ||
    primaryUrl.includes('tile.openstreetmap.org');

  let layer = L.tileLayer(
    primaryUrl,
    basemapTileOptions({ attribution: primaryAttribution })
  );
  layer.addTo(map);
  layer._tooConfig = config;
  layer._tooFallback = { url: fallbackUrl, attribution: fallbackAttribution };
  if (alreadyOsm) return layer;

  let errorCount = 0;
  let switched = false;
  const THRESHOLD = 4;

  const switchToOsm = () => {
    if (switched) return;
    switched = true;
    try {
      map.removeLayer(layer);
    } catch {
      /* ignore */
    }
    layer = L.tileLayer(
      fallbackUrl,
      basemapTileOptions({ attribution: fallbackAttribution })
    );
    layer.addTo(map);
    layer._tooConfig = config;
    layer._tooFallback = { url: fallbackUrl, attribution: fallbackAttribution };
    layer._tooSwitchedToOsm = true;
  };

  // Leaflet fires `tileerror` for failed tile image loads (network / 401 / 403).
  layer.on('tileerror', () => {
    errorCount += 1;
    if (errorCount >= THRESHOLD) switchToOsm();
  });

  return layer;
}

/**
 * Live-switch the basemap when prefers-color-scheme changes (Voyager ↔ Dark Matter).
 * No-ops if already on OSM fallback.
 */
export function syncBasemapToColorScheme(map, layer, config = {}) {
  if (!map || !layer || layer._tooSwitchedToOsm) return layer;
  const cfg = config || layer._tooConfig || {};
  const nextUrl = basemapUrlForScheme(cfg);
  if (!nextUrl || layer._url === nextUrl) return layer;
  try {
    map.removeLayer(layer);
  } catch {
    /* ignore */
  }
  const next = L.tileLayer(
    nextUrl,
    basemapTileOptions({ attribution: cfg.attribution || OSM_BASEMAP_ATTRIBUTION })
  );
  next.addTo(map);
  next._tooConfig = cfg;
  next._tooFallback = layer._tooFallback;
  return next;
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

/** Allowed priority / nearby-notification radii (meters). */
export const PRIORITY_RADIUS_CHOICES_M = [805, 1609, 3219];
export const DEFAULT_PRIORITY_RADIUS_M = 1609;

export function normalizePriorityRadiusM(value) {
  const n = Number(value);
  if (PRIORITY_RADIUS_CHOICES_M.includes(n)) return n;
  return DEFAULT_PRIORITY_RADIUS_M;
}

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

/** Owner priority radius in meters (shared with nearby push prefs). */
export function userPriorityRadiusM(user) {
  return normalizePriorityRadiusM(user?.priorityRadiusM);
}
