import { requireAdmin } from '../../lib/auth.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';
import { toUtcIso } from '../../lib/time.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAdmin(env, request);
    const url = new URL(request.url);
    const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 50), 100);

    const { results } = await env.DB.prepare(
      `SELECT a.*, u.email AS actor_email, u.name AS actor_name
       FROM audit_log a
       LEFT JOIN app_users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC
       LIMIT ?`
    )
      .bind(limit)
      .all();

    const entries = (results || []).map((row) => ({
      id: row.id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      detail: row.detail ? JSON.parse(row.detail) : null,
      createdAt: toUtcIso(row.created_at),
      actor: row.actor_id
        ? { id: row.actor_id, email: row.actor_email, name: row.actor_name }
        : null,
    }));

    return jsonWithCors(request, env, { entries });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin audit', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
