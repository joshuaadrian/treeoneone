import { requireAdmin } from '../../lib/auth.js';
import { attachPhotos, SPOT_SELECT } from '../../lib/spots.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAdmin(env, request);
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const q = (url.searchParams.get('q') || '').trim();
    const limit = Math.min(Math.max(1, Number(url.searchParams.get('limit')) || 50), 100);
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);

    const where = [];
    const binds = [];
    if (status === 'needs_trimming' || status === 'trimmed') {
      where.push('s.status = ?');
      binds.push(status);
    }
    if (q) {
      where.push('(s.address LIKE ? OR IFNULL(s.description, "") LIKE ?)');
      binds.push(`%${q}%`, `%${q}%`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM spots s ${whereSql}`
    )
      .bind(...binds)
      .first();

    const { results } = await env.DB.prepare(
      `${SPOT_SELECT}
       ${whereSql}
       ORDER BY s.created_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(...binds, limit, offset)
      .all();

    const spots = await attachPhotos(env, results || []);
    return jsonWithCors(request, env, {
      spots,
      page: {
        limit,
        offset,
        total: countRow?.c || 0,
        hasMore: offset + spots.length < (countRow?.c || 0),
      },
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin spots list', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
