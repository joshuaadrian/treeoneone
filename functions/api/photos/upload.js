import { requireUser } from '../../lib/auth.js';
import { randomId } from '../../lib/crypto.js';
import { ALLOWED_IMAGE_TYPES } from '../../lib/spots.js';
import { assertCanUpload, getCaps, recordUpload } from '../../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const user = await requireUser(env, request);
    const caps = getCaps(env);

    const contentType = request.headers.get('Content-Type') || '';
    if (!contentType.includes('multipart/form-data')) {
      return errorResponse(request, env, 'Expected multipart/form-data', 400);
    }

    const form = await request.formData();
    const file = form.get('file');
    const kind = String(form.get('kind') || 'before');

    if (!(file instanceof File)) {
      return errorResponse(request, env, 'file is required', 400);
    }
    if (kind !== 'before' && kind !== 'after') {
      return errorResponse(request, env, 'kind must be before or after', 400);
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      return errorResponse(request, env, 'Only JPEG, PNG, or WebP images are allowed', 400);
    }
    if (file.size <= 0) {
      return errorResponse(request, env, 'Empty file', 400);
    }

    await assertCanUpload(env, user.id, file.size);

    const id = randomId();
    const ext =
      file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const r2Key = `spots/${id}.${ext}`;

    const bytes = await file.arrayBuffer();
    const byteSize = bytes.byteLength;

    // Re-check after reading body (size may differ from File.size in edge cases)
    if (byteSize > caps.maxUploadBytes) {
      return errorResponse(
        request,
        env,
        `Photo is too large (max ${Math.round(caps.maxUploadBytes / 1024)} KB).`,
        413
      );
    }

    await env.PHOTOS.put(r2Key, bytes, {
      httpMetadata: {
        contentType: file.type,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: { uploadedBy: user.id, kind },
    });

    await env.DB.prepare(
      `INSERT INTO photos (id, spot_id, r2_key, content_type, kind, created_by, byte_size)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`
    )
      .bind(id, r2Key, file.type, kind, user.id, byteSize)
      .run();

    await recordUpload(env, byteSize);

    return jsonWithCors(
      request,
      env,
      {
        photo: {
          id,
          kind,
          contentType: file.type,
          byteSize,
          url: `/api/photos/${id}`,
        },
      },
      201
    );
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('upload error', error);
    return errorResponse(request, env, error.message || 'Upload failed', status, {
      code: error.code,
    });
  }
}
