/**
 * Home-screen app icon badge (Badging API — iOS 16.4+ installed PWAs, some desktop).
 * Unread count is spots newer than the last time Map/List was viewed.
 * The service worker keeps a parallel count in IndexedDB for push-time updates.
 */

const LAST_SEEN_KEY = 'too:spots-last-seen';
const SW_BADGE_SET = 'too:badge-set';
const SW_BADGE_CLEAR = 'too:badge-clear';

function canBadge() {
  return typeof navigator !== 'undefined' && typeof navigator.setAppBadge === 'function';
}

export function getSpotsLastSeenIso() {
  try {
    return localStorage.getItem(LAST_SEEN_KEY) || null;
  } catch {
    return null;
  }
}

export function markSpotsSeen(iso = new Date().toISOString()) {
  try {
    localStorage.setItem(LAST_SEEN_KEY, iso);
  } catch {
    /* private mode */
  }
}

async function postToSw(message) {
  try {
    const reg = await navigator.serviceWorker?.ready;
    reg?.active?.postMessage(message);
  } catch {
    /* ignore */
  }
}

export async function setAppUnreadBadge(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (canBadge()) {
    try {
      if (n > 0) await navigator.setAppBadge(n);
      else if (typeof navigator.clearAppBadge === 'function') await navigator.clearAppBadge();
    } catch {
      /* unsupported / denied */
    }
  }
  await postToSw(n > 0 ? { type: SW_BADGE_SET, count: n } : { type: SW_BADGE_CLEAR });
  return n;
}

export async function clearAppUnreadBadge() {
  markSpotsSeen();
  return setAppUnreadBadge(0);
}

/**
 * Count spots the user has not "seen" yet (created after last Map/List view).
 * Own reports do not count toward the badge.
 */
export function countUnseenSpots(spots, { userId = null, lastSeenIso = getSpotsLastSeenIso() } = {}) {
  const list = Array.isArray(spots) ? spots : [];
  const lastMs = lastSeenIso ? Date.parse(lastSeenIso) : 0;
  const lastOk = Number.isFinite(lastMs) ? lastMs : 0;
  let n = 0;
  for (const spot of list) {
    const created = spot?.createdAt ? Date.parse(spot.createdAt) : NaN;
    if (!Number.isFinite(created) || created <= lastOk) continue;
    const creatorId = spot.createdBy?.id || spot.created_by || null;
    if (userId && creatorId && creatorId === userId) continue;
    n += 1;
  }
  return n;
}

export async function syncBadgeFromSpots(spots, { userId = null } = {}) {
  const n = countUnseenSpots(spots, { userId });
  return setAppUnreadBadge(n);
}
