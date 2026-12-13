import { requireAdmin } from '../../../lib/auth.js';
import { writeAudit } from '../../../lib/audit.js';
import { getAppUrl } from '../../../lib/app-url.js';
import { attachPhotos, SPOT_SELECT, validateAddress, validateCoords } from '../../../lib/spots.js';
import { deleteSpotCascade } from '../../../lib/r2.js';
import { cleanedUpEmail, sendEmail } from '../../../lib/email.js';
import { notifySpotTrimmed } from '../../../lib/push.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  try {
    const actor = await requireAdmin(env, request);
    const body = await request.json();
    const existing = await env.DB.prepare(`SELECT * FROM spots WHERE id = ?`)
      .bind(params.id)
      .first();
    if (!existing) return errorResponse(request, env, 'Spot not found', 404);

    const updates = [];
    const binds = [];
    const detail = {};

    if (body.address != null) {
      const err = validateAddress(body.address);
      if (err) return errorResponse(request, env, err, 400);
      updates.push('address = ?');
      binds.push(String(body.address).trim());
      detail.address = body.address;
    }

    if (body.description !== undefined) {
      updates.push('description = ?');
      binds.push(body.description ? String(body.description).trim().slice(0, 1000) : null);
      detail.description = body.description;
    }

    if (body.lat !== undefined || body.lng !== undefined) {
      const lat = body.lat === '' || body.lat == null ? null : Number(body.lat);
      const lng = body.lng === '' || body.lng == null ? null : Number(body.lng);
      const coordErr = validateCoords(lat, lng);
      if (coordErr) return errorResponse(request, env, coordErr, 400);
      updates.push('lat = ?', 'lng = ?');
      binds.push(lat, lng);
      detail.lat = lat;
      detail.lng = lng;
    }

    if (body.notifyEmail !== undefined) {
      const email = body.notifyEmail ? String(body.notifyEmail).trim().toLowerCase() : null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return errorResponse(request, env, 'Invalid notify email', 400);
      }
      updates.push('notify_email = ?');
      binds.push(email);
      detail.notifyEmail = email;
    }

    let statusChangedToTrimmed = false;
    let statusChangedToNeeds = false;
    if (body.status != null) {
      const status = String(body.status);
      if (status !== 'needs_trimming' && status !== 'trimmed') {
        return errorResponse(request, env, 'Invalid status', 400);
      }
      updates.push('status = ?');
      binds.push(status);
      detail.status = status;
      if (status === 'trimmed' && existing.status !== 'trimmed') {
        updates.push('trimmed_by = ?', `trimmed_at = datetime('now')`);
        binds.push(actor.id);
        statusChangedToTrimmed = true;
      }
      if (status === 'needs_trimming' && existing.status === 'trimmed') {
        updates.push('trimmed_by = NULL', 'trimmed_at = NULL');
        statusChangedToNeeds = true;
      }
    }

    if (!updates.length) return errorResponse(request, env, 'No changes', 400);

    binds.push(params.id);
    await env.DB.prepare(`UPDATE spots SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...binds)
      .run();

    await writeAudit(env, {
      actorId: actor.id,
      action: statusChangedToNeeds
        ? 'spot.reopen'
        : statusChangedToTrimmed
          ? 'spot.trim'
          : 'spot.update',
      targetType: 'spot',
      targetId: params.id,
      detail,
    });

    const row = await env.DB.prepare(`${SPOT_SELECT} WHERE s.id = ?`).bind(params.id).first();
    const [spot] = await attachPhotos(env, [row]);

    if (statusChangedToTrimmed && existing.notify_email) {
      try {
        const appUrl = getAppUrl(env, request);
        const after = (spot.photos || []).find((p) => p.kind === 'after');
        const content = cleanedUpEmail({
          address: spot.address,
          afterPhotoUrl: after ? `${appUrl}${after.url}` : null,
          trimmedAt: spot.trimmedAt || new Date(),
        });
        await sendEmail(env, { to: existing.notify_email, ...content });
      } catch (emailErr) {
        console.error('admin trim notify failed', emailErr);
      }
    }

    if (statusChangedToTrimmed) {
      context.waitUntil(
        notifySpotTrimmed(env, {
          spot: { ...spot, created_by: existing.created_by },
          actorUserId: actor.id,
        }).catch((err) => console.error('notifySpotTrimmed', err))
      );
    }

    return jsonWithCors(request, env, { spot });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin spot patch', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  try {
    const actor = await requireAdmin(env, request);
    const existing = await env.DB.prepare(`SELECT * FROM spots WHERE id = ?`)
      .bind(params.id)
      .first();
    if (!existing) return errorResponse(request, env, 'Spot not found', 404);

    await deleteSpotCascade(env, params.id);
    await writeAudit(env, {
      actorId: actor.id,
      action: 'spot.delete',
      targetType: 'spot',
      targetId: params.id,
      detail: { address: existing.address },
    });

    return jsonWithCors(request, env, { success: true });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin spot delete', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
