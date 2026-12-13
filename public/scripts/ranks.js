/**
 * Rank / badge titles mirrored from functions/lib/ranks.js (display only).
 * Earn logic stays on the server.
 */

export const RANK_RULES = [
  { id: 'sapling', title: 'Sapling', minTrims: 0, maxTrims: 4 },
  { id: 'pruner', title: 'Pruner', minTrims: 5, maxTrims: 19 },
  { id: 'lopper_legend', title: 'Lopper legend', minTrims: 20, maxTrims: 49 },
  { id: 'canopy_keeper', title: 'Canopy keeper', minTrims: 50, maxTrims: null },
];

export const BADGE_RULES = [
  { id: 'first_report', title: 'First report' },
  { id: 'first_trim', title: 'First trim' },
  { id: 'trims_10', title: '10 trims' },
  { id: 'trims_50', title: '50 trims' },
  { id: 'neighborhood_watch', title: 'Neighborhood watch' },
  { id: 'streak', title: 'Streak' },
];

/** @param {number} n @returns {string} */
export function rankTitleForTrimCount(n) {
  const count = Math.max(0, Number(n) || 0);
  for (const rule of RANK_RULES) {
    if (count >= rule.minTrims && (rule.maxTrims == null || count <= rule.maxTrims)) {
      return rule.title;
    }
  }
  return RANK_RULES[0].title;
}

/** @param {string} id @returns {string|undefined} */
export function badgeTitleForId(id) {
  return BADGE_RULES.find((b) => b.id === id)?.title;
}