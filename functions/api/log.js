import { getSessionUser } from '../lib/auth.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * POST /api/log — best-effort client error capture (cap 200/day).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const message = String(body.message || body.error || 'unknown').slice(0, 500);
    const stack = body.stack ? String(body.stack).slice(0, 2000) : null;
    const url = body.url ? String(body.url).slice(0, 500) : null;
    const userAgent = (request.headers.get('User-Agent') || '').slice(0, 300);

    const dayCount = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM client_errors
       WHERE created_at >= datetime('now', 'start of day')`
    ).first();
    if ((dayCount?.c || 0) >= 200) {
      return jsonWithCors(request, env, { ok: false, capped: true });
    }

    let userId = null;
    try {
      const user = await getSessionUser(env, request);
      userId = user?.id || null;
    } catch {
      /* ignore */
    }

    await env.DB.prepare(
      `INSERT INTO client_errors (message, stack, url, user_agent, user_id)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(message, stack, url, userAgent, userId)
      .run();

    return jsonWithCors(request, env, { ok: true });
  } catch (error) {
    console.error('client log error', error);
    return errorResponse(request, env, 'log failed', 500);
  }
}
