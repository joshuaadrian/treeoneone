import { requireUser } from '../../lib/auth.js';
import { randomId } from '../../lib/crypto.js';
import { detectImageType, stripJpegExif } from '../../lib/image-bytes.js';
import { assertSameOrigin } from '../../lib/same-origin.js';
import { ALLOWED_IMAGE_TYPES } from '../../lib/spots.js';
import { assertCanUpload, getCaps, recordUpload } from '../../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    assertSameOrigin(request, env);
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
    if (file.size <= 0) {
      return errorResponse(request, env, 'Empty file', 400);
    }

    let bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectImageType(bytes);
    if (!detected || !ALLOWED_IMAGE_TYPES.has(detected.contentType)) {
      return errorResponse(request, env, 'Only JPEG, PNG, or WebP images are allowed', 400);
    }

    // Prefer magic bytes over client-declared type
    if (file.type && file.type !== detected.contentType && file.type !== 'image/jpg') {
      // Mismatch is OK if client lied — we trust magic bytes. Reject only if client
      // claimed an allowed type that doesn't match? Review: reject mismatches.
      if (ALLOWED_IMAGE_TYPES.has(file.type) && file.type !== detected.contentType) {
        // image/jpg vs image/jpeg soft-allow
        const clientNorm = file.type === 'image/jpg' ? 'image/jpeg' : file.type;
        if (clientNorm !== detected.contentType) {
          return errorResponse(request, env, 'File content does not match declared type', 400);
        }
      }
    }

    if (detected.contentType === 'image/jpeg') {
      bytes = stripJpegExif(bytes);
    }

    const byteSize = bytes.byteLength;
    await assertCanUpload(env, user.id, byteSize);

    // Belt-and-suspenders: assertCanUpload already enforces this with code file_too_large.
    if (byteSize > caps.maxUploadBytes) {
      return errorResponse(
        request,
        env,
        `Photo is too large (max ${Math.round(caps.maxUploadBytes / 1024)} KB).`,
        413,
        { code: 'file_too_large' }
      );
    }

    const id = randomId();
    const r2Key = `spots/${id}.${detected.ext}`;

    await env.PHOTOS.put(r2Key, bytes, {
      httpMetadata: {
        contentType: detected.contentType,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: { uploadedBy: user.id, kind },
    });

    await env.DB.prepare(
      `INSERT INTO photos (id, spot_id, r2_key, content_type, kind, created_by, byte_size)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`
    )
      .bind(id, r2Key, detected.contentType, kind, user.id, byteSize)
      .run();

    await recordUpload(env, byteSize);

    return jsonWithCors(
      request,
      env,
      {
        photo: {
          id,
          kind,
          contentType: detected.contentType,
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
