/**
 * Public site origin for emails and absolute links.
 * On *.pages.dev (and local), always use the incoming request origin so
 * branch preview URLs work without per-branch APP_URL values.
 */
export function getAppUrl(env, request) {
  const url = new URL(request.url);
  const host = url.hostname;

  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.pages.dev') ||
    host === 'pages.dev'
  ) {
    return url.origin;
  }

  if (env.APP_URL) return String(env.APP_URL).replace(/\/$/, '');
  return url.origin;
}

/** True for treeoneone.pages.dev and any *.treeoneone.pages.dev preview host. */
export function isTreeOneOnePagesHost(hostname) {
  return (
    hostname === 'treeoneone.pages.dev' ||
    hostname.endsWith('.treeoneone.pages.dev')
  );
}
