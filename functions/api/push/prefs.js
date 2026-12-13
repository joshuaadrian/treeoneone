import { isAdminRole, requireUser } from '../../lib/auth.js';
import { isWithinHomeBounds } from '../../lib/home.js';
import { getNotificationPrefs } from '../../lib/push.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

const RADIUS_CHOICES_M = [805, 1609, 3219]; // ~0.5 / 1 / 2 mi

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await requireUser(env, request);
    const prefs = await getNotificationPrefs(env, user);
    prefs.vapidPublicKey = env.VAPID_PUBLIC_KEY || null;
    prefs.radiusChoicesM = RADIUS_CHOICES_M;
    return jsonWithCors(request, env, { prefs });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('push prefs get', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}

export async function onRequestPut(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json();

    let radius = Number(body.nearbyRadiusM);
    if (!RADIUS_CHOICES_M.includes(radius)) radius = 1609;

    let homeLat = body.homeLat == null || body.homeLat === '' ? null : Number(body.homeLat);
    let homeLng = body.homeLng == null || body.homeLng === '' ? null : Number(body.homeLng);
    if (homeLat != null && (!Number.isFinite(homeLat) || homeLat < -90 || homeLat > 90)) {
      return errorResponse(request, env, 'Invalid home latitude', 400);
    }
    if (homeLng != null && (!Number.isFinite(homeLng) || homeLng < -180 || homeLng > 180)) {
      return errorResponse(request, env, 'Invalid home longitude', 400);
    }
    if (homeLat != null && homeLng != null && !isWithinHomeBounds(homeLat, homeLng)) {
      return errorResponse(
        request,
        env,
        'Home must be in the Austin / Texas area.',
        400,
        { code: 'home_out_of_bounds' }
      );
    }

    const adminEvents = isAdminRole(user.role) && body.adminEvents ? 1 : 0;

    await env.DB.prepare(
      `INSERT INTO notification_prefs (
         user_id, push_enabled, trimmed, nearby, nearby_radius_m,
         home_lat, home_lng, all_austin, admin_events, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         push_enabled = excluded.push_enabled,
         trimmed = excluded.trimmed,
         nearby = excluded.nearby,
         nearby_radius_m = excluded.nearby_radius_m,
         home_lat = excluded.home_lat,
         home_lng = excluded.home_lng,
         all_austin = excluded.all_austin,
         admin_events = excluded.admin_events,
         updated_at = datetime('now')`
    )
      .bind(
        user.id,
        body.pushEnabled ? 1 : 0,
        body.trimmed === false ? 0 : 1,
        body.nearby ? 1 : 0,
        radius,
        homeLat,
        homeLng,
        body.allAustin ? 1 : 0,
        adminEvents
      )
      .run();

    // Mirror coords onto the private profile home (keep existing label).
    if (homeLat != null && homeLng != null) {
      await env.DB.prepare(
        `UPDATE app_users SET home_lat = ?, home_lng = ? WHERE id = ?`
      )
        .bind(homeLat, homeLng, user.id)
        .run();
    }

    const prefs = await getNotificationPrefs(env, user);
    prefs.vapidPublicKey = env.VAPID_PUBLIC_KEY || null;
    prefs.radiusChoicesM = RADIUS_CHOICES_M;
    return jsonWithCors(request, env, { prefs });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('push prefs put', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
