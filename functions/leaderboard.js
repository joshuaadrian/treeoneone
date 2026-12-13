/**
 * SPA shell for /leaderboard (Pages Functions beat _redirects when present elsewhere).
 */
async function loadShell(request, env) {
  const url = new URL(request.url);
  for (const path of ['/index.html', '/']) {
    try {
      const res = await env.ASSETS.fetch(new Request(new URL(path, url.origin), request));
      if (res.ok) return res;
    } catch {
      /* try next */
    }
  }
  return null;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const shell = await loadShell(request, env);
  if (!shell) {
    return Response.redirect(new URL('/', request.url), 302);
  }
  const headers = new Headers(shell.headers);
  headers.set('Cache-Control', 'no-cache');
  return new Response(shell.body, { status: 200, headers });
}
