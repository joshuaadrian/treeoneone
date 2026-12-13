import { getLeaderboard } from '../lib/leaderboard.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

const CACHE_TTL_SECONDS = 300;

/**
 * Public leaderboard — display names + avatars only (no emails).
 * Cached ~5 minutes via Cache API (no KV writes).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const period = (url.searchParams.get('period') || 'all').toLowerCase();
    url.searchParams.set('period', period);
    // Stable cache key (ignore unrelated query noise)
    const cacheUrl = new URL(url.origin + url.pathname);
    cacheUrl.searchParams.set('period', period);

    const cache = caches.default;
    const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set('X-Leaderboard-Cache', 'HIT');
      return hit;
    }

    const data = await getLeaderboard(env, period);
    const response = jsonWithCors(request, env, data, 200, {
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
      'X-Leaderboard-Cache': 'MISS',
    });

    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('leaderboard error', error);
    return errorResponse(request, env, error.message || 'Failed to load leaderboard', status);
  }
}
