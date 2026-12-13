import { AUSTIN } from '../lib/austin.js';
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

    // Nominatim reverse, biased toward Austin / US (viewbox ≈ metro Austin).
    // Docs: https://nominatim.org/release-docs/develop/api/Reverse/
    const viewbox = '-98.2,30.05,-97.3,30.65'; // west,south,east,north
    const template =
      env.GEOCODE_URL ||
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={lat}&lon={lng}&zoom=18&addressdetails=1&countrycodes=us&accept-language=en-US&viewbox=${encodeURIComponent(viewbox)}`;
    const endpoint = template
      .replaceAll('{lat}', encodeURIComponent(String(lat)))
      .replaceAll('{lng}', encodeURIComponent(String(lng)));

    const res = await fetch(endpoint, {
      headers: {
        Accept: 'application/json',
        'User-Agent':
          env.GEOCODE_USER_AGENT ||
          'TreeOneOne/1.0 (https://treeoneone.org; Austin TX branch reports)',
      },
    });

    if (!res.ok) {
      return errorResponse(request, env, `Geocoder failed (${res.status})`, 502);
    }

    const data = await res.json();
    const addr = data.address || {};
    const streetLine = [addr.house_number, addr.road].filter(Boolean).join(' ');
    const city = addr.city || addr.town || addr.village || addr.municipality || 'Austin';
    const state = addr.state || 'Texas';
    const composed =
      streetLine && city
        ? `${streetLine}, ${city}, ${addr.state || 'TX'}${addr.postcode ? ` ${addr.postcode}` : ''}`
        : null;

    const address =
      composed ||
      data.display_name ||
      data.formattedAddress ||
      data.localityInfo?.administrative?.[0]?.name ||
      `${AUSTIN.name}`;

    return jsonWithCors(request, env, {
      address,
      lat,
      lng,
      bias: AUSTIN.name,
      raw: env.GEOCODE_INCLUDE_RAW === 'true' ? data : undefined,
    });
  } catch (error) {
    console.error('geocode error', error);
    return errorResponse(request, env, error.message || 'Geocode failed', 500);
  }
}
