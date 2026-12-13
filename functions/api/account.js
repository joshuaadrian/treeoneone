import {
  clearSessionCookieHeader,
  parseSuperAdminEmails,
  requireUser,
  ROLES,
} from '../lib/auth.js';
import { writeAudit } from '../lib/audit.js';
import { clearUserAvatar } from '../lib/avatar.js';
import { deletePhotoRecord, deleteSpotCascade } from '../lib/r2.js';
import { assertSameOrigin } from '../lib/same-origin.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Self-serve account wipe: spots they created (+ photos), after-photos they
 * uploaded on others' spots, sessions, tokens, push, prefs, user row.
 * Nulls trimmed_by on spots they trimmed for others.
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    assertSameOrigin(request, env);
    const user = await requireUser(env, request);

    const body = await request.json().catch(() => ({}));
    const confirm = String(body.confirm || '')
      .trim()
      .toLowerCase();
    if (confirm !== 'delete') {
      return errorResponse(
        request,
        env,
        'Type “delete” to confirm account deletion',
        400,
        { code: 'confirm_required' }
      );
    }

    const emailLower = String(user.email || '').toLowerCase();
    if (
      user.role === ROLES.SUPER_ADMIN ||
      parseSuperAdminEmails(env).includes(emailLower)
    ) {
      return errorResponse(
        request,
        env,
        'The super admin account can’t self-delete. Remove it from SUPER_ADMIN_EMAILS first, or ask another admin for help.',
        403,
        { code: 'super_admin_blocked' }
      );
    }

    const userId = user.id;

    const avatarRow = await env.DB.prepare(
      `SELECT id, avatar_key, avatar_updated_at FROM app_users WHERE id = ?`
    )
      .bind(userId)
      .first();
    if (avatarRow?.avatar_key) {
      await clearUserAvatar(env, avatarRow);
    }

    // Spots this user submitted (cascade photos + R2)
    const { results: ownedSpots } = await env.DB.prepare(
      `SELECT id FROM spots WHERE created_by = ?`
    )
      .bind(userId)
      .all();
    for (const spot of ownedSpots || []) {
      await deleteSpotCascade(env, spot.id);
    }

    // Photos they uploaded that remain (after-photos on others' spots, orphans)
    const { results: leftoverPhotos } = await env.DB.prepare(
      `SELECT id, r2_key, byte_size FROM photos WHERE created_by = ?`
    )
      .bind(userId)
      .all();
    for (const photo of leftoverPhotos || []) {
      await deletePhotoRecord(env, photo);
    }

    // They trimmed someone else's spot — keep the spot, drop the attribution
    await env.DB.prepare(`UPDATE spots SET trimmed_by = NULL WHERE trimmed_by = ?`)
      .bind(userId)
      .run();

    // Push + prefs (also CASCADE from app_users, but delete explicitly)
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).bind(userId),
      env.DB.prepare(`DELETE FROM notification_prefs WHERE user_id = ?`).bind(userId),
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId),
      env.DB.prepare(`DELETE FROM login_tokens WHERE user_id = ?`).bind(userId),
    ]);

    // Audit before deleting the user (actor_id will SET NULL on delete)
    await writeAudit(env, {
      actorId: userId,
      action: 'account.self_delete',
      targetType: 'user',
      targetId: userId,
      detail: {
        spotsDeleted: (ownedSpots || []).length,
        photosDeleted: (leftoverPhotos || []).length,
      },
    });

    await env.DB.prepare(`DELETE FROM app_users WHERE id = ?`).bind(userId).run();

    return jsonWithCors(
      request,
      env,
      { success: true },
      200,
      { 'Set-Cookie': clearSessionCookieHeader(request, env) }
    );
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('account delete', error);
    return errorResponse(request, env, error.message || 'Failed to delete account', status, {
      code: error.code,
    });
  }
}
