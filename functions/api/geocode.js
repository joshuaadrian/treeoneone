import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const lat = Number(url.searchParams.get('lat'));
    const lng = Number(url.searchParams.get('lng'));

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return errorResponse(request, env, 'lat and lng are required', 400);
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return errorResponse(request, env, 'Coordinates out of range', 400);
    }

    // Default: OpenStreetMap Nominatim (free, no key). Override with GEOCODE_URL template.
    // Template may include {lat} and {lng}.
    const template =
      env.GEOCODE_URL ||
      'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={lat}&lon={lng}';
    const endpoint = template
      .replaceAll('{lat}', encodeURIComponent(String(lat)))
      .replaceAll('{lng}', encodeURIComponent(String(lng)));

    const res = await fetch(endpoint, {
      headers: {
        Accept: 'application/json',
        'User-Agent': env.GEOCODE_USER_AGENT || 'TreeOneOne/1.0 (https://treeoneone.org)',
      },
    });

    if (!res.ok) {
      return errorResponse(request, env, `Geocoder failed (${res.status})`, 502);
    }

    const data = await res.json();
    const address =
      data.display_name ||
      data.formattedAddress ||
      data.localityInfo?.administrative?.[0]?.name ||
      null;

    return jsonWithCors(request, env, {
      address,
      lat,
      lng,
      raw: env.GEOCODE_INCLUDE_RAW === 'true' ? data : undefined,
    });
  } catch (error) {
    console.error('geocode error', error);
    return errorResponse(request, env, error.message || 'Geocode failed', 500);
  }
}
