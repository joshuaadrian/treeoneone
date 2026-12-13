import { addDays, isExpired, randomId, randomToken, sha256, toIso } from './crypto.js';

export const SESSION_COOKIE = 'too_session';
const SESSION_DAYS = 30;
const LOGIN_TOKEN_MINUTES = 15;

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function sessionCookieHeader(token, request, env) {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' || env.FORCE_SECURE_COOKIES === 'true';
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookieHeader(request, env) {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' || env.FORCE_SECURE_COOKIES === 'true';
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export async function getSessionUser(env, request) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;

  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.id, u.email, u.name
     FROM sessions s
     JOIN app_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;
  if (isExpired(row.expires_at)) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(row.session_id).run();
    return null;
  }

  return { id: row.id, email: row.email, name: row.name };
}

export async function requireUser(env, request) {
  const user = await getSessionUser(env, request);
  if (!user) {
    const err = new Error('Authentication required');
    err.status = 401;
    throw err;
  }
  return user;
}

export async function findOrCreateUser(env, email, name = null) {
  const normalized = email.trim().toLowerCase();
  const existing = await env.DB.prepare('SELECT id, email, name FROM app_users WHERE email = ?')
    .bind(normalized)
    .first();
  if (existing) {
    if (name && !existing.name) {
      await env.DB.prepare('UPDATE app_users SET name = ? WHERE id = ?')
        .bind(name, existing.id)
        .run();
      return { ...existing, name };
    }
    return existing;
  }

  const id = randomId();
  await env.DB.prepare('INSERT INTO app_users (id, email, name) VALUES (?, ?, ?)')
    .bind(id, normalized, name)
    .run();
  return { id, email: normalized, name };
}

export async function createLoginToken(env, userId) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const id = randomId();
  const expiresAt = toIso(new Date(Date.now() + LOGIN_TOKEN_MINUTES * 60_000));

  await env.DB.prepare(
    `INSERT INTO login_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`
  )
    .bind(id, userId, tokenHash, expiresAt)
    .run();

  return { token, expiresAt };
}

export async function consumeLoginToken(env, token) {
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT id, user_id, expires_at, used_at FROM login_tokens WHERE token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;
  if (row.used_at) return null;
  if (isExpired(row.expires_at)) return null;

  await env.DB.prepare(`UPDATE login_tokens SET used_at = datetime('now') WHERE id = ?`)
    .bind(row.id)
    .run();

  return row.user_id;
}

export async function createSession(env, userId) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const id = randomId();
  const expiresAt = toIso(addDays(new Date(), SESSION_DAYS));

  await env.DB.prepare(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`
  )
    .bind(id, userId, tokenHash, expiresAt)
    .run();

  return { token, expiresAt };
}

export async function destroySession(env, request) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return;
  const tokenHash = await sha256(token);
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  if (email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
