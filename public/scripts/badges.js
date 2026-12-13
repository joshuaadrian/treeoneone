/**
 * Leaderboard champion badges — inline SVG in TreeOneOne palette / line style.
 */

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

function escapeAttr(s) {
  return String(s || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function badgeHtmlForUser(userId, champions, { size = 22 } = {}) {
  if (!userId || !champions) return '';
  const bits = [];
  if (champions.trimmer?.id === userId) {
    bits.push(trimmerBadgeSvg({ size, title: 'Top trimmer' }));
  }
  if (champions.reporter?.id === userId) {
    bits.push(reporterBadgeSvg({ size, title: 'Top reporter' }));
  }
  if (!bits.length) return '';
  return `<span class="too-badge-row">${bits.join('')}</span>`;
}
