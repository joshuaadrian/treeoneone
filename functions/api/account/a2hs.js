import { requireUser, serializeUser } from '../../lib/auth.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Persist Add-to-Home-Screen tip dismissal on the signed-in user.
 * Body: { dismissed: true } (only setting true is supported).
 */
export async function onRequestPut(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json().catch(() => ({}));
    const dismissed = body.dismissed !== false && body.dismissed !== 0;

    if (!dismissed) {
      return errorResponse(
        request,
        env,
        'Clearing a2hs dismissal is not supported.',
        400,
        { code: 'a2hs_clear_unsupported' }
      );
    }

    await env.DB.prepare(
      `UPDATE app_users SET a2hs_dismissed = 1 WHERE id = ?`
    )
      .bind(user.id)
      .run();

    const row = await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.role, u.status, u.last_active_at, u.created_at,
              u.avatar_key, u.avatar_updated_at, u.home_lat, u.home_lng, u.home_label,
              u.a2hs_dismissed, u.theme_preference, np.nearby_radius_m
       FROM app_users u
       LEFT JOIN notification_prefs np ON np.user_id = u.id
       WHERE u.id = ?`
    )
      .bind(user.id)
      .first();

    return jsonWithCors(request, env, {
      ok: true,
      user: serializeUser(row, { includeHome: true }),
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account a2hs put', error);
    return errorResponse(request, env, error.message || 'Failed', status, {
      code: error.code,
    });
  }
}
