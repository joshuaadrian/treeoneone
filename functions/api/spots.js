import { getSessionUser, isAdminRole, requireUser } from '../lib/auth.js';
import { isFarFromAustin, withAustinDefault } from '../lib/austin.js';
import { randomId } from '../lib/crypto.js';
import { notifyNewSpot } from '../lib/push.js';
import {
  attachPhotos,
  SPOT_SELECT,
  validateAddress,
  validateCoords,
} from '../lib/spots.js';
import { getCaps } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const q = (url.searchParams.get('q') || '').trim();
    const fields = url.searchParams.get('fields');
    const caps = getCaps(env);

    // Lean map payload: coords only, no photos join (keeps D1/reads cheap).
    if (fields === 'map') {
      const where = ['s.lat IS NOT NULL', 's.lng IS NOT NULL'];
      const binds = [];
      if (status === 'needs_trimming' || status === 'trimmed') {
        where.push('s.status = ?');
        binds.push(status);
      }
      const { results } = await env.DB.prepare(
        `SELECT s.id, s.lat, s.lng, s.status, s.address
         FROM spots s
         WHERE ${where.join(' AND ')}
         ORDER BY s.created_at DESC
         LIMIT 2000`
      )
        .bind(...binds)
        .all();
      return jsonWithCors(request, env, { spots: results || [] });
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

    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM spots s ${whereSql}`
    )
      .bind(...binds)
      .first();

    const sql = `${SPOT_SELECT}
      ${whereSql}
      ORDER BY
        CASE s.status WHEN 'needs_trimming' THEN 0 ELSE 1 END,
        s.created_at DESC
      LIMIT ? OFFSET ?`;

    const { results } = await env.DB.prepare(sql)
      .bind(...binds, limit, offset)
      .all();

    const viewer = await getSessionUser(env, request);
    const spots = await attachPhotos(env, results || [], {
      includeEmails: isAdminRole(viewer?.role),
    });
    const total = countRow?.c || 0;
    return jsonWithCors(request, env, {
      spots,
      page: { limit, offset, total, hasMore: offset + spots.length < total },
    });
  } catch (error) {
    console.error('list spots error', error);
    return errorResponse(request, env, error.message || 'Failed to load spots', 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const user = await requireUser(env, request);
    const body = await request.json();
    const caps = getCaps(env);

    const address = withAustinDefault((body.address || '').trim());
    const description = body.description ? String(body.description).trim().slice(0, 1000) : null;
    const notifyEmail = body.notifyEmail ? String(body.notifyEmail).trim().toLowerCase() : null;
    const lat = body.lat == null || body.lat === '' ? null : Number(body.lat);
    const lng = body.lng == null || body.lng === '' ? null : Number(body.lng);
    const photoIds = Array.isArray(body.photoIds)
      ? body.photoIds.slice(0, caps.maxPhotosPerSpot)
      : [];

    const addressErr = validateAddress(address);
    if (addressErr) return errorResponse(request, env, addressErr, 400);

    const coordErr = validateCoords(lat, lng);
    if (coordErr) return errorResponse(request, env, coordErr, 400);

    if (notifyEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notifyEmail)) {
      return errorResponse(request, env, 'Invalid notify email', 400);
    }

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

    const id = randomId();
    await env.DB.prepare(
      `INSERT INTO spots (id, address, lat, lng, description, notify_email, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'needs_trimming', ?)`
    )
      .bind(id, address, lat, lng, description, notifyEmail, user.id)
      .run();

    for (const photoId of photoIds) {
      const photo = await env.DB.prepare(
        `SELECT id, spot_id, kind, created_by FROM photos WHERE id = ?`
      )
        .bind(photoId)
        .first();

      if (!photo) {
        return errorResponse(request, env, 'Unknown photo upload', 400);
      }
      if (photo.created_by !== user.id) {
        return errorResponse(request, env, 'Photo does not belong to you', 403);
      }
      if (photo.spot_id && photo.spot_id !== id) {
        return errorResponse(request, env, 'Photo already attached', 400);
      }
      if (photo.kind !== 'before') {
        return errorResponse(request, env, 'Submit photos must be "before" kind', 400);
      }

      await env.DB.prepare(`UPDATE photos SET spot_id = ? WHERE id = ?`)
        .bind(id, photoId)
        .run();
    }

    const row = await env.DB.prepare(`${SPOT_SELECT} WHERE s.id = ?`).bind(id).first();
    const [spot] = await attachPhotos(env, [row]);
    const far =
      lat != null && lng != null && isFarFromAustin(lat, lng)
        ? 'This spot looks outside the Austin, TX area — saved anyway.'
        : undefined;

    context.waitUntil(
      notifyNewSpot(env, { spot, actorUserId: user.id }).catch((err) =>
        console.error('notifyNewSpot', err)
      )
    );

    return jsonWithCors(request, env, { spot, warning: far }, 201);
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('create spot error', error);
    return errorResponse(request, env, error.message || 'Failed to create spot', status);
  }
}
