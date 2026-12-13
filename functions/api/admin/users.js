import { requireAdmin, ROLES, serializeUser, STATUSES } from '../../lib/auth.js';
import { writeAudit } from '../../lib/audit.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAdmin(env, request);
    const url = new URL(request.url);
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 50), 100);
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);

    const where = [];
    const binds = [];
    if (q) {
      where.push('(u.email LIKE ? OR IFNULL(u.name, "") LIKE ?)');
      binds.push(`%${q}%`, `%${q}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM app_users u ${whereSql}`
    )
      .bind(...binds)
      .first();

    const { results } = await env.DB.prepare(
      `SELECT u.*,
        (SELECT COUNT(*) FROM spots s WHERE s.created_by = u.id) AS spots_created,
        (SELECT COUNT(*) FROM spots s WHERE s.trimmed_by = u.id) AS spots_trimmed
       FROM app_users u
       ${whereSql}
       ORDER BY u.created_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(...binds, limit, offset)
      .all();

    const users = (results || []).map((row) => ({
      ...serializeUser(row),
      spotsCreated: row.spots_created || 0,
      spotsTrimmed: row.spots_trimmed || 0,
    }));

    return jsonWithCors(request, env, {
      users,
      page: {
        limit,
        offset,
        total: countRow?.c || 0,
        hasMore: offset + users.length < (countRow?.c || 0),
      },
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin users list', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
