import {
  AVATAR_ALLOWED,
  AVATAR_DAILY_CAP,
  AVATAR_MAX_BYTES,
  avatarFields,
  clearUserAvatar,
  putUserAvatar,
} from '../lib/avatar.js';
import { requireUser } from '../lib/auth.js';
import { checkRateLimit } from '../lib/email-budget.js';
import { detectImageType, stripJpegExif } from '../lib/image-bytes.js';
import { assertSameOrigin } from '../lib/same-origin.js';
import { getUsageSnapshot } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);

    const rateOk = await checkRateLimit(
      env,
      `avatar:${user.id}:day`,
      AVATAR_DAILY_CAP,
      86_400
    );
    if (!rateOk) {
      return errorResponse(
        request,
        env,
        `Avatar change limit reached (${AVATAR_DAILY_CAP}/day). Try again tomorrow.`,
        429,
        { code: 'avatar_daily_cap' }
      );
    }

    const contentTypeHeader = request.headers.get('Content-Type') || '';
    if (!contentTypeHeader.includes('multipart/form-data')) {
      return errorResponse(request, env, 'Expected multipart/form-data', 400);
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return errorResponse(request, env, 'file is required', 400);
    }
    if (file.size <= 0) {
      return errorResponse(request, env, 'Empty file', 400);
    }

    let bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectImageType(bytes);
    if (!detected || !AVATAR_ALLOWED.has(detected.contentType)) {
      return errorResponse(request, env, 'Only WebP, JPEG, or PNG images are allowed', 400);
    }
    if (detected.contentType === 'image/jpeg') {
      bytes = stripJpegExif(bytes);
    }
    if (bytes.byteLength > AVATAR_MAX_BYTES) {
      return errorResponse(
        request,
        env,
        `Avatar is too large (max ${Math.round(AVATAR_MAX_BYTES / 1024)} KB).`,
        413,
        { code: 'file_too_large' }
      );
    }

    const usage = await getUsageSnapshot(env);
    if (usage.uploadsBlocked || usage.storageBytes + bytes.byteLength > usage.storageCapBytes) {
      return errorResponse(
        request,
        env,
        'Photo storage is full for now — we’re staying on Cloudflare’s free plan.',
        503,
        { code: 'storage_cap' }
      );
    }
    if (usage.classA >= usage.classACap) {
      return errorResponse(
        request,
        env,
        'Uploads are paused this month to stay under Cloudflare’s free R2 write limit.',
        503,
        { code: 'class_a_cap' }
      );
    }

    const row = await env.DB.prepare(
      `SELECT id, avatar_key, avatar_updated_at FROM app_users WHERE id = ?`
    )
      .bind(user.id)
      .first();

    let previousSize = 0;
    if (row?.avatar_key) {
      try {
        const head = await env.PHOTOS.head(row.avatar_key);
        previousSize = Number(head?.size || 0);
      } catch {
        previousSize = 0;
      }
    }

    const saved = await putUserAvatar(env, user.id, {
      bytes,
      contentType: detected.contentType,
      previousKey: row?.avatar_key || null,
      previousSize,
    });

    return jsonWithCors(request, env, {
      success: true,
      avatarUrl: saved.url,
      avatarUpdatedAt: saved.updatedAt,
      byteSize: saved.byteSize,
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('avatar upload', error);
    return errorResponse(request, env, error.message || 'Avatar upload failed', status, {
      code: error.code,
    });
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);
    const row = await env.DB.prepare(
      `SELECT id, avatar_key, avatar_updated_at FROM app_users WHERE id = ?`
    )
      .bind(user.id)
      .first();

    if (!row?.avatar_key) {
      return jsonWithCors(request, env, { success: true, avatarUrl: null });
    }

    await clearUserAvatar(env, row);
    return jsonWithCors(request, env, { success: true, avatarUrl: null });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('avatar delete', error);
    return errorResponse(request, env, error.message || 'Could not remove avatar', status, {
      code: error.code,
    });
  }
}

/** Convenience GET for current user avatar metadata (optional). */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await requireUser(env, request);
    const row = await env.DB.prepare(
      `SELECT id, avatar_key, avatar_updated_at FROM app_users WHERE id = ?`
    )
      .bind(user.id)
      .first();
    return jsonWithCors(request, env, avatarFields(row || { id: user.id }));
  } catch (error) {
    const status = error.status || 500;
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
