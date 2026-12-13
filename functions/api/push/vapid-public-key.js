import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.VAPID_PUBLIC_KEY) {
    return errorResponse(
      request,
      env,
      'Push is not configured yet (missing VAPID_PUBLIC_KEY).',
      503,
      { code: 'vapid_not_configured' }
    );
  }
  return jsonWithCors(request, env, {
    publicKey: env.VAPID_PUBLIC_KEY,
    subject: env.VAPID_SUBJECT || 'mailto:joshua@joshuaadrian.com',
  });
}
