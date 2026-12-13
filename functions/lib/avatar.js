import { recordStorageDelta, recordClassA } from './usage.js';
import { toUtcIso } from './time.js';

export const AVATAR_MAX_BYTES = 200 * 1024;
export const AVATAR_ALLOWED = new Set(['image/webp', 'image/jpeg', 'image/jpg', 'image/png']);
export const AVATAR_DAILY_CAP = 10;

export function avatarPublicUrl(userId, updatedAt) {
  if (!userId || !updatedAt) return null;
  const v = encodeURIComponent(String(toUtcIso(updatedAt) || updatedAt));
  return `/api/avatars/${encodeURIComponent(userId)}?v=${v}`;
}

export function avatarFields(row) {
  if (!row?.avatar_key) {
    return { avatarKey: null, avatarUpdatedAt: null, avatarUrl: null };
  }
  const updatedAt = toUtcIso(row.avatar_updated_at) || row.avatar_updated_at || null;
  return {
    avatarKey: row.avatar_key,
    avatarUpdatedAt: updatedAt,
    avatarUrl: avatarPublicUrl(row.id, updatedAt || row.avatar_key),
  };
}

/** Delete avatar object from R2 (best-effort) and clear DB columns. */
export async function clearUserAvatar(env, user, { trackStorage = true } = {}) {
  if (!user?.id) return null;
  const key = user.avatar_key;
  let byteSize = 0;

  if (key) {
    try {
      const head = await env.PHOTOS.head(key);
      byteSize = Number(head?.size || 0);
    } catch {
      /* missing object */
    }
    try {
      await env.PHOTOS.delete(key);
    } catch (err) {
      console.error('avatar R2 delete failed', key, err);
    }
  }

  await env.DB.prepare(
    `UPDATE app_users SET avatar_key = NULL, avatar_updated_at = NULL WHERE id = ?`
  )
    .bind(user.id)
    .run();

  if (trackStorage && byteSize > 0) {
    await recordStorageDelta(env, -byteSize);
  }

  return { previousKey: key || null, byteSize };
}

export async function putUserAvatar(env, userId, { bytes, contentType, previousKey, previousSize = 0 }) {
  const version = Date.now().toString(36);
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/jpeg' || contentType === 'image/jpg' ? 'jpg' : 'webp';
  const r2Key = `avatars/${userId}-${version}.${ext}`;
  const byteSize = bytes.byteLength;

  await env.PHOTOS.put(r2Key, bytes, {
    httpMetadata: {
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
    },
    customMetadata: { userId: String(userId), kind: 'avatar' },
  });

  // Class A write
  try {
    await recordClassA(env, 1);
  } catch {
    /* usage helpers may throw near cap — upload already wrote; still track below */
  }

  const updatedAt = new Date().toISOString();
  await env.DB.prepare(
    `UPDATE app_users SET avatar_key = ?, avatar_updated_at = ? WHERE id = ?`
  )
    .bind(r2Key, updatedAt, userId)
    .run();

  if (previousKey && previousKey !== r2Key) {
    try {
      await env.PHOTOS.delete(previousKey);
    } catch (err) {
      console.error('avatar previous delete failed', previousKey, err);
    }
  }

  const delta = byteSize - (previousSize || 0);
  if (delta !== 0) {
    await recordStorageDelta(env, delta);
  }

  return { r2Key, updatedAt, byteSize, url: avatarPublicUrl(userId, updatedAt) };
}
