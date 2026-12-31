/** Light / dark theme: localStorage + optional account sync. */

export const THEME_KEY = 'too:theme';
export const THEME_COLOR_LIGHT = '#f7f9fc';
export const THEME_COLOR_DARK = '#0b1420';

/** @returns {'light'|'dark'|null} */
export function getStoredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function systemPrefersDark() {
  try {
    return Boolean(
      typeof matchMedia !== 'undefined' &&
        matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

/** Effective theme for paint / basemap. */
export function resolveTheme(stored = getStoredTheme()) {
  if (stored === 'light' || stored === 'dark') return stored;
  return systemPrefersDark() ? 'dark' : 'light';
}

export function isDarkTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr === 'dark';
  return resolveTheme() === 'dark';
}

function setThemeColorMeta(theme) {
  const color = theme === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
  let meta = document.getElementById('metaThemeColor');
  if (!meta) {
    meta = document.querySelector('meta[name="theme-color"]');
  }
  if (meta) meta.setAttribute('content', color);
  document
    .querySelectorAll('meta[name="theme-color"][media]')
    .forEach((el) => el.remove());
}

/**
 * Apply theme to <html>. When persist is true, write localStorage.
 * @param {'light'|'dark'} theme
 */
export function applyTheme(theme, { persist = false } = {}) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.style.colorScheme = t;
  setThemeColorMeta(t);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      /* ignore */
    }
  }
  syncThemeToggleUi(t);
  window.dispatchEvent(new CustomEvent('too:themechange', { detail: { theme: t } }));
  return t;
}

export function toggleTheme() {
  const next = resolveTheme() === 'dark' ? 'light' : 'dark';
  return applyTheme(next, { persist: true });
}

export function syncThemeToggleUi(theme = resolveTheme()) {
  const btn = document.getElementById('themeToggle');
  if (!btn) return;
  const dark = theme === 'dark';
  btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  btn.dataset.theme = theme;
  btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
}

/**
 * Wire the header toggle. onPersist(theme) called after user picks (for D1 sync).
 * @param {{ onPersist?: (theme: 'light'|'dark') => void|Promise<void> }} [opts]
 */
export function initThemeToggle({ onPersist } = {}) {
  const btn = document.getElementById('themeToggle');
  if (!btn || btn.dataset.wired === '1') return;
  btn.dataset.wired = '1';
  syncThemeToggleUi();

  btn.addEventListener('click', () => {
    const next = toggleTheme();
    if (typeof onPersist === 'function') {
      Promise.resolve(onPersist(next)).catch(() => {});
    }
  });

  try {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onSystem = () => {
      if (getStoredTheme()) return;
      applyTheme(resolveTheme(), { persist: false });
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onSystem);
    else if (typeof mq.addListener === 'function') mq.addListener(onSystem);
  } catch {
    /* ignore */
  }
}

/**
 * After auth/me: prefer account preference; else push local choice up.
 * @param {{ themePreference?: string|null }|null} user
 * @param {(theme: 'light'|'dark') => Promise<unknown>} [saveRemote]
 */
export async function syncThemeWithUser(user, saveRemote) {
  if (!user) return;
  const remote = user.themePreference;
  const local = getStoredTheme();
  if (remote === 'light' || remote === 'dark') {
    if (resolveTheme() !== remote || local !== remote) {
      applyTheme(remote, { persist: true });
    }
    return;
  }
  if ((local === 'light' || local === 'dark') && typeof saveRemote === 'function') {
    try {
      await saveRemote(local);
    } catch {
      /* ignore */
    }
  }
}
