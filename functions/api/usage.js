import { listAuthAbuse } from '../lib/auth-abuse.js';
import { requireAdmin } from '../lib/auth.js';
import { getEmailUsage } from '../lib/email-budget.js';
import { getPushUsage } from '../lib/push.js';
import { formatBytes, formatStorageCapGiB, getUsageSnapshot } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Admin-only usage summary (R2 storage/ops + email budget + recent auth abuse).
 * Cap enforcement still runs server-side for everyone.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAdmin(env, request);
    const snap = await getUsageSnapshot(env);
    const email = await getEmailUsage(env);
    const push = await getPushUsage(env);
    const authAbuse = await listAuthAbuse(env, { limit: 25 });

    return jsonWithCors(request, env, {
      storage: {
        usedBytes: snap.storageBytes,
        capBytes: snap.storageCapBytes,
        usedLabel: formatBytes(snap.storageBytes),
        capLabel: formatStorageCapGiB(snap.storageCapBytes),
        percent: Math.min(100, Math.round(snap.storageUsedRatio * 1000) / 10),
      },
      uploadsOpen: !snap.uploadsBlocked,
      readsOpen: !snap.readsDegraded,
      freeTier: {
        storageBytes: snap.freeTier.storageBytes,
        classA: snap.freeTier.classA,
        classB: snap.freeTier.classB,
        source: 'https://developers.cloudflare.com/r2/pricing/',
      },
      limits: snap.caps,
      ops: {
        yearMonth: snap.yearMonth,
        classA: { used: snap.classA, cap: snap.classACap },
        classB: { used: snap.classB, cap: snap.classBCap },
      },
      email: {
        day: email.day,
        used: email.used,
        cap: email.cap,
        authReserve: email.authReserve,
        notifyRemaining: email.notifyRemaining,
        authRemaining: email.authRemaining,
      },
      push,
      authAbuse,
    });
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error('usage error', error);
    return errorResponse(request, env, error.message || 'Failed to load usage', status);
  }
}
