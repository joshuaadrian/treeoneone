import { addDays, isExpired, randomId, randomToken, sha256, toIso } from './crypto.js';

export const SESSION_COOKIE = 'too_session';
export const ROLES = {
  USER: 'user',
  ADMIN: 'admin',
  SUPER_ADMIN: 'super_admin',
};
export const STATUSES = {
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  BANNED: 'banned',
};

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

export function parseSuperAdminEmails(env) {
  return (env.SUPER_ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdminRole(role) {
  return role === ROLES.ADMIN || role === ROLES.SUPER_ADMIN;
}

export function serializeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role || ROLES.USER,
    status: row.status || STATUSES.ACTIVE,
    lastActiveAt: row.last_active_at || null,
    createdAt: row.created_at || null,
  };
}

export async function applySuperAdminEmail(env, userId, email) {
  const list = parseSuperAdminEmails(env);
  if (!list.includes(String(email || '').toLowerCase())) return false;

  await env.DB.prepare(
    `UPDATE app_users
     SET role = ?, status = 'active'
     WHERE id = ?`
  )
    .bind(ROLES.SUPER_ADMIN, userId)
    .run();
  return true;
}

export async function touchLastActive(env, userId) {
  await env.DB.prepare(
    `UPDATE app_users SET last_active_at = datetime('now') WHERE id = ?`
  )
    .bind(userId)
    .run();
}

export async function getSessionUser(env, request) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;

  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.expires_at,
            u.id, u.email, u.name, u.role, u.status, u.last_active_at, u.created_at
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

  if (row.status === STATUSES.SUSPENDED || row.status === STATUSES.BANNED) {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id).run();
    return null;
  }

  // Re-assert super-admin from env on each session read (safe, idempotent).
  await applySuperAdminEmail(env, row.id, row.email);
  if (parseSuperAdminEmails(env).includes(String(row.email).toLowerCase())) {
    row.role = ROLES.SUPER_ADMIN;
    row.status = STATUSES.ACTIVE;
  }

  // Throttle last_active writes lightly: update when missing or older than ~5 minutes.
  const last = row.last_active_at ? new Date(row.last_active_at).getTime() : 0;
  if (!last || Date.now() - last > 5 * 60_000) {
    await touchLastActive(env, row.id);
  }

  return serializeUser(row);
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

export async function requireAdmin(env, request) {
  const user = await requireUser(env, request);
  if (!isAdminRole(user.role)) {
    const err = new Error('Admin access required');
    err.status = 403;
    throw err;
  }
  return user;
}

export async function requireSuperAdmin(env, request) {
  const user = await requireUser(env, request);
  if (user.role !== ROLES.SUPER_ADMIN) {
    const err = new Error('Super admin access required');
    err.status = 403;
    throw err;
  }
  return user;
}

export async function findOrCreateUser(env, email, name = null) {
  const normalized = email.trim().toLowerCase();
  const existing = await env.DB.prepare(
    `SELECT id, email, name, role, status, last_active_at, created_at
     FROM app_users WHERE email = ?`
  )
    .bind(normalized)
    .first();

  if (existing) {
    if (existing.status === STATUSES.BANNED || existing.status === STATUSES.SUSPENDED) {
      const err = new Error(
        existing.status === STATUSES.BANNED
          ? 'This account has been banned.'
          : 'This account is suspended.'
      );
      err.status = 403;
      err.code = existing.status;
      throw err;
    }
    if (name && !existing.name) {
      await env.DB.prepare('UPDATE app_users SET name = ? WHERE id = ?')
        .bind(name, existing.id)
        .run();
      existing.name = name;
    }
    await applySuperAdminEmail(env, existing.id, existing.email);
    const refreshed = await env.DB.prepare(
      `SELECT id, email, name, role, status, last_active_at, created_at FROM app_users WHERE id = ?`
    )
      .bind(existing.id)
      .first();
    return { user: serializeUser(refreshed), created: false };
  }

  const id = randomId();
  const role = parseSuperAdminEmails(env).includes(normalized)
    ? ROLES.SUPER_ADMIN
    : ROLES.USER;

  await env.DB.prepare(
    `INSERT INTO app_users (id, email, name, role, status, last_active_at)
     VALUES (?, ?, ?, ?, 'active', datetime('now'))`
  )
    .bind(id, normalized, name, role)
    .run();

  return {
    user: serializeUser({
      id,
      email: normalized,
      name,
      role,
      status: STATUSES.ACTIVE,
      last_active_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    }),
    created: true,
  };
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

  const user = await env.DB.prepare(
    `SELECT id, status, email FROM app_users WHERE id = ?`
  )
    .bind(row.user_id)
    .first();

  if (!user || user.status === STATUSES.BANNED || user.status === STATUSES.SUSPENDED) {
    return null;
  }

  await env.DB.prepare(`UPDATE login_tokens SET used_at = datetime('now') WHERE id = ?`)
    .bind(row.id)
    .run();

  await applySuperAdminEmail(env, user.id, user.email);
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

  await touchLastActive(env, userId);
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
