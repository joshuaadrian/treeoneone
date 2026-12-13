import {
  createSession,
  findOrCreateUser,
  isValidEmail,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

/**
 * Local/dev helper: create a session without email when DEV_AUTH_SECRET is set.
 * Never enable in production without understanding the risk.
 */
export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.DEV_AUTH_SECRET) {
    return errorResponse(request, env, 'Not found', 404);
  }

  try {
    const body = await request.json();
    if (body.secret !== env.DEV_AUTH_SECRET) {
      return errorResponse(request, env, 'Unauthorized', 401);
    }
    const email = (body.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      return errorResponse(request, env, 'Valid email required', 400);
    }

    const user = await findOrCreateUser(env, email, body.name || null);
    const session = await createSession(env, user.id);

    return jsonWithCors(
      request,
      env,
      { success: true, user: { id: user.id, email: user.email, name: user.name } },
      200,
      { 'Set-Cookie': sessionCookieHeader(session.token, request, env) }
    );
  } catch (error) {
    console.error('dev-login error', error);
    return errorResponse(request, env, error.message || 'Dev login failed', 500);
  }
}
