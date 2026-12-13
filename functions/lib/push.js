import { buildPushPayload } from '@block65/webcrypto-web-push';
import { distanceKm } from './austin.js';
import { isAdminRole } from './auth.js';
import { randomId } from './crypto.js';
import { centralDayKey, formatCentral } from './time.js';
import { envInt } from './usage.js';

const BATCH = 40;

export function getPushCaps(env) {
  return {
    maxPerDay: envInt(env, 'PUSH_DAILY_CAP', 2000),
    maxPerEvent: envInt(env, 'PUSH_EVENT_CAP', 500),
  };
}

/** Daily push send tally (resets at midnight America/Chicago). */
export async function getPushUsage(env) {
  const caps = getPushCaps(env);
  const day = centralDayKey();
  const row = await env.DB.prepare(
    `SELECT push_sends_today, push_sends_day FROM usage_totals WHERE id = 1`
  ).first();
  let used = 0;
  if (row?.push_sends_day === day) used = row.push_sends_today || 0;
  return { day, used, cap: caps.maxPerDay };
}

async function claimPushBudget(env, want) {
  const caps = getPushCaps(env);
  // Daily push budget resets at midnight America/Chicago.
  const day = centralDayKey();
  const row = await env.DB.prepare(
    `SELECT push_sends_today, push_sends_day FROM usage_totals WHERE id = 1`
  ).first();

  let used = 0;
  if (row?.push_sends_day === day) used = row.push_sends_today || 0;
  const remainingDay = Math.max(0, caps.maxPerDay - used);
  const allow = Math.min(want, remainingDay, caps.maxPerEvent);
  if (allow <= 0) return 0;

  if (row?.push_sends_day === day) {
    await env.DB.prepare(
      `UPDATE usage_totals
       SET push_sends_today = push_sends_today + ?, updated_at = datetime('now')
       WHERE id = 1`
    )
      .bind(allow)
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE usage_totals
       SET push_sends_today = ?, push_sends_day = ?, updated_at = datetime('now')
       WHERE id = 1`
    )
      .bind(allow, day)
      .run();
  }
  return allow;
}

function vapidConfig(env) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return {
    subject: env.VAPID_SUBJECT || 'mailto:joshua@joshuaadrian.com',
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
}

async function deleteSubscription(env, endpoint) {
  await env.DB.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`).bind(endpoint).run();
}

async function sendOne(env, vapid, sub, payloadJson) {
  const subscription = {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.p256dh, auth: sub.auth },
  };
  const message = {
    data: typeof payloadJson === 'string' ? payloadJson : JSON.stringify(payloadJson),
    options: { ttl: 60 * 60 * 12, urgency: 'normal' },
  };
  const init = await buildPushPayload(message, subscription, vapid);
  const res = await fetch(sub.endpoint, init);
  if (res.status === 404 || res.status === 410) {
    await deleteSubscription(env, sub.endpoint);
    return false;
  }
  if (!res.ok) {
    await env.DB.prepare(
      `UPDATE push_subscriptions
       SET failures = failures + 1
       WHERE endpoint = ?`
    )
      .bind(sub.endpoint)
      .run();
    console.error('push send failed', res.status, await res.text().catch(() => ''));
    return false;
  }
  await env.DB.prepare(
    `UPDATE push_subscriptions
     SET last_success_at = datetime('now'), failures = 0
     WHERE endpoint = ?`
  )
    .bind(sub.endpoint)
    .run();
  return true;
}

async function fanOut(env, userIds, payload) {
  const vapid = vapidConfig(env);
  if (!vapid || !userIds.length) return { attempted: 0, sent: 0 };

  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return { attempted: 0, sent: 0 };

  const placeholders = unique.map(() => '?').join(',');
  const { results: subs } = await env.DB.prepare(
    `SELECT endpoint, p256dh, auth, user_id
     FROM push_subscriptions
     WHERE user_id IN (${placeholders})`
  )
    .bind(...unique)
    .all();

  const list = subs || [];
  const budget = await claimPushBudget(env, list.length);
  if (budget <= 0) {
    console.warn('push daily/event cap reached — skipping fan-out');
    return { attempted: 0, sent: 0, capped: true };
  }

  const targets = list.slice(0, budget);
  let sent = 0;
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);
    const outcomes = await Promise.all(
      chunk.map((sub) => sendOne(env, vapid, sub, payload).catch((err) => {
        console.error('push error', err);
        return false;
      }))
    );
    sent += outcomes.filter(Boolean).length;
  }
  return { attempted: targets.length, sent };
}

export async function ensureDefaultPrefs(env, userId) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO notification_prefs (user_id) VALUES (?)`
  )
    .bind(userId)
    .run();
}

export async function getNotificationPrefs(env, user) {
  await ensureDefaultPrefs(env, user.id);
  const row = await env.DB.prepare(
    `SELECT * FROM notification_prefs WHERE user_id = ?`
  )
    .bind(user.id)
    .first();
  return serializePrefs(row, user);
}

export function serializePrefs(row, user) {
  const isAdmin = isAdminRole(user?.role);
  return {
    pushEnabled: Boolean(row?.push_enabled),
    trimmed: row?.trimmed !== 0,
    nearby: Boolean(row?.nearby),
    nearbyRadiusM: row?.nearby_radius_m || 1609,
    homeLat: row?.home_lat ?? null,
    homeLng: row?.home_lng ?? null,
    allAustin: Boolean(row?.all_austin),
    adminEvents: isAdmin ? Boolean(row?.admin_events) : false,
    canAdminEvents: isAdmin,
    vapidPublicKey: null, // filled by API
  };
}

/**
 * Notify: my reported spot was trimmed.
 */
export async function notifySpotTrimmed(env, { spot, actorUserId }) {
  if (!spot?.created_by || spot.created_by === actorUserId) return;
  const prefs = await env.DB.prepare(
    `SELECT user_id FROM notification_prefs
     WHERE user_id = ? AND push_enabled = 1 AND trimmed = 1`
  )
    .bind(spot.created_by)
    .first();
  if (!prefs) return;

  const when = formatCentral(spot.trimmed_at || spot.trimmedAt || new Date());
  const where = spot.address ? ` at ${spot.address}` : '';
  return fanOut(env, [spot.created_by], {
    title: 'Spot trimmed',
    body: `Your TreeOneOne spot${where} was marked trimmed${when ? ` · ${when}` : ''}.`,
    url: `/spot/${encodeURIComponent(spot.id)}`,
    spotId: spot.id,
    type: 'trimmed',
  });
}

function prefsHomeLatLng(p) {
  // Prefer notification_prefs home; fall back to app_users starting point.
  const lat = p.home_lat != null ? Number(p.home_lat) : Number(p.user_home_lat);
  const lng = p.home_lng != null ? Number(p.home_lng) : Number(p.user_home_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

/**
 * Notify: new spot — nearby / all Austin / admin.
 * Creator is never notified. Nearby uses priority radius around home;
 * if nearby is on but no home is set, that toggle alone does not match
 * (turn on “Any new spot in Austin” or set a starting point).
 */
export async function notifyNewSpot(env, { spot, actorUserId }) {
  const spotLat = spot?.lat != null ? Number(spot.lat) : NaN;
  const spotLng = spot?.lng != null ? Number(spot.lng) : NaN;

  const { results: prefs } = await env.DB.prepare(
    `SELECT np.*, u.role, u.home_lat AS user_home_lat, u.home_lng AS user_home_lng
     FROM notification_prefs np
     JOIN app_users u ON u.id = np.user_id
     WHERE np.push_enabled = 1
       AND np.user_id != ?
       AND (np.nearby = 1 OR np.all_austin = 1 OR np.admin_events = 1)`
  )
    .bind(actorUserId)
    .all();

  const recipients = new Set();
  for (const p of prefs || []) {
    if (p.admin_events && isAdminRole(p.role)) {
      recipients.add(p.user_id);
      continue;
    }
    if (p.all_austin) {
      recipients.add(p.user_id);
      continue;
    }
    if (p.nearby && Number.isFinite(spotLat) && Number.isFinite(spotLng)) {
      const home = prefsHomeLatLng(p);
      if (!home) continue;
      const km = distanceKm(home.lat, home.lng, spotLat, spotLng);
      const radiusKm = (p.nearby_radius_m || 1609) / 1000;
      if (km <= radiusKm) recipients.add(p.user_id);
    }
  }

  if (!recipients.size) return { attempted: 0, sent: 0 };

  return fanOut(env, [...recipients], {
    title: 'New TreeOneOne spot',
    body: spot.address || 'A new branch spot was reported in Austin.',
    url: `/spot/${encodeURIComponent(spot.id)}`,
    spotId: spot.id,
    type: 'new_spot',
    badgeDelta: 1,
  });
}

/**
 * Super-admin: send a one-off test push to the actor's own subscriptions
 * so an installed PWA can verify notifications + app icon badge.
 */
export async function sendTestPush(env, userId) {
  if (!userId) return { attempted: 0, sent: 0 };
  return fanOut(env, [userId], {
    title: 'TreeOneOne test push',
    body: 'Push works. You should see a notification and an app icon badge.',
    url: '/#map',
    type: 'test_push',
    badgeDelta: 1,
  });
}

/**
 * Notify admins of a new user signup.
 */
export async function notifyNewUser(env, { newUserId, email }) {
  const { results: prefs } = await env.DB.prepare(
    `SELECT np.user_id
     FROM notification_prefs np
     JOIN app_users u ON u.id = np.user_id
     WHERE np.push_enabled = 1
       AND np.admin_events = 1
       AND u.role IN ('admin', 'super_admin')
       AND np.user_id != ?`
  )
    .bind(newUserId)
    .all();

  const ids = (prefs || []).map((p) => p.user_id);
  if (!ids.length) return { attempted: 0, sent: 0 };

  return fanOut(env, ids, {
    title: 'New TreeOneOne user',
    body: email ? `${email} signed up.` : 'A new user signed up.',
    url: `/#admin`,
    type: 'new_user',
  });
}

export async function upsertSubscription(env, userId, subscription) {
  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    const err = new Error('Invalid push subscription');
    err.status = 400;
    throw err;
  }
  await ensureDefaultPrefs(env, userId);
  const existing = await env.DB.prepare(
    `SELECT id FROM push_subscriptions WHERE endpoint = ?`
  )
    .bind(endpoint)
    .first();
  if (existing) {
    await env.DB.prepare(
      `UPDATE push_subscriptions
       SET user_id = ?, p256dh = ?, auth = ?, failures = 0
       WHERE endpoint = ?`
    )
      .bind(userId, p256dh, auth, endpoint)
      .run();
    return existing.id;
  }
  const id = randomId();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(id, userId, endpoint, p256dh, auth)
    .run();
  return id;
}

export async function removeSubscription(env, userId, endpoint) {
  if (endpoint) {
    await env.DB.prepare(
      `DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`
    )
      .bind(userId, endpoint)
      .run();
  } else {
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`)
      .bind(userId)
      .run();
  }
}
