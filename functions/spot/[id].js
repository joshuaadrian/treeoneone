/**
 * Per-spot share HTML: rewrite title + OG tags for crawlers, then serve the SPA shell.
 * Cached ~5 minutes at the edge.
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
  const { request, env, params } = context;
  const id = params.id;
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).toString(), { method: 'GET' });

  try {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  } catch {
    /* ignore */
  }

  const shell = await loadShell(request, env);
  if (!shell) {
    // Fall back to client hash route rather than a hard 404 shell miss
    return Response.redirect(new URL(`/?spot=${encodeURIComponent(id)}`, request.url), 302);
  }

  let spot = null;
  try {
    spot = await env.DB.prepare(
      `SELECT id, address, status, lat, lng FROM spots WHERE id = ?`
    )
      .bind(id)
      .first();
  } catch {
    /* ignore */
  }

  if (!spot) {
    const headers = new Headers(shell.headers);
    headers.set('Cache-Control', 'no-cache');
    return new Response(shell.body, { status: 200, headers });
  }

  const appUrl = env.APP_URL || new URL(request.url).origin;
  const title = `${spot.address || 'Spot'} · TreeOneOne`;
  const desc =
    spot.status === 'trimmed'
      ? `Trimmed branch report in Austin: ${spot.address || 'a spot'}.`
      : `Needs trimming in Austin: ${spot.address || 'a spot'}.`;
  const image = `${appUrl}/images/tree-one.webp`;
  const pageUrl = `${appUrl}/spot/${encodeURIComponent(id)}`;

  const rewriter = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(title);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute('content', title);
      },
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute('content', desc);
      },
    })
    .on('meta[property="og:url"]', {
      element(el) {
        el.setAttribute('content', pageUrl);
      },
    })
    .on('meta[property="og:image"]', {
      element(el) {
        el.setAttribute('content', image);
      },
    })
    .on('meta[name="twitter:title"]', {
      element(el) {
        el.setAttribute('content', title);
      },
    })
    .on('meta[name="twitter:description"]', {
      element(el) {
        el.setAttribute('content', desc);
      },
    })
    .on('meta[name="twitter:image"]', {
      element(el) {
        el.setAttribute('content', image);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute('href', pageUrl);
      },
    });

  const rewritten = rewriter.transform(shell);
  const headers = new Headers(rewritten.headers);
  headers.set('Cache-Control', 'public, max-age=300');
  const response = new Response(rewritten.body, {
    status: 200,
    headers,
  });

  try {
    context.waitUntil?.(cache.put(cacheKey, response.clone()));
  } catch {
    /* ignore */
  }
  return response;
}
