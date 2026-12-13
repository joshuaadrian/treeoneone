import { recordStorageDelta } from './usage.js';

/** Delete a photo row + R2 object and adjust storage counters. No ListObjects. */
export async function deletePhotoRecord(env, photo) {
  if (!photo) return;
  try {
    await env.PHOTOS.delete(photo.r2_key);
    // DeleteObject is free on R2; do not count as Class A.
  } catch (err) {
    console.error('R2 delete failed', photo.r2_key, err);
  }
  await env.DB.prepare(`DELETE FROM photos WHERE id = ?`).bind(photo.id).run();
  if (photo.byte_size > 0) {
    await recordStorageDelta(env, -photo.byte_size);
  }
}

export async function deleteSpotCascade(env, spotId) {
  const { results } = await env.DB.prepare(
    `SELECT id, r2_key, byte_size FROM photos WHERE spot_id = ?`
  )
    .bind(spotId)
    .all();

  for (const photo of results || []) {
    await deletePhotoRecord(env, photo);
  }

  await env.DB.prepare(`DELETE FROM spots WHERE id = ?`).bind(spotId).run();
}
