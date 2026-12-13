import { createLoginToken, findOrCreateUser, isValidEmail } from '../../lib/auth.js';
import { logAuthAbuse } from '../../lib/auth-abuse.js';
import { isDisposableEmail } from '../../lib/disposable-emails.js';
import {
  AUTH_SEND_LIMITS,
  checkRateLimit,
  clientIp,
  claimEmailSend,
  getEmailCaps,
} from '../../lib/email-budget.js';
import { EmailBudgetError, EmailConfigError, pinLoginEmail, sendEmail } from '../../lib/email.js';
import { notifyNewUser } from '../../lib/push.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';
import {
  SIGNUP_GEO_RULE,
  evaluateSignupGeo,
  isGeoBypassEmail,
} from '../../lib/signup-geo.js';
import { verifyTurnstile } from '../../lib/turnstile.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/** Same shape always — never leak whether an account exists. */
function genericOk(request, env, expiresAt = null) {
  return jsonWithCors(request, env, {
    success: true,
    message: 'If that email can receive mail, a sign-in PIN is on the way.',
    expiresAt,
    cooldownSec: AUTH_SEND_LIMITS.emailCooldownSec,
  });
}

async function findExistingUser(env, email) {
  return env.DB.prepare(
    `SELECT id, email, status FROM app_users WHERE email = ?`
  )
    .bind(String(email).trim().toLowerCase())
    .first();
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    assertSameOrigin(request, env);

    if (!env.RESEND_API_KEY) {
      return errorResponse(
        request,
        env,
        'Email isn’t configured yet — add the RESEND_API_KEY secret in the Cloudflare Pages dashboard (Settings → Variables and secrets). Sign-in PINs can’t send without it.',
        503,
        { code: 'resend_not_configured' }
      );
    }

    const body = await request.json().catch(() => ({}));
    const email = (body.email || '').trim().toLowerCase();
    const name = body.name ? String(body.name).trim().slice(0, 80) : null;
    const turnstileToken = body.turnstileToken || body['cf-turnstile-response'] || '';
    // Honeypot — bots fill hidden fields; humans leave empty.
    const honey = String(body.website || body.company || body.fax || '').trim();

    const ip = clientIp(request);

    if (honey) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'honeypot', email, ip });
      return genericOk(request, env);
    }

    if (!isValidEmail(email)) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'malformed_email', email, ip });
      return errorResponse(request, env, 'Enter a valid email address.', 400, {
        code: 'invalid_email',
      });
    }

    if (isDisposableEmail(email)) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'disposable_email', email, ip });
      return errorResponse(
        request,
        env,
        'Please use a lasting email address (temporary inboxes aren’t supported).',
        400,
        { code: 'disposable_email' }
      );
    }

    // Turnstile required on every send (Siteverify rejects reused tokens).
    await verifyTurnstile(env, turnstileToken, ip);

    const L = AUTH_SEND_LIMITS;

    const emailMinOk = await checkRateLimit(
      env,
      `auth-send:email:${email}:min`,
      1,
      L.emailCooldownSec
    );
    if (!emailMinOk) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'email_cooldown', email, ip });
      return errorResponse(
        request,
        env,
        'Please wait a minute before requesting another PIN.',
        429,
        { code: 'rate_email_min', cooldownSec: L.emailCooldownSec }
      );
    }

    const emailHourOk = await checkRateLimit(
      env,
      `auth-send:email:${email}:hour`,
      L.emailPerHour,
      3600
    );
    if (!emailHourOk) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'email_hour', email, ip });
      return errorResponse(
        request,
        env,
        'Too many PIN emails for this address this hour. Try again later.',
        429,
        { code: 'rate_email_hour' }
      );
    }

    const emailDayOk = await checkRateLimit(
      env,
      `auth-send:email:${email}:day`,
      L.emailPerDay,
      86_400
    );
    if (!emailDayOk) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'email_day', email, ip });
      return errorResponse(
        request,
        env,
        'Daily PIN limit reached for this email. Try again tomorrow.',
        429,
        { code: 'rate_email_day' }
      );
    }

    const ipHourOk = await checkRateLimit(env, `auth-send:ip:${ip}:hour`, L.ipPerHour, 3600);
    if (!ipHourOk) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'ip_hour', email, ip });
      return errorResponse(
        request,
        env,
        'Too many sign-in requests from this network. Please try again later.',
        429,
        { code: 'rate_ip_hour' }
      );
    }

    const ipDayOk = await checkRateLimit(env, `auth-send:ip:${ip}:day`, L.ipPerDay, 86_400);
    if (!ipDayOk) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'ip_day', email, ip });
      return errorResponse(
        request,
        env,
        'Daily sign-in limit reached for this network. Try again tomorrow.',
        429,
        { code: 'rate_ip_day' }
      );
    }

    // Geo gate for NEW sign-ups only (existing users OK from anywhere).
    // Server-side request.cf only — never trust client location. No email / Resend use on block.
    const existing = await findExistingUser(env, email);
    if (!existing && !isGeoBypassEmail(env, email)) {
      const geo = evaluateSignupGeo(request.cf, SIGNUP_GEO_RULE);
      if (!geo.allowed) {
        await logAuthAbuse(env, {
          kind: 'send_block',
          reason: `geo_${geo.reason || 'blocked'}`,
          email,
          ip,
        });
        return errorResponse(request, env, SIGNUP_GEO_RULE.message, 403, {
          code: 'signup_geo_blocked',
          country: geo.country,
          regionCode: geo.regionCode,
        });
      }
    }

    // Global daily cap (default 80) — never burn the Resend free tier.
    const caps = getEmailCaps(env);
    const claimed = await claimEmailSend(env, 'auth');
    if (!claimed) {
      await logAuthAbuse(env, { kind: 'send_block', reason: 'global_day_cap', email, ip });
      return errorResponse(
        request,
        env,
        'We’ve hit today’s sign-in email limit. Please try again tomorrow.',
        503,
        { code: 'email_daily_cap', cap: caps.maxPerDay }
      );
    }

    const { user, created } = await findOrCreateUser(env, email, name);
    const { pin, expiresAt } = await createLoginToken(env, user.id);

    const city = request.headers.get('CF-IPCity') || request.cf?.city || '';
    const region =
      request.headers.get('CF-Region') ||
      request.headers.get('CF-Region-Code') ||
      request.cf?.regionCode ||
      '';
    const content = pinLoginEmail({
      pin,
      requestedAt: new Date(),
      city: [city, region].filter(Boolean).join(', ') || null,
    });

    await sendEmail(env, {
      to: email,
      ...content,
      purpose: 'auth',
      skipBudget: true, // already claimed above
    });

    if (created) {
      context.waitUntil(
        notifyNewUser(env, { newUserId: user.id, email: user.email }).catch((err) =>
          console.error('notifyNewUser', err)
        )
      );
    }

    return genericOk(request, env, expiresAt);
  } catch (error) {
    console.error('request-link error', error);
    if (
      error.code === 'turnstile_missing' ||
      error.code === 'turnstile_failed' ||
      error.code === 'turnstile_reused'
    ) {
      await logAuthAbuse(env, {
        kind: 'send_block',
        reason: error.code,
        ip: clientIp(request),
      }).catch(() => {});
    }
    const status =
      error.status ||
      (error instanceof EmailConfigError || error instanceof EmailBudgetError ? 503 : 500);
    return errorResponse(request, env, error.message || 'Failed to send sign-in PIN', status, {
      code: error.code,
    });
  }
}
