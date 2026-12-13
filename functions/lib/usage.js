/**
 * R2 free-tier guards.
 * Docs: https://developers.cloudflare.com/r2/pricing/ (Free tier — Standard storage)
 *   Storage: 10 GB-month / month
 *   Class A: 1,000,000 requests / month  (writes, lists, …)
 *   Class B: 10,000,000 requests / month (reads / GetObject, …)
 *
 * Defaults sit under those ceilings so a bug or traffic spike does not
 * automatically start paid usage.
 */

import { centralDayUtcBounds } from './time.js';

export const R2_FREE = {
  storageBytes: 10 * 1024 * 1024 * 1024, // 10 GiB
  classA: 1_000_000,
  classB: 10_000_000,
};

const GiB = 1024 * 1024 * 1024;

export function envInt(env, key, fallback) {
  const raw = env[key];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function getCaps(env) {
  return {
    // Default 8 GiB — under the 10 GB-month free storage allowance
    storageBytes: envInt(env, 'R2_STORAGE_CAP_BYTES', 8 * GiB),
    // Default 80% of free Class A / B
    classA: envInt(env, 'R2_CLASS_A_MONTHLY_CAP', Math.floor(R2_FREE.classA * 0.8)),
    classB: envInt(env, 'R2_CLASS_B_MONTHLY_CAP', Math.floor(R2_FREE.classB * 0.8)),
    maxUploadBytes: envInt(env, 'MAX_UPLOAD_BYTES', 600 * 1024), // ~600 KB
    maxPhotosPerSpot: envInt(env, 'MAX_PHOTOS_PER_SPOT', 4),
    maxUploadsPerUserPerDay: envInt(env, 'MAX_UPLOADS_PER_USER_PER_DAY', 20),
    globalPhotoDailyCap: envInt(env, 'GLOBAL_PHOTO_DAILY_CAP', 300),
    listPageSize: envInt(env, 'SPOTS_PAGE_SIZE', 50),
  };
}

export function currentYearMonth(date = new Date()) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

async function ensureMonthlyRow(env, yearMonth) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO usage_monthly (year_month, class_a, class_b) VALUES (?, 0, 0)`
  )
    .bind(yearMonth)
    .run();
}

export async function getUsageSnapshot(env) {
  const caps = getCaps(env);
  const yearMonth = currentYearMonth();
  await ensureMonthlyRow(env, yearMonth);

  const totals = await env.DB.prepare(
    `SELECT storage_bytes FROM usage_totals WHERE id = 1`
  ).first();
  const monthly = await env.DB.prepare(
    `SELECT class_a, class_b FROM usage_monthly WHERE year_month = ?`
  )
    .bind(yearMonth)
    .first();

  const storageBytes = totals?.storage_bytes || 0;
  const classA = monthly?.class_a || 0;
  const classB = monthly?.class_b || 0;

  return {
    yearMonth,
    storageBytes,
    storageCapBytes: caps.storageBytes,
    storageUsedRatio: caps.storageBytes ? storageBytes / caps.storageBytes : 0,
    classA,
    classACap: caps.classA,
    classB,
    classBCap: caps.classB,
    freeTier: R2_FREE,
    caps: {
      maxUploadBytes: caps.maxUploadBytes,
      maxPhotosPerSpot: caps.maxPhotosPerSpot,
      maxUploadsPerUserPerDay: caps.maxUploadsPerUserPerDay,
      listPageSize: caps.listPageSize,
    },
    uploadsBlocked: storageBytes >= caps.storageBytes || classA >= caps.classA,
    readsDegraded: classB >= caps.classB,
  };
}

export async function assertCanUpload(env, userId, byteSize) {
  const caps = getCaps(env);
  const usage = await getUsageSnapshot(env);

  if (byteSize > caps.maxUploadBytes) {
    const err = new Error(
      `Photo is too large (max ${Math.round(caps.maxUploadBytes / 1024)} KB after compression).`
    );
    err.status = 413;
    err.code = 'file_too_large';
    throw err;
  }

  if (usage.storageBytes + byteSize > usage.storageCapBytes) {
    const err = new Error(
      'Photo storage is full for now — we’re staying on Cloudflare’s free plan. Try again after space frees up, or ask an admin to raise the cap carefully.'
    );
    err.status = 503;
    err.code = 'storage_cap';
    throw err;
  }

  if (usage.classA >= usage.classACap) {
    const err = new Error(
      'Uploads are paused this month to stay under Cloudflare’s free R2 write limit. Please try again next month.'
    );
    err.status = 503;
    err.code = 'class_a_cap';
    throw err;
  }

  const dayBounds = centralDayUtcBounds();
  const dayCount = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM photos
     WHERE created_by = ?
       AND datetime(REPLACE(REPLACE(created_at, 'T', ' '), 'Z', '')) >= datetime(?)
       AND datetime(REPLACE(REPLACE(created_at, 'T', ' '), 'Z', '')) < datetime(?)`
  )
    .bind(userId, dayBounds.startD1, dayBounds.endD1)
    .first();

  if ((dayCount?.c || 0) >= caps.maxUploadsPerUserPerDay) {
    const err = new Error(
      `Daily upload limit reached (${caps.maxUploadsPerUserPerDay} photos/day). Thanks for not melting the free tier.`
    );
    err.status = 429;
    err.code = 'daily_upload_cap';
    throw err;
  }

  const globalDay = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM photos
     WHERE datetime(REPLACE(REPLACE(created_at, 'T', ' '), 'Z', '')) >= datetime(?)
       AND datetime(REPLACE(REPLACE(created_at, 'T', ' '), 'Z', '')) < datetime(?)`
  )
    .bind(dayBounds.startD1, dayBounds.endD1)
    .first();

  if ((globalDay?.c || 0) >= caps.globalPhotoDailyCap) {
    const err = new Error(
      'Global daily photo cap reached — protecting free-tier storage. Try again tomorrow.'
    );
    err.status = 429;
    err.code = 'global_upload_cap';
    throw err;
  }

  return { caps, usage };
}

export async function recordUpload(env, byteSize) {
  const yearMonth = currentYearMonth();
  await ensureMonthlyRow(env, yearMonth);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE usage_totals
       SET storage_bytes = storage_bytes + ?, updated_at = datetime('now')
       WHERE id = 1`
    ).bind(byteSize),
    env.DB.prepare(
      `UPDATE usage_monthly
       SET class_a = class_a + 1, updated_at = datetime('now')
       WHERE year_month = ?`
    ).bind(yearMonth),
  ]);
}

export async function recordClassA(env, count = 1) {
  const yearMonth = currentYearMonth();
  await ensureMonthlyRow(env, yearMonth);
  await env.DB.prepare(
    `UPDATE usage_monthly
     SET class_a = class_a + ?, updated_at = datetime('now')
     WHERE year_month = ?`
  )
    .bind(count, yearMonth)
    .run();
}

export async function recordClassB(env, count = 1) {
  const yearMonth = currentYearMonth();
  await ensureMonthlyRow(env, yearMonth);
  await env.DB.prepare(
    `UPDATE usage_monthly
     SET class_b = class_b + ?, updated_at = datetime('now')
     WHERE year_month = ?`
  )
    .bind(count, yearMonth)
    .run();
}

export async function recordStorageDelta(env, deltaBytes) {
  await env.DB.prepare(
    `UPDATE usage_totals
     SET storage_bytes = MAX(0, storage_bytes + ?), updated_at = datetime('now')
     WHERE id = 1`
  )
    .bind(deltaBytes)
    .run();
}

export async function canServeFromR2(env) {
  const usage = await getUsageSnapshot(env);
  return !usage.readsDegraded;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < GiB) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / GiB).toFixed(2)} GB`;
}

/** Storage cap label (binary GiB, matches R2_STORAGE_CAP_BYTES default). */
export function formatStorageCapGiB(bytes) {
  return `${(bytes / GiB).toFixed(2)} GiB`;
}
