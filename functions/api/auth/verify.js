import {
  clearSessionCookieHeader,
  consumeLoginToken,
  createSession,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { getAppUrl } from '../../lib/app-url.js';
import { redirect } from '../../lib/response.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  const appUrl = getAppUrl(env, request);

  if (!token) {
    return redirect(`${appUrl}/?auth=missing`);
  }

  try {
    const consumed = await consumeLoginToken(env, token);
    if (!consumed?.userId) {
      return redirect(`${appUrl}/?auth=invalid`);
    }

    const session = await createSession(env, consumed.userId);
    // Landing tells Safari users to switch back to the home-screen app for handoff.
    return redirect(`${appUrl}/?auth=signed-in`, 302, {
      'Set-Cookie': sessionCookieHeader(session.token, request, env),
    });
  } catch (error) {
    console.error('verify error', error);
    return redirect(`${appUrl}/?auth=error`, 302, {
      'Set-Cookie': clearSessionCookieHeader(request, env),
    });
  }
}
