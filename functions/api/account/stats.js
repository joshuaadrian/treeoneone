import { requireUser } from '../../lib/auth.js';
import { computeUserAchievements } from '../../lib/ranks.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Signed-in user lifetime trims/reports, rank tier, and achievement badges.
 * Computed on read from spots (no separate tracking tables).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await requireUser(env, request);
    const stats = await computeUserAchievements(env, user.id);
    return jsonWithCors(request, env, stats);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account stats get', error);
    return errorResponse(request, env, error.message || 'Failed', status, {
      code: error.code,
    });
  }
}