import {
  clearSessionCookieHeader,
  consumeLoginTokenWithConfirm,
  createSession,
  peekLoginToken,
  sessionCookieHeader,
} from '../../lib/auth.js';
import { getAppUrl } from '../../lib/app-url.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { redirect } from '../../lib/response.js';

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function confirmPage({ appUrl, token, error = '', cityHint = '' }) {
  const errBlock = error
    ? `<p class="err" role="alert">${escapeHtml(error)}</p>`
    : '';
  const hint = cityHint
    ? `<p class="hint">This sign-in was requested from <strong>${escapeHtml(cityHint)}</strong>.</p>`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>Confirm sign-in · TreeOneOne</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0; min-height: 100dvh; display: grid; place-items: center;
      font-family: Barlow, Helvetica Neue, Helvetica, Arial, sans-serif;
      color: #2d3235;
      background:
        radial-gradient(120% 80% at 10% -10%, rgba(247, 229, 33, 0.35), transparent 55%),
        linear-gradient(180deg, #e3faba 0%, #f7fff0 45%, #fff 100%);
      padding: 24px 16px;
    }
    .card {
      width: min(420px, 100%);
      background: #fff;
      border: 3px solid #c6eb83;
      border-radius: 24px;
      padding: 28px 22px 24px;
      box-shadow: 0 8px 24px rgba(131, 195, 12, 0.18);
    }
    h1 {
      font-family: Georgia, serif;
      color: #1ea962;
      font-size: 1.6rem;
      margin: 0 0 8px;
    }
    p { margin: 0 0 14px; line-height: 1.45; }
    .hint { font-size: 0.92rem; color: #6c747a; }
    .err { color: #b24d81; font-weight: 700; }
    label { display: block; font-weight: 800; text-transform: uppercase;
      font-size: 0.72rem; letter-spacing: 0.05em; margin-bottom: 6px; }
    input {
      width: 100%; box-sizing: border-box; font: inherit; font-size: 1.6rem;
      letter-spacing: 0.35em; text-align: center; font-weight: 800;
      padding: 12px; border: 3px solid #83c30c; border-radius: 14px;
    }
    button {
      margin-top: 16px; width: 100%; border: 0; border-radius: 999px;
      padding: 14px 18px; font: inherit; font-weight: 800; text-transform: uppercase;
      letter-spacing: 0.04em; background: #83c30c; color: #fff; cursor: pointer;
    }
    a { color: #1ea962; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Confirm it’s you</h1>
    <p>Enter the <strong>2-digit number</strong> shown in the TreeOneOne app (or browser tab) where you asked for the sign-in email. Email scanners can’t click this button.</p>
    ${hint}
    ${errBlock}
    <form method="POST" action="${escapeHtml(appUrl)}/api/auth/verify">
      <input type="hidden" name="token" value="${escapeHtml(token)}">
      <label for="confirm">Confirmation number</label>
      <input id="confirm" name="confirm" inputmode="numeric" autocomplete="one-time-code"
        pattern="[0-9]{2}" maxlength="2" minlength="2" placeholder="••" required autofocus>
      <button type="submit">Sign in to TreeOneOne</button>
    </form>
    <p class="hint" style="margin-top:18px">Or go back to the app and enter the <strong>6-digit code</strong> from the email instead. <a href="${escapeHtml(appUrl)}/#account">Open TreeOneOne</a></p>
  </main>
</body>
</html>`;
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const ERR_MESSAGES = {
  mismatch: 'That confirmation number doesn’t match. Check the app and try again.',
  required: 'Enter the 2-digit number shown in the app.',
  locked: 'Too many incorrect tries. Request a new sign-in email.',
  missing: 'This sign-in link is outdated. Request a new one from the app.',
  error: 'Something went wrong. Try the 6-digit code in the app, or request a new link.',
};

function errKeyFromCode(code) {
  if (code === 'confirm_mismatch') return 'mismatch';
  if (code === 'confirm_required') return 'required';
  if (code === 'confirm_locked') return 'locked';
  if (code === 'confirm_missing') return 'missing';
  return 'error';
}

/**
 * GET: show confirm page only — never consume the token (scanners prefetch GETs).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  const appUrl = getAppUrl(env, request);
  const err = url.searchParams.get('err') || '';

  if (!token) {
    return redirect(`${appUrl}/?auth=missing`);
  }

  const peeked = await peekLoginToken(env, token).catch(() => null);
  if (!peeked) {
    return redirect(`${appUrl}/?auth=invalid`);
  }

  const city = request.headers.get('CF-IPCity') || '';
  const region = request.headers.get('CF-Region') || '';
  const cityHint = [city, region].filter(Boolean).join(', ');

  return htmlResponse(
    confirmPage({
      appUrl,
      token,
      error: ERR_MESSAGES[err] || '',
      cityHint,
    })
  );
}

/**
 * POST: require confirm digits, then consume token + set session + approve handoff.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const appUrl = getAppUrl(env, request);
  let token = '';
  let confirm = '';

  try {
    try {
      assertSameOrigin(request, env);
    } catch {
      const origin = request.headers.get('Origin');
      if (origin) {
        return redirect(`${appUrl}/?auth=error`);
      }
    }

    const contentType = request.headers.get('Content-Type') || '';
    if (contentType.includes('application/json')) {
      const body = await request.json();
      token = String(body.token || '');
      confirm = String(body.confirm || body.confirmCode || '');
    } else {
      const form = await request.formData();
      token = String(form.get('token') || '');
      confirm = String(form.get('confirm') || '');
    }

    if (!token) {
      return redirect(`${appUrl}/?auth=missing`);
    }

    const consumed = await consumeLoginTokenWithConfirm(env, token, confirm);
    if (!consumed?.userId) {
      return redirect(
        `${appUrl}/api/auth/verify?token=${encodeURIComponent(token)}&err=error`
      );
    }

    const session = await createSession(env, consumed.userId);
    return redirect(`${appUrl}/?auth=signed-in`, 302, {
      'Set-Cookie': sessionCookieHeader(session.token, request, env),
    });
  } catch (error) {
    console.error('verify post error', error);
    const errKey = errKeyFromCode(error.code);
    if (token) {
      return redirect(
        `${appUrl}/api/auth/verify?token=${encodeURIComponent(token)}&err=${errKey}`
      );
    }
    return redirect(`${appUrl}/?auth=error`, 302, {
      'Set-Cookie': clearSessionCookieHeader(request, env),
    });
  }
}
