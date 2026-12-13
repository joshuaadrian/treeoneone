import {
  createSession,
  pollPendingLogin,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { checkRateLimit, clientIp } from '../../lib/email-budget.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * GET /api/auth/poll?id=<pendingId>
 * The requesting app context polls until the magic link (or code) finishes sign-in.
 * When approved, issues a session cookie once for this context.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const pendingId = url.searchParams.get('id') || '';

    const ip = clientIp(request);
    const ipOk = await checkRateLimit(env, `poll:ip:${ip}`, 240, 60);
    if (!ipOk) {
      return errorResponse(request, env, 'Too many polls from this network.', 429, {
        code: 'rate_ip',
      });
    }

    const result = await pollPendingLogin(env, pendingId);

    if (result.status === 'approved' && result.userId) {
      const session = await createSession(env, result.userId);
      return jsonWithCors(
        request,
        env,
        { status: 'approved' },
        200,
        { 'Set-Cookie': sessionCookieHeader(session.token, request, env) }
      );
    }

    return jsonWithCors(request, env, { status: result.status });
  } catch (error) {
    console.error('poll error', error);
    return errorResponse(request, env, error.message || 'Poll failed', 500);
  }
}
