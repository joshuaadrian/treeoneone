import { requireUser } from '../lib/auth.js';
import {
  AUSTIN,
  isAustinBiasedQuery,
  withAustinDefault,
} from '../lib/austin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

const UA =
  'TreeOneOne/1.0 (https://treeoneone.org; Austin TX branch reports)';

async function nominatimFetch(env, endpoint) {
  const res = await fetch(endpoint, {
    headers: {
      Accept: 'application/json',
      'User-Agent': env.GEOCODE_USER_AGENT || UA,
    },
  });
  if (!res.ok) {
    const err = new Error(`Geocoder failed (${res.status})`);
    err.status = 502;
    throw err;
  }
  return res.json();
}

function composeAddress(data) {
  const addr = data.address || {};
  const streetLine = [addr.house_number, addr.road].filter(Boolean).join(' ');
  const city = addr.city || addr.town || addr.village || addr.municipality || null;
  const composed =
    streetLine && city
      ? `${streetLine}, ${city}, ${addr.state || 'TX'}${addr.postcode ? ` ${addr.postcode}` : ''}`
      : null;
  return composed || data.display_name || data.formattedAddress || null;
}

function cacheKeyFor(url) {
  return new Request(url.toString(), { method: 'GET' });
}

async function cachedJson(request, env, build) {
  const cache = caches.default;
  const key = cacheKeyFor(new URL(request.url));
  const hit = await cache.match(key);
  if (hit) return hit;

  const data = await build();
  const response = jsonWithCors(request, env, data, 200, {
    'Cache-Control': 'private, max-age=86400',
    'CDN-Cache-Control': 'public, max-age=86400',
  });
  try {
    await cache.put(key, response.clone());
  } catch {
    /* ignore */
  }
  return response;
}

export async function reverseGeocode(env, lat, lng) {
  const template =
    env.GEOCODE_URL ||
    'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={lat}&lon={lng}&zoom=18&addressdetails=1&countrycodes=us&accept-language=en-US';
  const endpoint = template
    .replaceAll('{lat}', encodeURIComponent(String(lat)))
    .replaceAll('{lng}', encodeURIComponent(String(lng)));
  const data = await nominatimFetch(env, endpoint);
  return {
    address: composeAddress(data),
    lat,
    lng,
    serviceArea: AUSTIN.name,
    raw: env.GEOCODE_INCLUDE_RAW === 'true' ? data : undefined,
  };
}

/**
 * Forward geocode a typed address. Appends Austin, TX when city/state missing;
 * biases/bounds to Austin metro unless another place is explicit.
 */
export async function forwardGeocode(env, q) {
  const original = String(q || '').trim();
  if (original.length < 3) {
    const err = new Error('Address is too short');
    err.status = 400;
    throw err;
  }
  const query = withAustinDefault(original);
  const bias = isAustinBiasedQuery(original, query);
  const params = new URLSearchParams({
    format: 'jsonv2',
    q: query,
    addressdetails: '1',
    countrycodes: 'us',
    'accept-language': 'en-US',
    limit: '1',
  });
  if (bias) {
    params.set('viewbox', AUSTIN.viewbox);
    params.set('bounded', '1');
  }

  const template =
    env.GEOCODE_SEARCH_URL ||
    'https://nominatim.openstreetmap.org/search?{params}';
  const endpoint = template.includes('{params}')
    ? template.replace('{params}', params.toString())
    : `https://nominatim.openstreetmap.org/search?${params}`;

  const results = await nominatimFetch(env, endpoint);
  const hit = Array.isArray(results) ? results[0] : null;
  if (!hit) {
    return {
      address: null,
      query,
      original,
      lat: null,
      lng: null,
      biased: bias,
      serviceArea: AUSTIN.name,
    };
  }
  const lat = Number(hit.lat);
  const lng = Number(hit.lon);
  return {
    address: composeAddress(hit) || hit.display_name || query,
    query,
    original,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    biased: bias,
    serviceArea: AUSTIN.name,
    raw: env.GEOCODE_INCLUDE_RAW === 'true' ? hit : undefined,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireUser(env, request);

    const url = new URL(request.url);
    // Normalize cache key: round lat/lng to 4 decimals
    const q = url.searchParams.get('q');
    if (q != null && String(q).trim()) {
      const normalized = withAustinDefault(String(q).trim()).toLowerCase();
      const cacheUrl = new URL(request.url);
      cacheUrl.search = '';
      cacheUrl.searchParams.set('q', normalized);
      return cachedJson(
        new Request(cacheUrl.toString(), request),
        env,
        () => forwardGeocode(env, q)
      );
    }

    const latRaw = Number(url.searchParams.get('lat'));
    const lngRaw = Number(url.searchParams.get('lng'));
    if (!Number.isFinite(latRaw) || !Number.isFinite(lngRaw)) {
      return errorResponse(request, env, 'lat and lng, or q, are required', 400);
    }
    if (latRaw < -90 || latRaw > 90 || lngRaw < -180 || lngRaw > 180) {
      return errorResponse(request, env, 'Coordinates out of range', 400);
    }
    const lat = Math.round(latRaw * 10000) / 10000;
    const lng = Math.round(lngRaw * 10000) / 10000;
    const cacheUrl = new URL(request.url);
    cacheUrl.search = '';
    cacheUrl.searchParams.set('lat', String(lat));
    cacheUrl.searchParams.set('lng', String(lng));
    return cachedJson(
      new Request(cacheUrl.toString(), request),
      env,
      () => reverseGeocode(env, latRaw, lngRaw)
    );
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('geocode error', error);
    return errorResponse(request, env, error.message || 'Geocode failed', status);
  }
}
