import { isTreeOneOnePagesHost } from './app-url.js';

const DEFAULT_HEADERS = {
  'Content-Type': 'application/json',
  'X-Content-Type-Options': 'nosniff',
};

function originAllowed(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return null;

  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const url = new URL(request.url);
  if (origin === url.origin || allowed.includes(origin) || allowed.includes('*')) {
    return origin;
  }

  try {
    const o = new URL(origin);
    if (isTreeOneOnePagesHost(o.hostname)) {
      return origin;
    }
  } catch {
    /* ignore */
  }

  return null;
}

export function corsHeaders(request, env, { allowCredentials = true } = {}) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS, PATCH',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };

  const origin = originAllowed(request, env);
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    if (allowCredentials) {
      headers['Access-Control-Allow-Credentials'] = 'true';
    }
    headers['Vary'] = 'Origin';
  }

  return headers;
}

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...DEFAULT_HEADERS, ...extraHeaders },
  });
}

export function jsonWithCors(request, env, data, status = 200, extraHeaders = {}) {
  return json(data, status, { ...corsHeaders(request, env), ...extraHeaders });
}

export function optionsResponse(request, env) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(request, env),
  });
}

export function errorResponse(request, env, message, status = 400, extra = {}) {
  return jsonWithCors(request, env, { error: message, ...extra }, status);
}

export function redirect(url, status = 302, extraHeaders = {}) {
  return new Response(null, {
    status,
    headers: { Location: url, ...extraHeaders },
  });
}
