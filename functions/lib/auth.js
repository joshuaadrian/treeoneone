import { avatarFields } from './avatar.js';
import { addDays, isExpired, randomId, randomToken, sha256, toIso } from './crypto.js';
import { parseUtc, toUtcIso } from './time.js';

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
  const av = avatarFields(row);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role || ROLES.USER,
    status: row.status || STATUSES.ACTIVE,
    lastActiveAt: toUtcIso(row.last_active_at),
    createdAt: toUtcIso(row.created_at),
    avatarUrl: av.avatarUrl,
    avatarUpdatedAt: toUtcIso(av.avatarUpdatedAt) || av.avatarUpdatedAt,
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
            u.id, u.email, u.name, u.role, u.status, u.last_active_at, u.created_at,
            u.avatar_key, u.avatar_updated_at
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
  const last = row.last_active_at ? parseUtc(row.last_active_at)?.getTime() || 0 : 0;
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
      `SELECT id, email, name, role, status, last_active_at, created_at, avatar_key, avatar_updated_at
       FROM app_users WHERE id = ?`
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

const MAX_CODE_ATTEMPTS = 5;

/** Cryptographically random 6-digit code (000000–999999). */
export function generateLoginCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1_000_000).padStart(6, '0');
}

/** Two-digit confirm number shown in the requesting app (10–99). */
export function generateConfirmCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(10 + (arr[0] % 90));
}

const MAX_CONFIRM_ATTEMPTS = 5;

export async function createLoginToken(env, userId) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const code = generateLoginCode();
  const codeHash = await sha256(code);
  const confirmCode = generateConfirmCode();
  const confirmHash = await sha256(confirmCode);
  const id = randomId();
  const expiresAt = toIso(new Date(Date.now() + LOGIN_TOKEN_MINUTES * 60_000));
  const pendingId = randomToken(24);
  const pendingHash = await sha256(pendingId);

  await env.DB.prepare(
    `INSERT INTO login_tokens
       (id, user_id, token_hash, code_hash, attempt_count, confirm_hash, confirm_attempts, expires_at)
     VALUES (?, ?, ?, ?, 0, ?, 0, ?)`
  )
    .bind(id, userId, tokenHash, codeHash, confirmHash, expiresAt)
    .run();

  await env.DB.prepare(
    `INSERT INTO pending_logins (id, login_token_id, user_id, status, expires_at)
     VALUES (?, ?, ?, 'pending', ?)`
  )
    .bind(pendingHash, id, userId, expiresAt)
    .run();

  return { token, code, confirmCode, pendingId, expiresAt, loginTokenId: id };
}

async function loadActiveUserForToken(env, userId) {
  const user = await env.DB.prepare(
    `SELECT id, status, email FROM app_users WHERE id = ?`
  )
    .bind(userId)
    .first();

  if (!user || user.status === STATUSES.BANNED || user.status === STATUSES.SUSPENDED) {
    return null;
  }
  return user;
}

/** Mark any pending handoff rows for this login token as approved. */
export async function approvePendingForLoginToken(env, loginTokenId) {
  if (!loginTokenId) return;
  await env.DB.prepare(
    `UPDATE pending_logins
     SET status = 'approved'
     WHERE login_token_id = ? AND status = 'pending'`
  )
    .bind(loginTokenId)
    .run();
}

/**
 * Look up a magic-link token without consuming it (for the confirm page).
 * @returns {{ id: string, userId: string, expiresAt: string } | null}
 */
export async function peekLoginToken(env, token) {
  const tokenHash = await sha256(String(token || ''));
  const row = await env.DB.prepare(
    `SELECT id, user_id, expires_at, used_at, confirm_hash, confirm_attempts
     FROM login_tokens WHERE token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;
  if (row.used_at) return null;
  if (isExpired(row.expires_at)) return null;
  const user = await loadActiveUserForToken(env, row.user_id);
  if (!user) return null;
  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: row.expires_at,
    hasConfirm: Boolean(row.confirm_hash),
    confirmAttempts: row.confirm_attempts || 0,
  };
}

/**
 * Consume a magic-link token after the user confirms with the 2-digit number
 * shown in the requesting app. GET must never call this.
 * @returns {{ userId: string, loginTokenId: string } | null}
 */
export async function consumeLoginTokenWithConfirm(env, token, confirmDigits) {
  const digits = String(confirmDigits || '')
    .replace(/\D/g, '')
    .slice(0, 2);
  if (digits.length !== 2) {
    const err = new Error('Enter the 2-digit number shown in the TreeOneOne app.');
    err.status = 400;
    err.code = 'confirm_required';
    throw err;
  }

  const tokenHash = await sha256(String(token || ''));
  const row = await env.DB.prepare(
    `SELECT id, user_id, expires_at, used_at, confirm_hash, confirm_attempts
     FROM login_tokens WHERE token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row || row.used_at || isExpired(row.expires_at)) return null;

  const user = await loadActiveUserForToken(env, row.user_id);
  if (!user) return null;

  if (!row.confirm_hash) {
    // Legacy tokens minted before confirm_hash existed — refuse (force new email).
    const err = new Error('This sign-in link is outdated. Request a new one from the app.');
    err.status = 400;
    err.code = 'confirm_missing';
    throw err;
  }

  if ((row.confirm_attempts || 0) >= MAX_CONFIRM_ATTEMPTS) {
    await env.DB.prepare(
      `UPDATE login_tokens SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL`
    )
      .bind(row.id)
      .run();
    const err = new Error('Too many incorrect confirmation numbers. Request a new sign-in email.');
    err.status = 429;
    err.code = 'confirm_locked';
    throw err;
  }

  const confirmHash = await sha256(digits);
  if (confirmHash !== row.confirm_hash) {
    const next = (row.confirm_attempts || 0) + 1;
    if (next >= MAX_CONFIRM_ATTEMPTS) {
      await env.DB.prepare(
        `UPDATE login_tokens
         SET confirm_attempts = ?, used_at = datetime('now')
         WHERE id = ?`
      )
        .bind(next, row.id)
        .run();
      const err = new Error('Too many incorrect confirmation numbers. Request a new sign-in email.');
      err.status = 429;
      err.code = 'confirm_locked';
      throw err;
    }
    await env.DB.prepare(`UPDATE login_tokens SET confirm_attempts = ? WHERE id = ?`)
      .bind(next, row.id)
      .run();
    const err = new Error('That confirmation number doesn’t match. Check the app screen and try again.');
    err.status = 400;
    err.code = 'confirm_mismatch';
    throw err;
  }

  await env.DB.prepare(`UPDATE login_tokens SET used_at = datetime('now') WHERE id = ?`)
    .bind(row.id)
    .run();

  await applySuperAdminEmail(env, user.id, user.email);
  await approvePendingForLoginToken(env, row.id);
  return { userId: row.user_id, loginTokenId: row.id };
}


/**
 * Verify a 6-digit email code for an address. Same single-use token as the link.
 * @returns {{ userId: string, loginTokenId: string } | null}
 */
export async function consumeLoginCode(env, email, code) {
  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  const digits = String(code || '')
    .replace(/\D/g, '')
    .slice(0, 6);
  if (!normalized || digits.length !== 6) {
    const err = new Error('Enter the 6-digit code from your email.');
    err.status = 400;
    err.code = 'invalid_code_format';
    throw err;
  }

  const user = await env.DB.prepare(
    `SELECT id, email, status FROM app_users WHERE email = ?`
  )
    .bind(normalized)
    .first();

  if (!user || user.status === STATUSES.BANNED || user.status === STATUSES.SUSPENDED) {
    return null;
  }

  const row = await env.DB.prepare(
    `SELECT id, user_id, code_hash, attempt_count, expires_at, used_at
     FROM login_tokens
     WHERE user_id = ? AND used_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`
  )
    .bind(user.id)
    .first();

  if (!row || !row.code_hash) return null;
  if (isExpired(row.expires_at)) return null;

  if ((row.attempt_count || 0) >= MAX_CODE_ATTEMPTS) {
    await env.DB.prepare(
      `UPDATE login_tokens SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL`
    )
      .bind(row.id)
      .run();
    const err = new Error('Too many incorrect codes. Request a new sign-in email.');
    err.status = 429;
    err.code = 'code_locked';
    throw err;
  }

  const codeHash = await sha256(digits);
  if (codeHash !== row.code_hash) {
    const next = (row.attempt_count || 0) + 1;
    if (next >= MAX_CODE_ATTEMPTS) {
      await env.DB.prepare(
        `UPDATE login_tokens
         SET attempt_count = ?, used_at = datetime('now')
         WHERE id = ?`
      )
        .bind(next, row.id)
        .run();
      const err = new Error('Too many incorrect codes. Request a new sign-in email.');
      err.status = 429;
      err.code = 'code_locked';
      throw err;
    }
    await env.DB.prepare(`UPDATE login_tokens SET attempt_count = ? WHERE id = ?`)
      .bind(next, row.id)
      .run();
    return null;
  }

  await env.DB.prepare(`UPDATE login_tokens SET used_at = datetime('now') WHERE id = ?`)
    .bind(row.id)
    .run();

  await applySuperAdminEmail(env, user.id, user.email);
  await approvePendingForLoginToken(env, row.id);
  // Code was entered in the original app context — claim handoff so poll stops cleanly.
  await env.DB.prepare(
    `UPDATE pending_logins
     SET status = 'claimed', claimed_at = datetime('now')
     WHERE login_token_id = ? AND status IN ('pending', 'approved')`
  )
    .bind(row.id)
    .run();

  return { userId: row.user_id, loginTokenId: row.id };
}

/**
 * Poll a pending login handoff. Only the client that holds pendingId can claim.
 * @returns {{ status: string, userId?: string }}
 */
export async function pollPendingLogin(env, pendingId) {
  const id = String(pendingId || '').trim();
  if (!id || id.length < 16) {
    return { status: 'invalid' };
  }
  const pendingHash = await sha256(id);
  const row = await env.DB.prepare(
    `SELECT id, user_id, status, expires_at, claimed_at
     FROM pending_logins WHERE id = ?`
  )
    .bind(pendingHash)
    .first();

  if (!row) return { status: 'not_found' };
  if (row.status === 'claimed') return { status: 'claimed' };
  if (isExpired(row.expires_at)) return { status: 'expired' };
  if (row.status === 'pending') return { status: 'pending' };

  if (row.status !== 'approved') return { status: row.status || 'unknown' };

  // Claim once: mark claimed then issue session for this context.
  const claim = await env.DB.prepare(
    `UPDATE pending_logins
     SET status = 'claimed', claimed_at = datetime('now')
     WHERE id = ? AND status = 'approved'`
  )
    .bind(row.id)
    .run();

  if (!claim.meta?.changes) {
    return { status: 'claimed' };
  }

  const user = await loadActiveUserForToken(env, row.user_id);
  if (!user) return { status: 'invalid' };

  await applySuperAdminEmail(env, user.id, user.email);
  return { status: 'approved', userId: row.user_id };
}

export function loginTokenTtlMinutes() {
  return LOGIN_TOKEN_MINUTES;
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
