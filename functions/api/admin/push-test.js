import { requireSuperAdmin } from '../../lib/auth.js';
import { sendTestPush } from '../../lib/push.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Super-admin only: fire a test Web Push to the caller's subscriptions
 * (notification + app icon badge bump).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireSuperAdmin(env, request);
    const result = await sendTestPush(env, user.id);
    if (result?.capped) {
      return errorResponse(
        request,
        env,
        'Push daily/event cap reached — try again tomorrow (Central time).',
        429,
        { code: 'push_capped' }
      );
    }
    if (!result?.attempted) {
      return errorResponse(
        request,
        env,
        'No push subscription on file for your account. Turn on notifications from this device first.',
        400,
        { code: 'push_no_subscription' }
      );
    }
    return jsonWithCors(request, env, {
      ok: true,
      attempted: result.attempted,
      sent: result.sent,
      message:
        result.sent > 0
          ? 'Test push sent. Check this device for a notification and app icon badge.'
          : 'Tried to send, but the push service rejected the delivery. Re-enable notifications on this device.',
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin push-test', error);
    return errorResponse(request, env, error.message || 'Failed to send test push', status);
  }
}
