import { requireAdmin } from '../../../lib/auth.js';
import { writeAudit } from '../../../lib/audit.js';
import { deletePhotoRecord } from '../../../lib/r2.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  try {
    const actor = await requireAdmin(env, request);
    const photo = await env.DB.prepare(
      `SELECT id, spot_id, r2_key, byte_size, kind FROM photos WHERE id = ?`
    )
      .bind(params.id)
      .first();

    if (!photo) return errorResponse(request, env, 'Photo not found', 404);

    await deletePhotoRecord(env, photo);
    await writeAudit(env, {
      actorId: actor.id,
      action: 'photo.delete',
      targetType: 'photo',
      targetId: photo.id,
      detail: { spotId: photo.spot_id, kind: photo.kind, byteSize: photo.byte_size },
    });

    return jsonWithCors(request, env, { success: true });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin photo delete', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
