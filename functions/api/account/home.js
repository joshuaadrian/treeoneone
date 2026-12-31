import { requireUser, serializeUser } from '../../lib/auth.js';
import {
  clearUserHome,
  loadUserHome,
  parseHomeInput,
  setUserHome,
} from '../../lib/home.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await requireUser(env, request);
    const home = await loadUserHome(env, user.id);
    return jsonWithCors(request, env, { home });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account home get', error);
    return errorResponse(request, env, error.message || 'Failed', status, {
      code: error.code,
    });
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json().catch(() => ({}));
    const { lat, lng, label } = parseHomeInput(body);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return errorResponse(request, env, 'Latitude and longitude are required.', 400, {
        code: 'home_coords_required',
      });
    }

    const home = await setUserHome(env, user.id, { lat, lng, label });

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
      home,
      user: serializeUser(row, { includeHome: true }),
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account home put', error);
    return errorResponse(request, env, error.message || 'Failed to save home', status, {
      code: error.code,
    });
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    await clearUserHome(env, user.id);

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
      home: null,
      user: serializeUser(row, { includeHome: true }),
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account home delete', error);
    return errorResponse(request, env, error.message || 'Failed to clear home', status, {
      code: error.code,
    });
  }
}

