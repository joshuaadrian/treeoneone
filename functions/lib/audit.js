import { randomId } from './crypto.js';

export async function writeAudit(env, { actorId, action, targetType = null, targetId = null, detail = null }) {
  const id = randomId();
  const detailJson = detail == null ? null : JSON.stringify(detail);
  await env.DB.prepare(
    `INSERT INTO audit_log (id, actor_id, action, target_type, target_id, detail)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, actorId || null, action, targetType, targetId, detailJson)
    .run();
  return id;
}
