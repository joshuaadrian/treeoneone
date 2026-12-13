import {
  consumeLoginCode,
  createSession,
  isValidEmail,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { checkRateLimit, clientIp } from '../../lib/email-budget.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    assertSameOrigin(request, env);
    const body = await request.json().catch(() => ({}));
    const email = (body.email || '').trim().toLowerCase();
    const code = body.code;

    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'A valid email is required', 400);
    }

    const ip = clientIp(request);
    const ipOk = await checkRateLimit(env, `verify-code:ip:${ip}`, 30, 3600);
    if (!ipOk) {
      return errorResponse(
        request,
        env,
        'Too many code attempts from this network. Try again later.',
        429,
        { code: 'rate_ip' }
      );
    }

    const consumed = await consumeLoginCode(env, email, code);
    if (!consumed?.userId) {
      return errorResponse(request, env, 'That code is incorrect or expired.', 401, {
        code: 'invalid_code',
      });
    }

    const session = await createSession(env, consumed.userId);
    return jsonWithCors(
      request,
      env,
      { success: true, message: 'Signed in' },
      200,
      { 'Set-Cookie': sessionCookieHeader(session.token, request, env) }
    );
  } catch (error) {
    console.error('verify-code error', error);
    const status = error.status || 500;
    return errorResponse(request, env, error.message || 'Could not verify code', status, {
      code: error.code,
    });
  }
}
