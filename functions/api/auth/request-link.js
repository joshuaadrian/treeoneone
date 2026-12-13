import { createLoginToken, findOrCreateUser, isValidEmail } from '../../lib/auth.js';
import { getAppUrl } from '../../lib/app-url.js';
import { EmailConfigError, magicLinkEmail, sendEmail } from '../../lib/email.js';
import { notifyNewUser } from '../../lib/push.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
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

    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'A valid email is required', 400);
    }

    const { user, created } = await findOrCreateUser(env, email, name);
    const { token } = await createLoginToken(env, user.id);

    const appUrl = getAppUrl(env, request);
    const link = `${appUrl}/api/auth/verify?token=${encodeURIComponent(token)}`;
    const content = magicLinkEmail({ appUrl, link });

    await sendEmail(env, { to: email, ...content });

    if (created) {
      context.waitUntil(
        notifyNewUser(env, { newUserId: user.id, email: user.email }).catch((err) =>
          console.error('notifyNewUser', err)
        )
      );
    }

    return jsonWithCors(request, env, {
      success: true,
      message: 'Check your email for a sign-in link.',
    });
  } catch (error) {
    console.error('request-link error', error);
    const status = error.status || (error instanceof EmailConfigError ? 503 : 500);
    return errorResponse(request, env, error.message || 'Failed to send sign-in link', status, {
      code: error.code,
    });
  }
}
