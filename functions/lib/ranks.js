import {
  APP_TZ,
  centralDayKey,
  centralWeekStart,
  parseUtc,
  toUtcIso,
} from './time.js';

/** @typedef {{ id: string, title: string, minTrims: number, maxTrims: number|null }} RankRule */
/** @typedef {{ id: string, title: string }} BadgeRule */

/** Lifetime trim tiers (shared with client). */
export const RANK_RULES = [
  { id: 'sapling', title: 'Sapling', minTrims: 0, maxTrims: 4 },
  { id: 'pruner', title: 'Pruner', minTrims: 5, maxTrims: 19 },
  { id: 'lopper_legend', title: 'Lopper legend', minTrims: 20, maxTrims: 49 },
  { id: 'canopy_keeper', title: 'Canopy keeper', minTrims: 50, maxTrims: null },
];

/** Achievement badges (champion badges stay in leaderboard champions). */
export const BADGE_RULES = [
  { id: 'first_report', title: 'First report' },
  { id: 'first_trim', title: 'First trim' },
  { id: 'trims_10', title: '10 trims' },
  { id: 'trims_50', title: '50 trims' },
  { id: 'neighborhood_watch', title: 'Neighborhood watch' },
  { id: 'streak', title: 'Streak' },
];

const TS_ORD = `datetime(REPLACE(REPLACE(%COL%, 'T', ' '), 'Z', ''))`;

/**
 * @param {number} n
 * @returns {{ id: string, title: string }}
 */
export function rankForTrimCount(n) {
  const count = Math.max(0, Number(n) || 0);
  for (const rule of RANK_RULES) {
    if (count >= rule.minTrims && (rule.maxTrims == null || count <= rule.maxTrims)) {
      return { id: rule.id, title: rule.title };
    }
  }
  return { id: RANK_RULES[0].id, title: RANK_RULES[0].title };
}

function addDaysToDayKey(dayKey, days) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  const yy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(next.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** America/Chicago Monday calendar week key for a trim timestamp. */
function mondayKeyForTimestamp(value) {
  const start = centralWeekStart(parseUtc(value));
  if (!start) return null;
  return centralDayKey(start);
}

/**
 * Four consecutive Monday-based calendar weeks with at least one trim each.
 * @param {string[]} trimTimestamps
 * @returns {{ earned: boolean, earnedAt: string|null }}
 */
export function computeStreakFromTrimTimestamps(trimTimestamps) {
  if (!trimTimestamps?.length) return { earned: false, earnedAt: null };

  /** @type {Map<string, string>} */
  const latestByWeek = new Map();
  for (const ts of trimTimestamps) {
    const wk = mondayKeyForTimestamp(ts);
    if (!wk) continue;
    const cur = parseUtc(ts);
    const prev = latestByWeek.has(wk) ? parseUtc(latestByWeek.get(wk)) : null;
    if (!prev || (cur && cur > prev)) latestByWeek.set(wk, ts);
  }

  const weeks = [...latestByWeek.keys()].sort();
  if (weeks.length < 4) return { earned: false, earnedAt: null };

  for (let i = 0; i <= weeks.length - 4; i++) {
    const w0 = weeks[i];
    if (
      weeks[i + 1] === addDaysToDayKey(w0, 7) &&
      weeks[i + 2] === addDaysToDayKey(w0, 14) &&
      weeks[i + 3] === addDaysToDayKey(w0, 21)
    ) {
      return { earned: true, earnedAt: latestByWeek.get(weeks[i + 3]) };
    }
  }
  return { earned: false, earnedAt: null };
}

/**
 * @param {object} input
 * @param {number} input.trimCount
 * @param {number} input.reportCount
 * @param {string|null} [input.firstTrimAt]
 * @param {string|null} [input.firstReportAt]
 * @param {string|null} [input.tenthTrimAt]
 * @param {string|null} [input.fiftiethTrimAt]
 * @param {string|null} [input.tenthReportAt]
 * @param {{ earned: boolean, earnedAt: string|null }} [input.streak]
 */
export function buildBadgeList(input) {
  const trimCount = Number(input.trimCount) || 0;
  const reportCount = Number(input.reportCount) || 0;
  const streak = input.streak || { earned: false, earnedAt: null };

  return BADGE_RULES.map((rule) => {
    const badge = { id: rule.id, title: rule.title };
    let rawAt = null;
    switch (rule.id) {
      case 'first_report':
        if (reportCount >= 1) rawAt = input.firstReportAt;
        break;
      case 'first_trim':
        if (trimCount >= 1) rawAt = input.firstTrimAt;
        break;
      case 'trims_10':
        if (trimCount >= 10) rawAt = input.tenthTrimAt;
        break;
      case 'trims_50':
        if (trimCount >= 50) rawAt = input.fiftiethTrimAt;
        break;
      case 'neighborhood_watch':
        if (reportCount >= 10) rawAt = input.tenthReportAt;
        break;
      case 'streak':
        if (streak.earned) rawAt = streak.earnedAt;
        break;
      default:
        break;
    }
    const earnedAt = toUtcIso(rawAt);
    if (earnedAt) badge.earnedAt = earnedAt;
    return badge;
  });
}

/** @param {{ id: string, title: string, earnedAt?: string }[]} badges */
export function countEarnedBadges(badges) {
  if (!Array.isArray(badges)) return 0;
  return badges.filter((b) => b.earnedAt).length;
}

/** Milestone badges derivable from counts + streak (no nth-timestamp queries). */
export function badgeCountFromCounts(trimCount, reportCount, streakEarned = false) {
  let n = 0;
  const trims = Number(trimCount) || 0;
  const reports = Number(reportCount) || 0;
  if (reports >= 1) n += 1;
  if (trims >= 1) n += 1;
  if (trims >= 10) n += 1;
  if (trims >= 50) n += 1;
  if (reports >= 10) n += 1;
  if (streakEarned) n += 1;
  return n;
}

async function fetchUserCountsAndFirsts(env, userId) {
  return env.DB.prepare(
    `
    SELECT
      (SELECT COUNT(*)
       FROM spots
       WHERE trimmed_by = ?
         AND status = 'trimmed'
         AND trimmed_at IS NOT NULL) AS trim_count,
      (SELECT COUNT(*)
       FROM spots
       WHERE created_by = ?) AS report_count,
      (SELECT MIN(trimmed_at)
       FROM spots
       WHERE trimmed_by = ?
         AND status = 'trimmed'
         AND trimmed_at IS NOT NULL) AS first_trim_at,
      (SELECT MIN(created_at)
       FROM spots
       WHERE created_by = ?) AS first_report_at
  `
  )
    .bind(userId, userId, userId, userId)
    .first();
}

async function fetchNthTrimAt(env, userId, n) {
  const col = 'trimmed_at';
  const row = await env.DB.prepare(
    `
    SELECT ${col} AS at
    FROM spots
    WHERE trimmed_by = ?
      AND status = 'trimmed'
      AND trimmed_at IS NOT NULL
    ORDER BY ${TS_ORD.replace('%COL%', col)} ASC
    LIMIT 1 OFFSET ?
  `
  )
    .bind(userId, n - 1)
    .first();
  return row?.at || null;
}

async function fetchNthReportAt(env, userId, n) {
  const row = await env.DB.prepare(
    `
    SELECT created_at AS at
    FROM spots
    WHERE created_by = ?
    ORDER BY ${TS_ORD.replace('%COL%', 'created_at')} ASC
    LIMIT 1 OFFSET ?
  `
  )
    .bind(userId, n - 1)
    .first();
  return row?.at || null;
}

async function fetchTrimTimestamps(env, userId) {
  const { results } = await env.DB.prepare(
    `
    SELECT trimmed_at AS at
    FROM spots
    WHERE trimmed_by = ?
      AND status = 'trimmed'
      AND trimmed_at IS NOT NULL
    ORDER BY ${TS_ORD.replace('%COL%', 'trimmed_at')} ASC
  `
  )
    .bind(userId)
    .all();
  return (results || []).map((r) => r.at).filter(Boolean);
}

/**
 * @param {import('@cloudflare/workers-types').D1Database} env.DB
 * @param {string} userId
 */
export async function computeUserAchievements(env, userId) {
  const row = await fetchUserCountsAndFirsts(env, userId);
  const trimCount = Number(row?.trim_count) || 0;
  const reportCount = Number(row?.report_count) || 0;
  const rank = rankForTrimCount(trimCount);

  const milestonePromises = [];
  if (trimCount >= 10) milestonePromises.push(fetchNthTrimAt(env, userId, 10));
  else milestonePromises.push(Promise.resolve(null));
  if (trimCount >= 50) milestonePromises.push(fetchNthTrimAt(env, userId, 50));
  else milestonePromises.push(Promise.resolve(null));
  if (reportCount >= 10) milestonePromises.push(fetchNthReportAt(env, userId, 10));
  else milestonePromises.push(Promise.resolve(null));

  const trimTsPromise = trimCount > 0 ? fetchTrimTimestamps(env, userId) : Promise.resolve([]);

  const [tenthTrimAt, fiftiethTrimAt, tenthReportAt, trimTimestamps] = await Promise.all([
    ...milestonePromises,
    trimTsPromise,
  ]);

  const streak = computeStreakFromTrimTimestamps(trimTimestamps);
  const badges = buildBadgeList({
    trimCount,
    reportCount,
    firstTrimAt: row?.first_trim_at,
    firstReportAt: row?.first_report_at,
    tenthTrimAt,
    fiftiethTrimAt,
    tenthReportAt,
    streak,
  });

  return {
    rank,
    trimCount,
    reportCount,
    badges,
    timezone: APP_TZ,
  };
}

/**
 * Batch stats for leaderboard rows (top-N only — cheap grouped counts + one trim scan).
 * @param {import('@cloudflare/workers-types').D1Database} env.DB
 * @param {string[]} userIds
 */
export async function batchUserAchievementSummaries(env, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();

  const placeholders = ids.map(() => '?').join(',');
  const [trimRows, reportRows, trimAtRows] = await Promise.all([
    env.DB.prepare(
      `
      SELECT trimmed_by AS id, COUNT(*) AS c
      FROM spots
      WHERE trimmed_by IN (${placeholders})
        AND status = 'trimmed'
        AND trimmed_at IS NOT NULL
      GROUP BY trimmed_by
    `
    )
      .bind(...ids)
      .all(),
    env.DB.prepare(
      `
      SELECT created_by AS id, COUNT(*) AS c
      FROM spots
      WHERE created_by IN (${placeholders})
      GROUP BY created_by
    `
    )
      .bind(...ids)
      .all(),
    env.DB.prepare(
      `
      SELECT trimmed_by AS id, trimmed_at AS at
      FROM spots
      WHERE trimmed_by IN (${placeholders})
        AND status = 'trimmed'
        AND trimmed_at IS NOT NULL
    `
    )
      .bind(...ids)
      .all(),
  ]);

  const trimCounts = new Map();
  for (const r of trimRows?.results || []) trimCounts.set(r.id, Number(r.c) || 0);

  const reportCounts = new Map();
  for (const r of reportRows?.results || []) reportCounts.set(r.id, Number(r.c) || 0);

  /** @type {Map<string, string[]>} */
  const trimsByUser = new Map();
  for (const r of trimAtRows?.results || []) {
    if (!r.id || !r.at) continue;
    if (!trimsByUser.has(r.id)) trimsByUser.set(r.id, []);
    trimsByUser.get(r.id).push(r.at);
  }

  /** @type {Map<string, { lifetimeTrims: number, reportCount: number, rankTitle: string, badgeCount: number }>} */
  const out = new Map();
  for (const id of ids) {
    const lifetimeTrims = trimCounts.get(id) || 0;
    const reportCount = reportCounts.get(id) || 0;
    const streak = computeStreakFromTrimTimestamps(trimsByUser.get(id) || []);
    out.set(id, {
      lifetimeTrims,
      reportCount,
      rankTitle: rankForTrimCount(lifetimeTrims).title,
      badgeCount: badgeCountFromCounts(lifetimeTrims, reportCount, streak.earned),
    });
  }
  return out;
}