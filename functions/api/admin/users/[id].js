import {
  requireAdmin,
  ROLES,
  serializeUser,
  STATUSES,
} from '../../../lib/auth.js';
import { writeAudit } from '../../../lib/audit.js';
import { clearUserAvatar } from '../../../lib/avatar.js';
import { deletePhotoRecord } from '../../../lib/r2.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../../../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * DELETE user policy:
 * - Spots they created stay on the map (community data). created_by / trimmed_by set NULL.
 * - Their unattached (pending) uploads are deleted from R2 + D1.
 * - Sessions and login tokens are removed.
 * - Account row is deleted.
 */
export async function onRequestDelete(context) {
  const { request, env, params } = context;
  try {
    const actor = await requireAdmin(env, request);
    const target = await env.DB.prepare(
      `SELECT * FROM app_users WHERE id = ?`
    )
      .bind(params.id)
      .first();

    if (!target) return errorResponse(request, env, 'User not found', 404);
    if (target.id === actor.id) {
      return errorResponse(request, env, 'You cannot delete your own account from admin', 400);
    }
    if (target.role === ROLES.SUPER_ADMIN && actor.role !== ROLES.SUPER_ADMIN) {
      return errorResponse(request, env, 'Only a super admin can delete a super admin', 403);
    }
    if (target.role === ROLES.ADMIN && actor.role !== ROLES.SUPER_ADMIN) {
      return errorResponse(request, env, 'Only a super admin can delete an admin', 403);
    }

    // Pending uploads (not attached to a spot)
    const { results: pending } = await env.DB.prepare(
      `SELECT id, r2_key, byte_size FROM photos WHERE created_by = ? AND spot_id IS NULL`
    )
      .bind(target.id)
      .all();
    for (const photo of pending || []) {
      await deletePhotoRecord(env, photo);
    }

    if (target.avatar_key) {
      await clearUserAvatar(env, target);
    }

    // Keep spots; orphan authorship
    await env.DB.batch([
      env.DB.prepare(`UPDATE spots SET created_by = NULL WHERE created_by = ?`).bind(target.id),
      env.DB.prepare(`UPDATE spots SET trimmed_by = NULL WHERE trimmed_by = ?`).bind(target.id),
      env.DB.prepare(`UPDATE photos SET created_by = NULL WHERE created_by = ?`).bind(target.id),
      env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(target.id),
      env.DB.prepare(`DELETE FROM login_tokens WHERE user_id = ?`).bind(target.id),
      env.DB.prepare(`DELETE FROM app_users WHERE id = ?`).bind(target.id),
    ]);

    await writeAudit(env, {
      actorId: actor.id,
      action: 'user.delete',
      targetType: 'user',
      targetId: target.id,
      detail: { email: target.email, role: target.role },
    });

    return jsonWithCors(request, env, { success: true });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin user delete', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  try {
    const actor = await requireAdmin(env, request);
    const body = await request.json();
    const target = await env.DB.prepare(`SELECT * FROM app_users WHERE id = ?`)
      .bind(params.id)
      .first();

    if (!target) return errorResponse(request, env, 'User not found', 404);
    if (target.id === actor.id && (body.role || body.status)) {
      // Allow self name edits only; block self role/status changes here
      if (body.role || body.status) {
        return errorResponse(request, env, 'You cannot change your own role or status here', 400);
      }
    }

    const updates = [];
    const binds = [];
    const detail = {};

    if (body.role != null) {
      const role = String(body.role);
      if (![ROLES.USER, ROLES.ADMIN, ROLES.SUPER_ADMIN].includes(role)) {
        return errorResponse(request, env, 'Invalid role', 400);
      }
      // Only super admin can grant/revoke admin or super_admin
      if (actor.role !== ROLES.SUPER_ADMIN) {
        return errorResponse(request, env, 'Only a super admin can change roles', 403);
      }
      if (role === ROLES.SUPER_ADMIN) {
        return errorResponse(
          request,
          env,
          'Super admin is granted via SUPER_ADMIN_EMAILS, not by promotion',
          400
        );
      }
      if (target.role === ROLES.SUPER_ADMIN) {
        return errorResponse(
          request,
          env,
          'Cannot demote a SUPER_ADMIN_EMAILS account here; remove them from the env var instead',
          400
        );
      }
      updates.push('role = ?');
      binds.push(role);
      detail.role = role;
    }

    if (body.status != null) {
      let status = String(body.status);
      if (status === STATUSES.BANNED) status = STATUSES.SUSPENDED;
      if (![STATUSES.ACTIVE, STATUSES.SUSPENDED].includes(status)) {
        return errorResponse(request, env, 'Invalid status', 400);
      }
      if (target.role === ROLES.SUPER_ADMIN && actor.role !== ROLES.SUPER_ADMIN) {
        return errorResponse(request, env, 'Cannot suspend/ban a super admin', 403);
      }
      if (
        (target.role === ROLES.ADMIN || target.role === ROLES.SUPER_ADMIN) &&
        actor.role !== ROLES.SUPER_ADMIN &&
        status !== STATUSES.ACTIVE
      ) {
        return errorResponse(request, env, 'Only a super admin can suspend/ban admins', 403);
      }
      updates.push('status = ?');
      binds.push(status);
      detail.status = status;

      if (status === STATUSES.SUSPENDED || status === STATUSES.BANNED) {
        await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(target.id).run();
        await env.DB.prepare(`DELETE FROM login_tokens WHERE user_id = ?`).bind(target.id).run();
      }
    }

    if (body.name != null) {
      updates.push('name = ?');
      binds.push(String(body.name).trim().slice(0, 80) || null);
      detail.name = body.name;
    }

    if (body.removeAvatar === true) {
      if (actor.role !== ROLES.SUPER_ADMIN) {
        return errorResponse(request, env, 'Only a super admin can remove avatars', 403);
      }
      if (target.avatar_key) {
        await clearUserAvatar(env, target);
        detail.removeAvatar = true;
      }
    }

    if (!updates.length && !detail.removeAvatar) {
      return errorResponse(request, env, 'No changes', 400);
    }

    if (updates.length) {
      binds.push(target.id);
      await env.DB.prepare(`UPDATE app_users SET ${updates.join(', ')} WHERE id = ?`)
        .bind(...binds)
        .run();
    }

    await writeAudit(env, {
      actorId: actor.id,
      action: 'user.update',
      targetType: 'user',
      targetId: target.id,
      detail,
    });

    const row = await env.DB.prepare(`SELECT * FROM app_users WHERE id = ?`)
      .bind(target.id)
      .first();

    return jsonWithCors(request, env, { user: serializeUser(row) });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('admin user patch', error);
    return errorResponse(request, env, error.message || 'Failed', status);
  }
}
