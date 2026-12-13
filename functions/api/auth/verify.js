import { getAppUrl } from '../../lib/app-url.js';

/**
 * Legacy magic-link route. PIN-only sign-in no longer uses email links.
 * Old emails that still have /api/auth/verify?token=… land on a friendly
 * “enter your PIN in the app” page instead of erroring.
 */
function pinHintPage({ appUrl }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <title>Enter your PIN · TreeOneOne</title>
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
      color: #b24d81;
      font-size: 1.7rem;
      margin: 0 0 10px;
    }
    p { margin: 0 0 14px; line-height: 1.45; }
    .hint { font-size: 0.92rem; color: #6c747a; }
    a.btn {
      display: block; text-align: center; margin-top: 8px;
      border-radius: 999px; padding: 14px 18px; font-weight: 800;
      text-transform: uppercase; letter-spacing: 0.04em; text-decoration: none;
      background: #83c30c; color: #fff;
    }
  </style>
</head>
<body>
  <main class="card">
    <h1>Use your email PIN</h1>
    <p>TreeOneOne sign-in is <strong>PIN-only</strong> now — email links don’t finish login (they often open the wrong browser).</p>
    <p>Open the TreeOneOne app on your phone (home screen or the browser tab where you asked for the email) and enter the <strong>4-digit PIN</strong> from that email.</p>
    <p class="hint">If the PIN expired, request a new one from the Sign in screen.</p>
    <a class="btn" href="${appUrl}/#account">Open TreeOneOne</a>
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

export async function onRequestGet(context) {
  const { request, env } = context;
  const appUrl = getAppUrl(env, request);
  return htmlResponse(pinHintPage({ appUrl }));
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const appUrl = getAppUrl(env, request);
  return htmlResponse(pinHintPage({ appUrl }));
}
