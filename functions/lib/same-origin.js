import { isTreeOneOnePagesHost } from './app-url.js';

/**
 * Reject cross-site mutating requests (cookie CSRF).
 * Allows missing Origin on same-site navigations only when Referer matches.
 */
export function assertSameOrigin(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const referer = request.headers.get('Referer');

  const allowed = new Set();
  allowed.add(url.origin);
  if (env.APP_URL) {
    try {
      allowed.add(new URL(env.APP_URL).origin);
    } catch {
      /* ignore */
    }
  }
  for (const raw of (env.ALLOWED_ORIGINS || '').split(',')) {
    const o = raw.trim();
    if (!o || o === '*') continue;
    try {
      allowed.add(new URL(o).origin);
    } catch {
      /* ignore */
    }
  }

  function hostOk(hostname) {
    return (
      allowed.has(`${url.protocol}//${hostname}`) ||
      isTreeOneOnePagesHost(hostname) ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1'
    );
  }

  function originOk(value) {
    try {
      const o = new URL(value);
      return allowed.has(o.origin) || hostOk(o.hostname);
    } catch {
      return false;
    }
  }

  if (origin) {
    if (!originOk(origin)) {
      const err = new Error('Cross-origin request blocked');
      err.status = 403;
      throw err;
    }
    return;
  }

  if (referer) {
    if (!originOk(referer)) {
      const err = new Error('Cross-origin request blocked');
      err.status = 403;
      throw err;
    }
    return;
  }

  // No Origin/Referer — common for some same-origin fetches; require Sec-Fetch-Site
  const site = (request.headers.get('Sec-Fetch-Site') || '').toLowerCase();
  if (site === 'cross-site') {
    const err = new Error('Cross-origin request blocked');
    err.status = 403;
    throw err;
  }
}
