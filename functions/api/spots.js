import { getSessionUser, isAdminRole, requireUser } from '../lib/auth.js';
import { isFarFromAustin, withAustinDefault } from '../lib/austin.js';
import { randomId } from '../lib/crypto.js';
import { notifyNewSpot } from '../lib/push.js';
import { assertSameOrigin } from '../lib/same-origin.js';
import {
  attachPhotos,
  nearDistanceBinds,
  parseNearQuery,
  SPOT_SELECT,
  spotDistanceOrderSql,
  spotDistanceSelectSql,
  validateAddress,
  validateCoords,
} from '../lib/spots.js';
import { sweepOrphansAndAuth } from '../lib/sweep.js';
import { toUtcIso } from '../lib/time.js';
import { getCaps } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

const SPOTS_CACHE_TTL_S = 45;

function spotsCacheKey(request) {
  const url = new URL(request.url);
  // Normalize: only cache public list/map shapes (no cookies in key — responses are public)
  return new Request(url.toString(), { method: 'GET' });
}

async function invalidateSpotsCache(request) {
  try {
    const cache = caches.default;
    const url = new URL(request.url);
    const origins = [url.origin];
    // Bust common variants
    const paths = [
      '/api/spots?fields=map',
      '/api/spots?fields=map&status=needs_trimming',
      '/api/spots?fields=map&status=trimmed',
      '/api/spots?status=needs_trimming&limit=50&offset=0',
      '/api/spots?status=trimmed&limit=50&offset=0',
      '/api/spots?limit=50&offset=0',
    ];
    await Promise.all(
      origins.flatMap((origin) =>
        paths.map((p) => cache.delete(new Request(new URL(p, origin).toString(), { method: 'GET' })))
      )
    );
  } catch {
    /* ignore */
  }
}

async function geocodeAddressForSpot(env, address) {
  try {
    const { forwardGeocode } = await import('./geocode.js');
    if (typeof forwardGeocode === 'function') {
      const result = await forwardGeocode(env, address);
      if (result?.lat != null && result?.lng != null) {
        return { lat: result.lat, lng: result.lng, address: result.address || address };
      }
    }
  } catch (err) {
    console.warn('spot geocode waitUntil', err);
  }
  // Street not found in Nominatim — still place on Austin default so it appears on the map.
  const { AUSTIN } = await import('../lib/austin.js');
  return {
    lat: AUSTIN.lat,
    lng: AUSTIN.lng,
    address: withAustinDefault(address),
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const q = (url.searchParams.get('q') || '').trim();
    const fields = url.searchParams.get('fields');
    const sort = (url.searchParams.get('sort') || 'newest').trim().toLowerCase();
    const near = parseNearQuery(url.searchParams);
    const caps = getCaps(env);

    if (near?.error) {
      return errorResponse(request, env, near.error, 400);
    }
    if (sort === 'nearest') {
      if (!near) {
        return errorResponse(request, env, 'sort=nearest requires nearLat and nearLng', 400);
      }
    } else if (sort !== 'newest') {
      return errorResponse(request, env, 'sort must be newest or nearest', 400);
    }

    // Edge-cache public list/map (no auth-varying fields for non-admin emails —
    // emails are stripped unless admin; skip cache when Cookie present + admin would need emails)
    const hasCookie = Boolean(request.headers.get('Cookie'));
    const canCache = !q && !hasCookie && !near && sort !== 'nearest';

    if (canCache) {
      const cached = await caches.default.match(spotsCacheKey(request));
      if (cached) return cached;
    }

    // Lean map payload: coords + status only (address for pin title / tap)
    if (fields === 'map') {
      const where = ['s.lat IS NOT NULL', 's.lng IS NOT NULL'];
      const binds = [];
      if (status === 'needs_trimming' || status === 'trimmed') {
        where.push('s.status = ?');
        binds.push(status);
      }
      const { results } = await env.DB.prepare(
        `SELECT s.id, s.lat, s.lng, s.status, s.address, s.created_at, s.created_by
         FROM spots s
         WHERE ${where.join(' AND ')}
         ORDER BY s.created_at DESC
         LIMIT 2000`
      )
        .bind(...binds)
        .all();
      const mapSpots = (results || []).map((row) => ({
        id: row.id,
        lat: row.lat,
        lng: row.lng,
        status: row.status,
        address: row.address,
        createdAt: toUtcIso(row.created_at),
        createdBy: row.created_by ? { id: row.created_by } : null,
      }));
      const response = jsonWithCors(request, env, { spots: mapSpots }, 200, {
        'Cache-Control': 'public, max-age=45',
        'CDN-Cache-Control': 'public, max-age=45',
      });
      if (canCache) {
        try {
          context.waitUntil?.(caches.default.put(spotsCacheKey(request), response.clone()));
        } catch {
          /* ignore */
        }
      }
      return response;
    }

    const limit = Math.min(
      Math.max(1, Number(url.searchParams.get('limit')) || caps.listPageSize),
      100
    );
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);

    const where = [];
    const binds = [];

    if (status === 'needs_trimming' || status === 'trimmed') {
      where.push('s.status = ?');
      binds.push(status);
    }

    if (q) {
      where.push('(s.address LIKE ? OR IFNULL(s.description, "") LIKE ?)');
      binds.push(`%${q}%`, `%${q}%`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const includeDistance = Boolean(near);
    const selectSql = includeDistance
      ? `${SPOT_SELECT.trim()},\n    ${spotDistanceSelectSql()}`
      : SPOT_SELECT;

    // Fetch one extra row instead of COUNT(*) — cheaper as the table grows.
    // Prefer status+created_at index when filtering by status without search.
    let orderSql =
      'ORDER BY CASE s.status WHEN \'needs_trimming\' THEN 0 ELSE 1 END, s.created_at DESC';
    if (sort === 'nearest' && near) {
      orderSql = `ORDER BY ${spotDistanceOrderSql()}, s.created_at DESC`;
    } else if (status === 'needs_trimming' || status === 'trimmed') {
      orderSql = 'ORDER BY s.created_at DESC';
    }

    const distanceBinds = includeDistance ? nearDistanceBinds(near.nearLat, near.nearLng) : [];
    const orderDistanceBinds = sort === 'nearest' && near ? nearDistanceBinds(near.nearLat, near.nearLng) : [];

    const sql = `${selectSql}
      ${whereSql}
      ${orderSql}
      LIMIT ? OFFSET ?`;

    const { results } = await env.DB.prepare(sql)
      .bind(...binds, ...distanceBinds, ...orderDistanceBinds, limit + 1, offset)
      .all();

    const rows = results || [];
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const viewer = await getSessionUser(env, request);
    const spots = await attachPhotos(env, pageRows, {
      includeEmails: isAdminRole(viewer?.role),
      includeDistance,
    });

    const response = jsonWithCors(
      request,
      env,
      {
        spots,
        page: {
          limit,
          offset,
          // Approximate total for UI; exact COUNT dropped for free-tier reads
          total: offset + spots.length + (hasMore ? 1 : 0),
          hasMore,
        },
      },
      200,
      canCache
        ? {
            'Cache-Control': 'public, max-age=45',
            'CDN-Cache-Control': 'public, max-age=45',
          }
        : { 'Cache-Control': 'private, no-store' }
    );

    if (canCache && !isAdminRole(viewer?.role)) {
      try {
        context.waitUntil?.(caches.default.put(spotsCacheKey(request), response.clone()));
      } catch {
        /* ignore */
      }
    }
    return response;
  } catch (error) {
    console.error('list spots error', error);
    return errorResponse(request, env, error.message || 'Failed to load spots', 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json();
    const caps = getCaps(env);

    const address = withAustinDefault((body.address || '').trim());
    const description = body.description ? String(body.description).trim().slice(0, 1000) : null;
    // Notify uses account email when checkbox is set — no free-text notify address.
    const notifyOptIn = Boolean(body.notifyOnTrim || body.notifyEmail === true);
    const notifyEmail = notifyOptIn ? user.email : null;
    const lat = body.lat == null || body.lat === '' ? null : Number(body.lat);
    const lng = body.lng == null || body.lng === '' ? null : Number(body.lng);
    const photoIds = Array.isArray(body.photoIds)
      ? body.photoIds.slice(0, caps.maxPhotosPerSpot)
      : [];

    const addressErr = validateAddress(address);
    if (addressErr) return errorResponse(request, env, addressErr, 400);

    const coordErr = validateCoords(lat, lng);
    if (coordErr) return errorResponse(request, env, coordErr, 400);

    if (!photoIds.length) {
      return errorResponse(request, env, 'At least one photo is required', 400);
    }

    if (Array.isArray(body.photoIds) && body.photoIds.length > caps.maxPhotosPerSpot) {
      return errorResponse(
        request,
        env,
        `At most ${caps.maxPhotosPerSpot} photos per spot`,
        400
      );
    }

    // Validate all photos BEFORE inserting the spot (prevents ghost spots).
    const placeholders = photoIds.map(() => '?').join(',');
    const { results: photos } = await env.DB.prepare(
      `SELECT id, spot_id, kind, created_by FROM photos WHERE id IN (${placeholders})`
    )
      .bind(...photoIds)
      .all();

    const byId = new Map((photos || []).map((p) => [p.id, p]));
    for (const photoId of photoIds) {
      const photo = byId.get(photoId);
      if (!photo) {
        return errorResponse(request, env, 'Unknown photo upload', 400);
      }
      if (photo.created_by !== user.id) {
        return errorResponse(request, env, 'Photo does not belong to you', 403);
      }
      if (photo.spot_id) {
        return errorResponse(request, env, 'Photo already attached', 400);
      }
      if (photo.kind !== 'before') {
        return errorResponse(request, env, 'Submit photos must be "before" kind', 400);
      }
    }

    const id = randomId();
    const statements = [
      env.DB.prepare(
        `INSERT INTO spots (id, address, lat, lng, description, notify_email, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, 'needs_trimming', ?)`
      ).bind(id, address, lat, lng, description, notifyEmail, user.id),
      ...photoIds.map((photoId) =>
        env.DB.prepare(`UPDATE photos SET spot_id = ? WHERE id = ? AND spot_id IS NULL`).bind(
          id,
          photoId
        )
      ),
    ];
    await env.DB.batch(statements);

    const row = await env.DB.prepare(`${SPOT_SELECT} WHERE s.id = ?`).bind(id).first();
    const [spot] = await attachPhotos(env, [row]);
    const far =
      lat != null && lng != null && isFarFromAustin(lat, lng)
        ? 'This spot looks outside the Austin, TX area — saved anyway.'
        : undefined;

    context.waitUntil(
      (async () => {
        await invalidateSpotsCache(request);
        await sweepOrphansAndAuth(env).catch((e) => console.error('sweep', e));
        let notifySpot = spot;
        if (lat == null || lng == null) {
          const geo = await geocodeAddressForSpot(env, address);
          if (geo) {
            await env.DB.prepare(`UPDATE spots SET lat = ?, lng = ?, address = ? WHERE id = ?`)
              .bind(geo.lat, geo.lng, geo.address || address, id)
              .run();
            await invalidateSpotsCache(request);
            // Nearby push needs coordinates — use post-geocode values, not the pre-geo snapshot.
            notifySpot = {
              ...spot,
              lat: geo.lat,
              lng: geo.lng,
              address: geo.address || spot.address,
            };
          }
        }
        await notifyNewSpot(env, { spot: notifySpot, actorUserId: user.id }).catch((err) =>
          console.error('notifyNewSpot', err)
        );
      })()
    );

    return jsonWithCors(request, env, { spot, warning: far }, 201);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('create spot error', error);
    return errorResponse(request, env, error.message || 'Failed to create spot', status);
  }
}

// TTL constant kept for documentation / future use
void SPOTS_CACHE_TTL_S;
