import { avatarPublicUrl } from './avatar.js';
import { batchUserAchievementSummaries } from './ranks.js';
import { periodUtcBounds, toUtcIso } from './time.js';

export const LEADERBOARD_PERIODS = new Set(['all', 'year', 'month', 'week']);
export const LEADERBOARD_LIMIT = 10;

const TS_NORM = `datetime(REPLACE(REPLACE(%COL%, 'T', ' '), 'Z', ''))`;

function normalizePeriod(raw) {
  const p = String(raw || 'all').toLowerCase();
  return LEADERBOARD_PERIODS.has(p) ? p : null;
}

function serializeRow(row, rank, achievementSummary = null) {
  const name = row.name?.trim() || 'A TreeOneOne neighbor';
  const entry = {
    rank,
    id: row.id,
    name,
    displayName: name,
    count: Number(row.count) || 0,
    avatarUrl: row.avatar_key
      ? avatarPublicUrl(row.id, row.avatar_updated_at || row.avatar_key)
      : null,
    reachedAt: toUtcIso(row.reached_at),
  };
  if (achievementSummary) {
    entry.lifetimeTrims = achievementSummary.lifetimeTrims;
    entry.rankTitle = achievementSummary.rankTitle;
    entry.badgeCount = achievementSummary.badgeCount;
  }
  return entry;
}

/**
 * @param {'reporters'|'trimmers'} kind
 */
async function topList(env, kind, bounds) {
  const userCol = kind === 'trimmers' ? 'trimmed_by' : 'created_by';
  const timeCol = kind === 'trimmers' ? 'trimmed_at' : 'created_at';
  const timeExpr = TS_NORM.replace('%COL%', `s.${timeCol}`);

  const where = [
    `s.${userCol} IS NOT NULL`,
    `u.status = 'active'`,
  ];
  const binds = [];

  if (kind === 'trimmers') {
    where.push(`s.status = 'trimmed'`);
    where.push(`s.trimmed_at IS NOT NULL`);
  }

  if (bounds?.startD1) {
    where.push(`${timeExpr} >= datetime(?)`);
    where.push(`${timeExpr} < datetime(?)`);
    binds.push(bounds.startD1, bounds.endD1);
  }

  const sql = `
    SELECT
      u.id AS id,
      u.name AS name,
      u.avatar_key AS avatar_key,
      u.avatar_updated_at AS avatar_updated_at,
      COUNT(*) AS count,
      MAX(s.${timeCol}) AS reached_at
    FROM spots s
    INNER JOIN app_users u ON u.id = s.${userCol}
    WHERE ${where.join(' AND ')}
    GROUP BY u.id
    HAVING COUNT(*) > 0
    ORDER BY count DESC, reached_at ASC
    LIMIT ?
  `;

  const { results } = await env.DB.prepare(sql)
    .bind(...binds, LEADERBOARD_LIMIT)
    .all();

  const rows = results || [];
  const summaries = await batchUserAchievementSummaries(
    env,
    rows.map((r) => r.id)
  );

  return rows.map((row, i) =>
    serializeRow(row, i + 1, summaries.get(row.id) || null)
  );
}

export async function getLeaderboard(env, periodRaw = 'all') {
  const period = normalizePeriod(periodRaw);
  if (!period) {
    const err = new Error('period must be all, year, month, or week');
    err.status = 400;
    throw err;
  }

  const bounds = periodUtcBounds(period);
  if (!bounds) {
    const err = new Error('Could not resolve period bounds');
    err.status = 400;
    throw err;
  }

  const [trimmers, reporters, allTimeTrimmers, allTimeReporters] = await Promise.all([
    topList(env, 'trimmers', bounds),
    topList(env, 'reporters', bounds),
    period === 'all' ? null : topList(env, 'trimmers', periodUtcBounds('all')),
    period === 'all' ? null : topList(env, 'reporters', periodUtcBounds('all')),
  ]);

  const champTrimmers = period === 'all' ? trimmers : allTimeTrimmers;
  const champReporters = period === 'all' ? reporters : allTimeReporters;

  return {
    period,
    timezone: 'America/Chicago',
    generatedAt: new Date().toISOString(),
    trimmers,
    reporters,
    champions: {
      trimmer: champTrimmers?.[0] || null,
      reporter: champReporters?.[0] || null,
    },
  };
}
