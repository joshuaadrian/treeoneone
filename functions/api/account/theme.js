import { requireUser, serializeUser } from '../../lib/auth.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Persist appearance preference on the signed-in user.
 * Body: { theme: 'light' | 'dark' | 'system' }
 */
export async function onRequestPut(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json().catch(() => ({}));
    const theme =
      body.theme === 'dark' || body.theme === 'light' || body.theme === 'system'
        ? body.theme
        : null;

    if (!theme) {
      return errorResponse(
        request,
        env,
        'theme must be "light", "dark", or "system".',
        400,
        { code: 'theme_invalid' }
      );
    }

    await env.DB.prepare(`UPDATE app_users SET theme_preference = ? WHERE id = ?`)
      .bind(theme, user.id)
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
    if (status >= 500) console.error('account theme put', error);
    return errorResponse(request, env, error.message || 'Failed', status, {
      code: error.code,
    });
  }
}
