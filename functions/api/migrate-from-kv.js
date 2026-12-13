import { randomId } from '../lib/crypto.js';
import { recordClassA, recordStorageDelta } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

/**
 * One-time import of legacy KV `requests` array into D1.
 * Protect with MIGRATE_SECRET header: X-Migrate-Secret
 *
 * Legacy shape (approx):
 * { address, author, email, description, photo (data URL), timestamp }
 */
export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const secret = request.headers.get('X-Migrate-Secret');
    if (!env.MIGRATE_SECRET || secret !== env.MIGRATE_SECRET) {
      return errorResponse(request, env, 'Unauthorized', 401);
    }

    if (!env.REQUESTS) {
      return errorResponse(request, env, 'REQUESTS KV binding is not configured', 400);
    }

    const stored = await env.REQUESTS.get('requests');
    const list = stored ? JSON.parse(stored) : [];
    if (!Array.isArray(list)) {
      return errorResponse(request, env, 'KV requests value is not an array', 400);
    }

    let imported = 0;
    let skipped = 0;
    let photosImported = 0;

    for (const item of list) {
      const legacyTimestamp = item.timestamp || item.date || null;
      if (legacyTimestamp) {
        const exists = await env.DB.prepare(
          `SELECT id FROM spots WHERE legacy_timestamp = ?`
        )
          .bind(legacyTimestamp)
          .first();
        if (exists) {
          skipped += 1;
          continue;
        }
      }

      const spotId = randomId();
      const address = (item.address || 'Unknown address').toString().slice(0, 300);
      const description = item.description ? String(item.description).slice(0, 1000) : null;
      const notifyEmail = item.email ? String(item.email).trim().toLowerCase() : null;
      const createdAt = legacyTimestamp || new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO spots (
           id, address, lat, lng, description, notify_email, status,
           created_by, created_at, legacy_timestamp
         ) VALUES (?, ?, NULL, NULL, ?, ?, 'needs_trimming', NULL, ?, ?)`
      )
        .bind(spotId, address, description, notifyEmail, createdAt, legacyTimestamp)
        .run();

      imported += 1;

      if (item.photo && typeof item.photo === 'string' && item.photo.startsWith('data:')) {
        try {
          const match = item.photo.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          if (match) {
            const contentType = match[1];
            const bin = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
            if (bin.byteLength > 0 && bin.byteLength <= 4 * 1024 * 1024) {
              const photoId = randomId();
              const ext = contentType.includes('png')
                ? 'png'
                : contentType.includes('webp')
                  ? 'webp'
                  : 'jpg';
              const r2Key = `spots/${photoId}.${ext}`;
              await env.PHOTOS.put(r2Key, bin, {
                httpMetadata: {
                  contentType,
                  cacheControl: 'public, max-age=31536000, immutable',
                },
                customMetadata: { legacy: 'true' },
              });
              await env.DB.prepare(
                `INSERT INTO photos (id, spot_id, r2_key, content_type, kind, created_by, created_at, byte_size)
                 VALUES (?, ?, ?, ?, 'before', NULL, ?, ?)`
              )
                .bind(photoId, spotId, r2Key, contentType, createdAt, bin.byteLength)
                .run();
              await recordStorageDelta(env, bin.byteLength);
              await recordClassA(env, 1);
              photosImported += 1;
            }
          }
        } catch (photoErr) {
          console.error('legacy photo import failed', photoErr);
        }
      }
    }

    return jsonWithCors(request, env, {
      success: true,
      total: list.length,
      imported,
      skipped,
      photosImported,
    });
  } catch (error) {
    console.error('migrate-from-kv error', error);
    return errorResponse(request, env, error.message || 'Migration failed', 500);
  }
}
