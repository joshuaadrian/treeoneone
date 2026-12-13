import { clearSessionCookieHeader, destroySession } from '../../lib/auth.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    await destroySession(env, request);
  } catch (error) {
    console.error('logout error', error);
  }
  return jsonWithCors(
    request,
    env,
    { success: true },
    200,
    { 'Set-Cookie': clearSessionCookieHeader(request, env) }
  );
}
