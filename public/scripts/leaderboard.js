import { initialsFromUser } from './avatar.js';
import { badgeHtmlForUser, reporterBadgeSvg, trimmerBadgeSvg } from './badges.js';

const PERIODS = ['all', 'year', 'month', 'week'];
const PERIOD_LABELS = {
  all: 'All time',
  year: 'Year',
  month: 'Month',
  week: 'Week',
};

export function normalizePeriod(raw) {
  const p = String(raw || 'all').toLowerCase();
  return PERIODS.includes(p) ? p : 'all';
}

export function parseLeaderboardLocation() {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/leaderboard') {
    const period = normalizePeriod(new URLSearchParams(location.search).get('period'));
    return { active: true, period };
  }
  const hash = (location.hash || '').replace(/^#/, '');
  if (hash === 'leaderboard' || hash.startsWith('leaderboard?') || hash.startsWith('leaderboard&')) {
    const q = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
    const period = normalizePeriod(new URLSearchParams(q).get('period'));
    return { active: true, period };
  }
  return { active: false, period: null };
}

export function leaderboardPath(period = 'all') {
  const p = normalizePeriod(period);
  return p === 'all' ? '/leaderboard' : `/leaderboard?period=${encodeURIComponent(p)}`;
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function rowHtml(entry, kind, periodChampions) {
  const name = escapeHtml(entry.displayName || entry.name || 'A TreeOneOne neighbor');
  const countLabel =
    kind === 'trimmers'
      ? `${entry.count} trimmed`
      : `${entry.count} reported`;
  const isChamp = entry.rank === 1;
  const badge =
    isChamp
      ? kind === 'trimmers'
        ? trimmerBadgeSvg({ size: 26 })
        : reporterBadgeSvg({ size: 26 })
      : '';
  // Also show all-time badge if this user is all-time champ but not #1 this period
  const allTimeExtra =
    !isChamp && periodChampions
      ? badgeHtmlForUser(entry.id, periodChampions, { size: 18 })
      : '';

  const avatar = entry.avatarUrl
    ? `<img class="too-leaderboard__avatar" src="${escapeHtml(entry.avatarUrl)}" alt="">`
    : `<span class="too-leaderboard__initials" aria-hidden="true">${escapeHtml(
        initialsFromUser({ name: entry.name || entry.displayName })
      )}</span>`;

  return `<li class="too-leaderboard__row${isChamp ? ' is-champ' : ''}">
    <span class="too-leaderboard__rank" aria-label="Rank ${entry.rank}">${entry.rank}</span>
    <span class="too-leaderboard__who">
      ${avatar}
      <span class="too-leaderboard__name">${name}${badge}${allTimeExtra}</span>
    </span>
    <span class="too-leaderboard__count">${escapeHtml(countLabel)}</span>
  </li>`;
}

function listHtml(entries, kind, emptyCopy, champions) {
  if (!entries?.length) {
    return `<p class="too-empty too-leaderboard__empty">${escapeHtml(emptyCopy)}</p>`;
  }
  return `<ol class="too-leaderboard__list">${entries
    .map((e) => rowHtml(e, kind, champions))
    .join('')}</ol>`;
}

export function createLeaderboardController({
  api,
  toast,
  state,
  $,
  $$,
}) {
  let loading = false;

  function syncPeriodChips() {
    $$('[data-leaderboard-period]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.leaderboardPeriod === state.leaderboardPeriod);
    });
  }

  function render(data) {
    const trimmersEl = $('#leaderboardTrimmers');
    const reportersEl = $('#leaderboardReporters');
    if (!trimmersEl || !reportersEl) return;

    const period = data?.period || state.leaderboardPeriod || 'all';
    const emptyTrim =
      period === 'all'
        ? 'No trims yet — grab a lopper and claim the golden badge.'
        : `No trims in this ${PERIOD_LABELS[period]?.toLowerCase() || 'period'} yet.`;
    const emptyRep =
      period === 'all'
        ? 'No reports yet — flag a face-whacker and climb the board.'
        : `No reports in this ${PERIOD_LABELS[period]?.toLowerCase() || 'period'} yet.`;

    // Period list #1 gets the fancy badge; all-time champs also tagged via state.champions
    trimmersEl.innerHTML = listHtml(data?.trimmers, 'trimmers', emptyTrim, state.champions);
    reportersEl.innerHTML = listHtml(data?.reporters, 'reporters', emptyRep, state.champions);

    const status = $('#leaderboardStatus');
    if (status) {
      status.textContent = data
        ? `Top 10 · ${PERIOD_LABELS[period] || period} (Central Time)`
        : '';
    }
  }

  async function refresh({ period } = {}) {
    if (period) state.leaderboardPeriod = normalizePeriod(period);
    const p = normalizePeriod(state.leaderboardPeriod || 'all');
    state.leaderboardPeriod = p;
    syncPeriodChips();

    if (loading) return;
    loading = true;
    const status = $('#leaderboardStatus');
    if (status && !state.leaderboard) status.textContent = 'Loading leaderboard…';

    try {
      const data = await api(`/api/leaderboard?period=${encodeURIComponent(p)}`);
      state.leaderboard = data;
      if (data?.champions) state.champions = data.champions;
      render(data);
      return data;
    } catch (err) {
      console.error(err);
      toast?.(err.message || 'Could not load leaderboard');
      if ($('#leaderboardTrimmers')) {
        $('#leaderboardTrimmers').innerHTML =
          '<p class="too-empty">Could not load trimmers.</p>';
      }
      if ($('#leaderboardReporters')) {
        $('#leaderboardReporters').innerHTML =
          '<p class="too-empty">Could not load reporters.</p>';
      }
      return null;
    } finally {
      loading = false;
    }
  }

  /** Cheap all-time champions for badges elsewhere. */
  async function refreshChampions() {
    try {
      const data = await api('/api/leaderboard?period=all');
      if (data?.champions) state.champions = data.champions;
      return data?.champions || null;
    } catch {
      return null;
    }
  }

  function wire() {
    $$('[data-leaderboard-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = normalizePeriod(btn.dataset.leaderboardPeriod);
        state.leaderboardPeriod = next;
        syncPeriodChips();
        history.replaceState({ view: 'leaderboard', period: next }, '', leaderboardPath(next));
        refresh({ period: next });
      });
    });
  }

  return {
    refresh,
    refreshChampions,
    render,
    wire,
    syncPeriodChips,
  };
}
