import { requireUser } from '../../../lib/auth.js';
import { getAppUrl } from '../../../lib/app-url.js';
import { cleanedUpEmail, sendEmail } from '../../../lib/email.js';
import { notifySpotTrimmed } from '../../../lib/push.js';
import { assertSameOrigin } from '../../../lib/same-origin.js';
import { attachPhotos, SPOT_SELECT } from '../../../lib/spots.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env, params } = context;

  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const body = await request.json().catch(() => ({}));
    const afterPhotoId = body.afterPhotoId || null;

    const existing = await env.DB.prepare(`SELECT * FROM spots WHERE id = ?`)
      .bind(params.id)
      .first();

    if (!existing) {
      return errorResponse(request, env, 'Spot not found', 404);
    }
    if (existing.status === 'trimmed') {
      return errorResponse(request, env, 'Spot is already trimmed', 409);
    }

    if (afterPhotoId) {
      const photo = await env.DB.prepare(
        `SELECT id, spot_id, kind, created_by FROM photos WHERE id = ?`
      )
        .bind(afterPhotoId)
        .first();

      if (!photo) return errorResponse(request, env, 'Unknown after photo', 400);
      if (photo.created_by !== user.id) {
        return errorResponse(request, env, 'Photo does not belong to you', 403);
      }
      if (photo.kind !== 'after') {
        return errorResponse(request, env, 'Photo must be kind "after"', 400);
      }

      await env.DB.prepare(`UPDATE photos SET spot_id = ? WHERE id = ?`)
        .bind(params.id, afterPhotoId)
        .run();
    }

    // Atomic: only one trim wins
    const updated = await env.DB.prepare(
      `UPDATE spots
       SET status = 'trimmed', trimmed_by = ?, trimmed_at = datetime('now')
       WHERE id = ? AND status = 'needs_trimming'`
    )
      .bind(user.id, params.id)
      .run();

    if (!updated?.meta?.changes) {
      return errorResponse(request, env, 'Spot is already trimmed', 409);
    }

    const row = await env.DB.prepare(`${SPOT_SELECT} WHERE s.id = ?`).bind(params.id).first();
    const [spot] = await attachPhotos(env, [row]);

    context.waitUntil(
      (async () => {
        if (existing.notify_email) {
          try {
            const appUrl = getAppUrl(env, request);
            const after = (spot.photos || []).find((p) => p.kind === 'after');
            const afterPhotoUrl = after ? `${appUrl}${after.url}` : null;
            const content = cleanedUpEmail({
              address: existing.address,
              afterPhotoUrl,
              trimmedAt: spot.trimmedAt || new Date(),
            });
            await sendEmail(env, { to: existing.notify_email, ...content });
          } catch (emailError) {
            console.error('trim notify email failed', emailError);
          }
        }
        await notifySpotTrimmed(env, {
          spot: { ...spot, created_by: existing.created_by },
          actorUserId: user.id,
        }).catch((err) => console.error('notifySpotTrimmed', err));
      })()
    );

    return jsonWithCors(request, env, { spot });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('trim spot error', error);
    return errorResponse(request, env, error.message || 'Failed to mark trimmed', status);
  }
}
