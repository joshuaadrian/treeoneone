import { getSessionUser, isAdminRole } from '../../lib/auth.js';
import { attachPhotos, SPOT_SELECT } from '../../lib/spots.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env, params } = context;
  try {
    const row = await env.DB.prepare(`${SPOT_SELECT} WHERE s.id = ?`)
      .bind(params.id)
      .first();

    if (!row) {
      return errorResponse(request, env, 'Spot not found', 404);
    }

    const user = await getSessionUser(env, request);
    const includeEmails = isAdminRole(user?.role);
    const [spot] = await attachPhotos(env, [row], { includeEmails });
    return jsonWithCors(request, env, { spot });
  } catch (error) {
    console.error('get spot error', error);
    return errorResponse(request, env, error.message || 'Failed to load spot', 500);
  }
}
