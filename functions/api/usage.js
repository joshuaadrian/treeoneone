import { getSessionUser } from '../lib/auth.js';
import { formatBytes, getUsageSnapshot } from '../lib/usage.js';
import { errorResponse, jsonWithCors, optionsResponse } from '../lib/response.js';

export async function onRequestOptions(context) {
  return optionsResponse(context.request, context.env);
}

/**
 * Public-ish usage summary (storage vs cap). Authenticated users see op counters too.
 * Helps Joshua see we're under free-tier ceilings without opening the CF dashboard.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    const user = await getSessionUser(env, request);
    const snap = await getUsageSnapshot(env);

    const payload = {
      storage: {
        usedBytes: snap.storageBytes,
        capBytes: snap.storageCapBytes,
        usedLabel: formatBytes(snap.storageBytes),
        capLabel: formatBytes(snap.storageCapBytes),
        percent: Math.min(100, Math.round(snap.storageUsedRatio * 1000) / 10),
      },
      uploadsOpen: !snap.uploadsBlocked,
      freeTier: {
        storageBytes: snap.freeTier.storageBytes,
        classA: snap.freeTier.classA,
        classB: snap.freeTier.classB,
        source: 'https://developers.cloudflare.com/r2/pricing/',
      },
      limits: snap.caps,
    };

    if (user) {
      payload.ops = {
        yearMonth: snap.yearMonth,
        classA: { used: snap.classA, cap: snap.classACap },
        classB: { used: snap.classB, cap: snap.classBCap },
      };
      payload.readsOpen = !snap.readsDegraded;
    }

    return jsonWithCors(request, env, payload);
  } catch (error) {
    console.error('usage error', error);
    return errorResponse(request, env, error.message || 'Failed to load usage', 500);
  }
}
