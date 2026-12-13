/**
 * Leaderboard champion badges + lifetime achievement badges (inline SVG).
 */

import { badgeTitleForId } from './ranks.js';

export function trimmerBadgeSvg({ size = 28, title = 'Top trimmer' } = {}) {
  const s = Number(size) || 28;
  return `<svg class="too-badge too-badge--trimmer" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <!-- golden loppers -->
    <circle cx="32" cy="32" r="30" fill="#f7e521" opacity="0.35"/>
    <path d="M18 44c6-10 10-18 12-28 1 8 4 18 12 28" fill="none" stroke="#83c30c" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="32" cy="16" r="5" fill="#1ea962" stroke="#0c1b2e" stroke-width="1.5"/>
    <path d="M22 40 L14 52 M42 40 L50 52" stroke="#f7c121" stroke-width="4" stroke-linecap="round"/>
    <path d="M22 40 L14 52 M42 40 L50 52" stroke="#0c1b2e" stroke-width="1.6" stroke-linecap="round" fill="none"/>
    <circle cx="22" cy="40" r="3.2" fill="#f7c121" stroke="#0c1b2e" stroke-width="1.4"/>
    <circle cx="42" cy="40" r="3.2" fill="#f7c121" stroke="#0c1b2e" stroke-width="1.4"/>
    <path d="M24 12h16" stroke="#f7c121" stroke-width="2.4" stroke-linecap="round"/>
  </svg>`;
}

export function reporterBadgeSvg({ size = 28, title = 'Top reporter' } = {}) {
  const s = Number(size) || 28;
  return `<svg class="too-badge too-badge--reporter" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <!-- megaphone + map pin tree -->
    <circle cx="32" cy="32" r="30" fill="#c6eb83" opacity="0.55"/>
    <path d="M36 18c-4 0-8 3.2-8 7.5 0 5.8 8 14.5 8 14.5s8-8.7 8-14.5C44 21.2 40 18 36 18z" fill="#b24d81" stroke="#0c1b2e" stroke-width="1.6"/>
    <circle cx="36" cy="25" r="2.6" fill="#fff"/>
    <path d="M12 28 L28 24 L28 40 L12 36 Z" fill="#f7e521" stroke="#0c1b2e" stroke-width="1.6"/>
    <path d="M28 26 L46 18 L46 46 L28 38 Z" fill="#83c30c" stroke="#0c1b2e" stroke-width="1.6"/>
    <path d="M10 32 H14" stroke="#0c1b2e" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
}

const ACHIEVEMENT_RENDERERS = {
  first_report({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--first-report" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#c6eb83" opacity="0.45"/>
    <path d="M20 44 V22 L32 16 L44 22 V44 Z" fill="#fff" stroke="#0c1b2e" stroke-width="1.8" stroke-linejoin="round"/>
    <path d="M26 28 H38 M26 34 H38 M26 40 H34" stroke="#83c30c" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="46" cy="18" r="8" fill="#f7e521" stroke="#0c1b2e" stroke-width="1.6"/>
    <path d="M43 18 L45.5 20.5 L50 15" fill="none" stroke="#0c1b2e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  },
  first_trim({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--first-trim" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#f7e521" opacity="0.35"/>
    <path d="M32 14 v24" stroke="#1ea962" stroke-width="3" stroke-linecap="round"/>
    <circle cx="32" cy="12" r="6" fill="#83c30c" stroke="#0c1b2e" stroke-width="1.6"/>
    <path d="M22 42 L14 52 M42 42 L50 52" stroke="#f7c121" stroke-width="3.6" stroke-linecap="round"/>
    <path d="M22 42 L14 52 M42 42 L50 52" stroke="#0c1b2e" stroke-width="1.4" stroke-linecap="round" fill="none"/>
  </svg>`;
  },
  trims_10({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--trims-10" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#83c30c" opacity="0.25"/>
    <text x="32" y="38" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" font-weight="700" fill="#0c1b2e">10</text>
    <path d="M18 48c4-6 8-10 14-10s10 4 14 10" fill="none" stroke="#1ea962" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="32" cy="20" r="5" fill="#f7c121" stroke="#0c1b2e" stroke-width="1.4"/>
  </svg>`;
  },
  trims_50({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--trims-50" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#f7c121" opacity="0.35"/>
    <text x="32" y="38" text-anchor="middle" font-family="system-ui,sans-serif" font-size="20" font-weight="800" fill="#0c1b2e">50</text>
    <path d="M16 46 L32 28 L48 46" fill="none" stroke="#1ea962" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="22" r="6" fill="#83c30c" stroke="#0c1b2e" stroke-width="1.5"/>
  </svg>`;
  },
  neighborhood_watch({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--neighborhood-watch" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#b24d81" opacity="0.2"/>
    <circle cx="22" cy="28" r="7" fill="#c6eb83" stroke="#0c1b2e" stroke-width="1.5"/>
    <circle cx="42" cy="28" r="7" fill="#c6eb83" stroke="#0c1b2e" stroke-width="1.5"/>
    <path d="M16 44c6-4 12-6 16-6s10 2 16 6" fill="none" stroke="#0c1b2e" stroke-width="2" stroke-linecap="round"/>
    <path d="M32 36c-6 0-10 3-12 8" fill="none" stroke="#83c30c" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="38" cy="40" r="10" fill="#f7e521" stroke="#0c1b2e" stroke-width="1.6"/>
    <path d="M35 40h6 M38 37v6" stroke="#0c1b2e" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
  },
  streak({ size, title }) {
    const s = size;
    return `<svg class="too-badge too-badge--streak" viewBox="0 0 64 64" width="${s}" height="${s}" role="img" aria-label="${escapeAttr(title)}">
    <title>${escapeAttr(title)}</title>
    <circle cx="32" cy="32" r="30" fill="#f7e521" opacity="0.3"/>
    <path d="M36 14c-8 6-12 12-12 20a12 12 0 1 0 24 0c0-4-2-8-6-12" fill="#f7c121" stroke="#0c1b2e" stroke-width="1.6"/>
    <text x="32" y="52" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" font-weight="700" fill="#0c1b2e">4 wk</text>
  </svg>`;
  },
};

/**
 * Lifetime achievement badge (earned milestones from /api/account/stats).
 * @param {string} id
 */
export function achievementBadgeSvg(id, { size = 24, title } = {}) {
  const label = title || badgeTitleForId(id) || 'Achievement';
  const s = Number(size) || 24;
  const render = ACHIEVEMENT_RENDERERS[id];
  if (!render) return '';
  return render({ size: s, title: label });
}

/** @param {{ id: string, title?: string, earnedAt?: string }[]} badges */
export function earnedAchievementBadgesHtml(badges, { size = 22 } = {}) {
  if (!Array.isArray(badges) || !badges.length) return '';
  const bits = badges
    .filter((b) => b?.id && b.earnedAt)
    .map((b) => achievementBadgeSvg(b.id, { size, title: b.title }));
  if (!bits.length) return '';
  return `<span class="too-badge-row too-badge-row--achievements">${bits.join('')}</span>`;
}

function escapeAttr(s) {
  return String(s || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function badgeHtmlForUser(userId, champions, { size = 22, achievements = null } = {}) {
  if (!userId) return '';
  const bits = [];
  if (champions?.trimmer?.id === userId) {
    bits.push(trimmerBadgeSvg({ size, title: 'Top trimmer' }));
  }
  if (champions?.reporter?.id === userId) {
    bits.push(reporterBadgeSvg({ size, title: 'Top reporter' }));
  }
  if (achievements?.badges?.length) {
    const earned = achievements.badges
      .filter((b) => b?.id && b.earnedAt)
      .map((b) => achievementBadgeSvg(b.id, { size, title: b.title }));
    bits.push(...earned);
  }
  if (!bits.length) return '';
  return `<span class="too-badge-row">${bits.join('')}</span>`;
}