/**
 * Appearance preference: Light (default) | Dark | Match system.
 * Stored in localStorage; signed-in users also sync to D1.
 * Effective paint uses data-theme=light|dark (never follows OS unless "system").
 */

export const THEME_KEY = 'too:theme';
export const THEME_COLOR_LIGHT = '#f7f9fc';
export const THEME_COLOR_DARK = '#0b1420';

/** @typedef {'light'|'dark'|'system'} ThemePreference */

/** @returns {ThemePreference|null} */
export function getStoredPreference() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
    return null;
  } catch {
    return null;
  }
}

/** Preference used for UI; missing storage → Light. */
export function getPreference() {
  return getStoredPreference() || 'light';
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

/** Resolve preference → effective light|dark. Default preference is light. */
export function resolveTheme(pref = getPreference()) {
  if (pref === 'dark') return 'dark';
  if (pref === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return 'light';
}

export function isDarkTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr === 'dark';
  return resolveTheme() === 'dark';
}

function setThemeColorMeta(theme) {
  const color = theme === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
  let meta = document.getElementById('metaThemeColor');
  if (!meta) meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color);
  document
    .querySelectorAll('meta[name="theme-color"][media]')
    .forEach((el) => el.remove());
}

function paintTheme(effective) {
  const t = effective === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.style.colorScheme = t;
  setThemeColorMeta(t);
  window.dispatchEvent(
    new CustomEvent('too:themechange', { detail: { theme: t, preference: getPreference() } })
  );
  return t;
}

/**
 * Apply a preference (light|dark|system).
 * @param {ThemePreference} preference
 */
export function setPreference(preference, { persist = true } = {}) {
  const pref =
    preference === 'dark' || preference === 'system' || preference === 'light'
      ? preference
      : 'light';
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, pref);
    } catch {
      /* ignore */
    }
  }
  const effective = resolveTheme(pref);
  paintTheme(effective);
  syncAppearanceUi(pref);
  return { preference: pref, theme: effective };
}

/** Re-paint from current preference (e.g. after system scheme change). */
export function applyResolvedTheme() {
  return paintTheme(resolveTheme());
}

export function preferenceLabel(pref = getPreference()) {
  if (pref === 'dark') return 'Dark';
  if (pref === 'system') return 'Match system';
  return 'Light';
}

export function syncAppearanceUi(pref = getPreference()) {
  document.querySelectorAll('[data-theme-meta]').forEach((el) => {
    el.textContent = preferenceLabel(pref);
  });
  document.querySelectorAll('input[name="themePref"]').forEach((input) => {
    input.checked = input.value === pref;
  });
}

/**
 * Wire Appearance radios + system listener.
 * @param {{ onPersist?: (pref: ThemePreference) => void|Promise<void> }} [opts]
 */
export function initAppearanceSettings({ onPersist } = {}) {
  document.querySelectorAll('input[name="themePref"]').forEach((input) => {
    if (input.dataset.wired === '1') return;
    input.dataset.wired = '1';
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const pref = input.value;
      if (pref !== 'light' && pref !== 'dark' && pref !== 'system') return;
      setPreference(pref, { persist: true });
      if (typeof onPersist === 'function') {
        Promise.resolve(onPersist(pref)).catch(() => {});
      }
    });
  });

  syncAppearanceUi();

  try {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onSystem = () => {
      if (getPreference() !== 'system') return;
      applyResolvedTheme();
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
 * @param {(pref: ThemePreference) => Promise<unknown>} [saveRemote]
 */
export async function syncThemeWithUser(user, saveRemote) {
  if (!user) return;
  const remote = user.themePreference;
  const local = getStoredPreference();
  if (remote === 'light' || remote === 'dark' || remote === 'system') {
    if (getPreference() !== remote || local !== remote) {
      setPreference(remote, { persist: true });
    }
    return;
  }
  if (local && typeof saveRemote === 'function') {
    try {
      await saveRemote(local);
    } catch {
      /* ignore */
    }
  }
}

/** @deprecated use setPreference / getPreference */
export function getStoredTheme() {
  const p = getStoredPreference();
  if (p === 'system') return null;
  return p;
}

/** @deprecated */
export function applyTheme(theme, { persist = false } = {}) {
  return setPreference(theme === 'dark' ? 'dark' : 'light', { persist }).theme;
}
