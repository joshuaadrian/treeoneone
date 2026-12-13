import {
  consumeLoginCode,
  createSession,
  isValidEmail,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { logAuthAbuse } from '../../lib/auth-abuse.js';
import {
  AUTH_VERIFY_LIMITS,
  bumpFailureCount,
  checkRateLimit,
  clientIp,
  isRateLimited,
  setRateLimited,
} from '../../lib/email-budget.js';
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
    const code = body.code || body.pin;

    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'A valid email is required', 400);
    }

    const ip = clientIp(request);
    const V = AUTH_VERIFY_LIMITS;

    // Soft throttle total verify posts per IP (success + fail).
    const ipOk = await checkRateLimit(env, `verify-pin:ip:${ip}:hour`, 40, 3600);
    if (!ipOk) {
      await logAuthAbuse(env, { kind: 'verify_block', reason: 'ip_verify_hour', email, ip });
      return errorResponse(
        request,
        env,
        'Too many PIN attempts from this network. Try again later.',
        429,
        { code: 'rate_ip' }
      );
    }

    // Email lockout after too many failures.
    if (await isRateLimited(env, `verify-lock:email:${email}`, 1, V.emailLockoutSec)) {
      await logAuthAbuse(env, { kind: 'verify_block', reason: 'email_locked', email, ip });
      return errorResponse(
        request,
        env,
        'This email is temporarily locked after too many wrong PINs. Try again in about an hour.',
        429,
        { code: 'email_locked' }
      );
    }

    // IP spray limit across all emails (failed attempts only are bumped below).
    if (
      await isRateLimited(
        env,
        `verify-fail:ip:${ip}:hour`,
        V.failsPerIpPerHour,
        3600
      )
    ) {
      await logAuthAbuse(env, { kind: 'verify_block', reason: 'ip_fail_hour', email, ip });
      return errorResponse(
        request,
        env,
        'Too many incorrect PINs from this network. Try again later.',
        429,
        { code: 'rate_ip_fail' }
      );
    }

    let consumed;
    try {
      consumed = await consumeLoginCode(env, email, code);
    } catch (err) {
      if (err.code === 'code_locked' || err.code === 'invalid_code_format') {
        await recordVerifyFailure(env, email, ip, err.code);
        throw err;
      }
      throw err;
    }

    if (!consumed?.userId) {
      await recordVerifyFailure(env, email, ip, 'bad_pin');
      return errorResponse(request, env, 'That PIN is incorrect or expired.', 401, {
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
    return errorResponse(request, env, error.message || 'Could not verify PIN', status, {
      code: error.code,
    });
  }
}

async function recordVerifyFailure(env, email, ip, reason) {
  const V = AUTH_VERIFY_LIMITS;
  await logAuthAbuse(env, { kind: 'verify_fail', reason, email, ip });

  const emailFail = await bumpFailureCount(
    env,
    `verify-fail:email:${email}:hour`,
    V.failsPerEmailPerHour,
    3600
  );
  if (emailFail.limited) {
    await setRateLimited(env, `verify-lock:email:${email}`, V.emailLockoutSec);
    await logAuthAbuse(env, { kind: 'verify_block', reason: 'email_lockout_set', email, ip });
  }

  await bumpFailureCount(env, `verify-fail:ip:${ip}:hour`, V.failsPerIpPerHour, 3600);
}
