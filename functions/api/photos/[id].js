import { canServeFromR2, recordClassB } from '../../lib/usage.js';
import { errorResponse, optionsResponse } from '../../lib/response.js';

const LONG_CACHE = 'public, max-age=31536000, immutable';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env, params } = context;

  try {
    // Prefer Workers Cache so repeat views never hit R2 (Class B).
    const cache = caches.default;
    const cacheKey = new Request(new URL(request.url).toString(), request);
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }

    const photo = await env.DB.prepare(
      `SELECT id, r2_key, content_type FROM photos WHERE id = ?`
    )
      .bind(params.id)
      .first();

    if (!photo) {
      return errorResponse(request, env, 'Photo not found', 404);
    }

    const allowed = await canServeFromR2(env);
    if (!allowed) {
      return errorResponse(
        request,
        env,
        'Photo reads are paused this month to stay under Cloudflare’s free R2 limit. Cached copies may still work.',
        503,
        { code: 'class_b_cap' }
      );
    }

    // Single GetObject — never ListObjects on this path.
    const object = await env.PHOTOS.get(photo.r2_key);
    if (!object) {
      return errorResponse(request, env, 'Photo file missing', 404);
    }

    // Sample Class B accounting (~1 in 20) — R2 free cap is 10M; saves D1 writes.
    if (Math.random() < 0.05) {
      context.waitUntil?.(recordClassB(env, 20).catch(() => {}));
    }

    const headers = new Headers();
    headers.set('Content-Type', photo.content_type || 'image/jpeg');
    headers.set('Cache-Control', LONG_CACHE);
    headers.set('CDN-Cache-Control', LONG_CACHE);
    headers.set('ETag', `"${photo.id}"`);

    const response = new Response(object.body, { status: 200, headers });
    // Best-effort cache fill (ignore failures in local/miniflare).
    try {
      context.waitUntil?.(cache.put(cacheKey, response.clone()));
      if (!context.waitUntil) await cache.put(cacheKey, response.clone());
    } catch {
      /* ignore */
    }

    return response;
  } catch (error) {
    console.error('photo get error', error);
    return errorResponse(request, env, error.message || 'Failed to load photo', 500);
  }
}
