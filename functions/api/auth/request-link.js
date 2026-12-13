import { createLoginToken, findOrCreateUser, isValidEmail } from '../../lib/auth.js';
import { getAppUrl } from '../../lib/app-url.js';
import {
  checkRateLimit,
  clientIp,
} from '../../lib/email-budget.js';
import { EmailBudgetError, EmailConfigError, magicLinkEmail, sendEmail } from '../../lib/email.js';
import { notifyNewUser } from '../../lib/push.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';
import { verifyTurnstile } from '../../lib/turnstile.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    assertSameOrigin(request, env);

    if (!env.RESEND_API_KEY) {
      return errorResponse(
        request,
        env,
        'Email isn’t configured yet — add the RESEND_API_KEY secret in the Cloudflare Pages dashboard (Settings → Variables and secrets). Sign-in links can’t send without it.',
        503,
        { code: 'resend_not_configured' }
      );
    }

    const body = await request.json();
    const email = (body.email || '').trim().toLowerCase();
    const name = body.name ? String(body.name).trim().slice(0, 80) : null;
    const turnstileToken = body.turnstileToken || body['cf-turnstile-response'] || '';

    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'A valid email is required', 400);
    }

    const ip = clientIp(request);
    await verifyTurnstile(env, turnstileToken, ip);

    const emailMinOk = await checkRateLimit(env, `email:${email}:min`, 1, 60);
    if (!emailMinOk) {
      return errorResponse(
        request,
        env,
        'Please wait a minute before requesting another sign-in link for this email.',
        429,
        { code: 'rate_email_min' }
      );
    }
    const emailHourOk = await checkRateLimit(env, `email:${email}:hour`, 5, 3600);
    if (!emailHourOk) {
      return errorResponse(
        request,
        env,
        'Too many sign-in links for this email this hour. Try again later.',
        429,
        { code: 'rate_email_hour' }
      );
    }
    const ipHourOk = await checkRateLimit(env, `ip:${ip}:hour`, 10, 3600);
    if (!ipHourOk) {
      return errorResponse(
        request,
        env,
        'Too many sign-in requests from this network. Please try again later.',
        429,
        { code: 'rate_ip_hour' }
      );
    }
    // Global auth send cap (protects Resend 100/day from rotating IPs)
    const globalHourOk = await checkRateLimit(env, `auth:global:hour`, 15, 3600);
    if (!globalHourOk) {
      return errorResponse(
        request,
        env,
        'Sign-in is temporarily limited. Please try again in a bit.',
        429,
        { code: 'rate_auth_global' }
      );
    }

    const { user, created } = await findOrCreateUser(env, email, name);
    const { token, code, confirmCode, pendingId, expiresAt } = await createLoginToken(
      env,
      user.id
    );

    const appUrl = getAppUrl(env, request);
    const link = `${appUrl}/api/auth/verify?token=${encodeURIComponent(token)}`;
    const city = request.headers.get('CF-IPCity') || '';
    const region = request.headers.get('CF-Region') || request.headers.get('CF-Region-Code') || '';
    const content = magicLinkEmail({
      appUrl,
      link,
      code,
      requestedAt: new Date(),
      city: [city, region].filter(Boolean).join(', ') || null,
    });

    await sendEmail(env, { to: email, ...content, purpose: 'auth' });

    if (created) {
      context.waitUntil(
        notifyNewUser(env, { newUserId: user.id, email: user.email }).catch((err) =>
          console.error('notifyNewUser', err)
        )
      );
    }

    return jsonWithCors(request, env, {
      success: true,
      message: 'Check your email for a sign-in link or 6-digit code.',
      pendingId,
      confirmCode,
      expiresAt,
    });
  } catch (error) {
    console.error('request-link error', error);
    const status =
      error.status ||
      (error instanceof EmailConfigError || error instanceof EmailBudgetError ? 503 : 500);
    return errorResponse(request, env, error.message || 'Failed to send sign-in link', status, {
      code: error.code,
    });
  }
}
