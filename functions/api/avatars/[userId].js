import { recordClassB, canServeFromR2 } from '../../lib/usage.js';
import { errorResponse, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Public avatar image. Long-cache; clients bust with ?v=avatar_updated_at.
 */
export async function onRequestGet(context) {
  const { request, env, params } = context;
  try {
    const userId = String(params.userId || '').trim();
    if (!userId || userId.length > 80) {
      return errorResponse(request, env, 'Not found', 404);
    }

    const row = await env.DB.prepare(
      `SELECT id, avatar_key, avatar_updated_at FROM app_users WHERE id = ?`
    )
      .bind(userId)
      .first();

    if (!row?.avatar_key) {
      return errorResponse(request, env, 'No avatar', 404);
    }

    const url = new URL(request.url);
    const v = url.searchParams.get('v');
    if (v && row.avatar_updated_at && v !== row.avatar_updated_at) {
      // Stale version — still serve current object but discourage caching mismatch
    }

    if (!(await canServeFromR2(env))) {
      return errorResponse(
        request,
        env,
        'Image reads are paused this month to stay under the free R2 plan.',
        503,
        { code: 'class_b_cap' }
      );
    }

    const object = await env.PHOTOS.get(row.avatar_key);
    if (!object) {
      return errorResponse(request, env, 'Avatar missing', 404);
    }

    if (Math.random() < 0.05) {
      context.waitUntil(recordClassB(env, 20).catch(() => {}));
    }

    const headers = new Headers();
    headers.set(
      'Content-Type',
      object.httpMetadata?.contentType || 'image/webp'
    );
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (object.httpEtag) headers.set('ETag', object.httpEtag);

    return new Response(object.body, { status: 200, headers });
  } catch (error) {
    console.error('avatar serve', error);
    return errorResponse(request, env, error.message || 'Failed', 500);
  }
}
