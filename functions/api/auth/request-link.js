import { createLoginToken, findOrCreateUser, isValidEmail } from '../../lib/auth.js';
import { magicLinkEmail, sendEmail } from '../../lib/email.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const body = await request.json();
    const email = (body.email || '').trim().toLowerCase();
    const name = body.name ? String(body.name).trim().slice(0, 80) : null;

    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'A valid email is required', 400);
    }

    const user = await findOrCreateUser(env, email, name);
    const { token } = await createLoginToken(env, user.id);

    const url = new URL(request.url);
    const appUrl = env.APP_URL || url.origin;
    const link = `${appUrl}/api/auth/verify?token=${encodeURIComponent(token)}`;
    const content = magicLinkEmail({ appUrl, link });

    await sendEmail(env, { to: email, ...content });

    return jsonWithCors(request, env, {
      success: true,
      message: 'Check your email for a sign-in link.',
    });
  } catch (error) {
    console.error('request-link error', error);
    return errorResponse(request, env, error.message || 'Failed to send sign-in link', 500);
  }
}
