import { requireUser } from '../../lib/auth.js';
import {
  ensureDefaultPrefs,
  removeSubscription,
  upsertSubscription,
} from '../../lib/push.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json();
    await upsertSubscription(env, user.id, body.subscription);
    await ensureDefaultPrefs(env, user.id);
    await env.DB.prepare(
      `UPDATE notification_prefs
       SET push_enabled = 1, updated_at = datetime('now')
       WHERE user_id = ?`
    )
      .bind(user.id)
      .run();
    return jsonWithCors(request, env, { success: true });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('push subscribe', error);
    return errorResponse(request, env, error.message || 'Subscribe failed', status);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json().catch(() => ({}));
    await removeSubscription(env, user.id, body.endpoint || null);
    if (body.disable) {
      await env.DB.prepare(
        `UPDATE notification_prefs
         SET push_enabled = 0, updated_at = datetime('now')
         WHERE user_id = ?`
      )
        .bind(user.id)
        .run();
    }
    return jsonWithCors(request, env, { success: true });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('push unsubscribe', error);
    return errorResponse(request, env, error.message || 'Unsubscribe failed', status);
  }
}
