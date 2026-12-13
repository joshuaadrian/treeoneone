/**
 * Public map tile config for the Leaflet client.
 * Exposes the CARTO Positron URL with `?key=` when `CARTO_API_KEY` is set
 * (Pages dashboard secret). The key is visible in the browser by design —
 * it is a tile key, not an app auth secret. Falls back to OSM when unset.
 */
import { jsonWithCors, optionsResponse } from '../lib/response.js';

const OSM_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

/** Leaflet-friendly Positron raster (same style as `rastertiles/light_all`). */
const CARTO_POSITRON_URL =
  'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
const CARTO_ATTRIBUTION = '© OpenStreetMap contributors, © CARTO';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const key = String(env.CARTO_API_KEY || '').trim();
  const fallback = {
    fallbackUrl: OSM_URL,
    fallbackAttribution: OSM_ATTRIBUTION,
  };

  if (!key) {
    return jsonWithCors(
      request,
      env,
      {
        provider: 'osm',
        url: OSM_URL,
        attribution: OSM_ATTRIBUTION,
        ...fallback,
      },
      200,
      { 'Cache-Control': 'public, max-age=60' }
    );
  }

  // Free CARTO basemaps tier (non-commercial ≤5M / commercial ≤1M tile req/month).
  // Docs: https://carto.com/basemaps/apikey/ — query param is `key`, not `api_key`.
  const url = `${CARTO_POSITRON_URL}?key=${encodeURIComponent(key)}`;
  return jsonWithCors(
    request,
    env,
    {
      provider: 'carto',
      url,
      attribution: CARTO_ATTRIBUTION,
      ...fallback,
    },
    200,
    { 'Cache-Control': 'public, max-age=300' }
  );
}
