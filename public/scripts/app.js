import {
  AUSTIN,
  HOME_ZOOM,
  PRIORITY_RADIUS_CHOICES_M,
  addBasemapLayer,
  defaultMapConfig,
  distanceKm,
  isFarFromAustin,
  isWithinHomeBounds,
  normalizePriorityRadiusM,
  syncBasemapToColorScheme,
  userHomePoint,
  userPriorityRadiusM,
  withAustinDefault,
} from './austin.js';
import { initialsFromUser, openAvatarCropper, shrinkAvatarFile } from './avatar.js';
import { compressPhoto } from './image.js';
import {
  GEO_DENIED_HINT,
  GEO_UNAVAILABLE_HINT,
  accuracyLabel,
  ensureLocationConsent,
  getCurrentPositionWithRetry,
  queryGeolocationPermission,
} from './geolocation.js';
import { initInstallCta } from './install.js';
import { handleNotificationDeepLink, initNotifications } from './notifications.js';
import { formatCentral, formatRelativeCentral, parseUtc } from './time.js';
import {
  createLeaderboardController,
  leaderboardPath,
  normalizePeriod,
  parseLeaderboardLocation,
} from './leaderboard.js';
import { badgeHtmlForUser } from './badges.js';
import { clearAppUnreadBadge, syncBadgeFromSpots } from './app-badge.js';
import {
  applyResolvedTheme,
  getPreference,
  initAppearanceSettings,
  resolveTheme,
  setPreference,
  syncAppearanceUi,
  syncThemeWithUser,
} from './theme.js';

const formatDate = formatCentral;

async function saveThemePreference(theme) {
  if (!state.user) return null;
  try {
    const data = await api('/api/account/theme', {
      method: 'PUT',
      body: { theme },
    });
    if (data?.user) {
      state.user = { ...state.user, ...data.user };
      window.dispatchEvent(new CustomEvent('too:user-patch', { detail: { user: data.user } }));
    }
    return data?.user || null;
  } catch {
    return null;
  }
}

const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Stamped at build time (scripts/build.mjs) — must match /version.json. */
const APP_BUILD = '__ASSET_V__';
const UPDATE_DISMISS_KEY = 'too-update-dismissed-version';
const UPDATE_RELOAD_GUARD = 'too-update-reloading';
const UPDATE_POLL_MS = 5 * 60 * 1000;

/** Start map payload fetch ASAP (parallel with module graph). */
const earlyMapSpotsPromise = fetch('/api/spots?fields=map&status=needs_trimming', {
  credentials: 'same-origin',
})
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

/** Basemap config (CARTO key via Pages Function — never baked into static JS). */
const earlyMapConfigPromise = fetch('/api/map-config', { credentials: 'same-origin' })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

let cachedMapConfig = null;

async function ensureMapConfig() {
  if (cachedMapConfig) return cachedMapConfig;
  const remote = await earlyMapConfigPromise;
  cachedMapConfig =
    remote && typeof remote.url === 'string' && remote.url
      ? remote
      : defaultMapConfig();
  return cachedMapConfig;
}

let basemapLayer = null;

function addConfiguredBasemap(map) {
  basemapLayer = addBasemapLayer(map, cachedMapConfig || defaultMapConfig());
  return basemapLayer;
}

function syncBasemapToTheme() {
  if (!state.map || !basemapLayer) return;
  basemapLayer = syncBasemapToColorScheme(
    state.map,
    basemapLayer,
    cachedMapConfig || defaultMapConfig()
  );
}

function wireBasemapColorScheme() {
  try {
    window.addEventListener('too:themechange', syncBasemapToTheme);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      // Basemap follows OS only when Appearance is "Match system".
      if (getPreference() !== 'system') return;
      applyResolvedTheme();
      syncBasemapToTheme();
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', sync);
    else if (typeof mq.addListener === 'function') mq.addListener(sync);
  } catch {
    /* ignore */
  }
}

let earlyMapSpotsConsumed = false;

function haversineMeters(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function readSavedMapView() {
  try {
    const raw = localStorage.getItem('too:mapView');
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (Number.isFinite(v?.lat) && Number.isFinite(v?.lng) && Number.isFinite(v?.zoom)) return v;
  } catch {
    /* ignore */
  }
  return null;
}

function saveMapView(map) {
  try {
    const c = map.getCenter();
    localStorage.setItem(
      'too:mapView',
      JSON.stringify({ lat: c.lat, lng: c.lng, zoom: map.getZoom() })
    );
  } catch {
    /* ignore */
  }
}

function reportClientError(err, extra = {}) {
  try {
    const payload = {
      message: String(err?.message || err || 'error').slice(0, 500),
      stack: err?.stack ? String(err.stack).slice(0, 2000) : null,
      url: location.href,
      ...extra,
    };
    const body = JSON.stringify(payload);
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/api/log', new Blob([body], { type: 'application/json' }));
    } else {
      fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

function isTurnstileNoise(err) {
  const name = err?.name || '';
  const msg = String(err?.message || err || '');
  return (
    name === 'TurnstileError' ||
    msg.includes('TurnstileError') ||
    msg.includes('[Cloudflare Turnstile]')
  );
}

window.addEventListener('error', (e) => {
  if (isTurnstileNoise(e.error) || isTurnstileNoise(e.message)) {
    e.preventDefault?.();
    handleTurnstileClientError();
    return;
  }
  reportClientError(e.error || e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  if (isTurnstileNoise(e.reason)) {
    e.preventDefault?.();
    handleTurnstileClientError();
    return;
  }
  reportClientError(e.reason);
});


const state = {
  user: null,
  spots: [],
  mapSpots: [],
  filter: 'needs_trimming',
  search: '',
  map: null,
  markers: null,
  markerById: new Map(),
  draftMarker: null,
  submitMap: null,
  submitMarker: null,
  detailMap: null,
  detailMarker: null,
  homeMap: null,
  homeMarker: null,
  /** Owner-only priority-radius circle on the main map (not a pin). */
  ownerHomeCircle: null,
  mapFilter: 'needs_trimming',
  mapSpotCityCounts: { needs_trimming: 0, trimmed: 0 },
  mapPreviewSpotId: null,
  listSort: 'newest',
  leaderboardBoard: 'trimmers',
  mapLegendControl: null,
  pendingPhotos: [],
  trimPhoto: null,
  activeSpotId: null,
  /** True once we've applied home (or decided not to) for this page load. */
  homeViewApplied: false,
  /** Last known GPS from this session (never prompts). */
  userCoords: null,
  closingSpotFromUi: false,
  addressGeocodeSeq: 0,
  page: { limit: 50, offset: 0, total: 0, hasMore: false },
  limits: { maxPhotosPerSpot: 4, maxUploadBytes: 600 * 1024 },
  usage: null,
  leaderboard: null,
  leaderboardPeriod: 'all',
  champions: null,
  /** After sign-in, navigate here (e.g. 'submit' from Report gate). */
  pendingAuthReturn: null,
  /** Report opens as an overlay sheet — not a routed tab page. */
  reportSheetOpen: false,
  reportSheetClosing: false,
  reportFocusEl: null,
  reportDragY: 0,
};

let admin;
let leaderboard;
let notificationsCtl;

async function ensureAdmin() {
  if (admin) return admin;
  const { createAdminController } = await import('./admin.js');
  admin = createAdminController({
    api,
    toast,
    formatDate,
    formatRelative: formatRelativeCentral,
    escapeHtml,
    state,
    refreshUsage,
    $,
  });
  admin.wireAdmin();
  return admin;
}


const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

async function api(path, options = {}) {
  const opts = {
    credentials: 'same-origin',
    ...options,
    headers: { ...(options.headers || {}) },
  };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function toast(message, ms = 2800) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

function setView(name, { updateUrl = true } = {}) {
  if (name === 'admin') {
    const isAdmin =
      state.user?.role === 'admin' || state.user?.role === 'super_admin';
    if (!isAdmin) {
      name = 'account';
    } else if (!admin) {
      // Module loads async; show admin view shell and wire when ready
      ensureAdmin()
        .then((ctl) => ctl?.onEnterAdmin?.())
        .catch(() => {});
    }
  }
  $$('.too-view').forEach((view) => {
    const active = view.dataset.view === name;
    view.classList.toggle('is-active', active);
    view.hidden = !active;
  });
  $$('.too-tab').forEach((tab) => {
    const active = tab.dataset.nav === name;
    tab.classList.toggle('is-active', active);
    const glyph = tab.querySelector('.too-tab__glyph');
    if (!glyph?.dataset?.icon) return;
    const key = glyph.dataset.icon;
    if (key === 'report') {
      glyph.src = '/images/icons/m3/report-plus.svg';
      return;
    }
    glyph.src = active
      ? `/images/icons/m3/${key}-active.svg`
      : `/images/icons/m3/${key}.svg`;
  });
  $$('.too-desk-nav__link').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.nav === name);
  });
  if (name === 'account') {
    if (state.user) ensureHomeMap();
    // Mount only after the view is visible — rendering into [hidden] breaks Turnstile.
    requestAnimationFrame(() => {
      syncTurnstileMount();
    });
  } else {
    destroyTurnstile();
  }
  if (name === 'map' && state.map) {
    setTimeout(() => state.map.invalidateSize(), 80);
  }
  if (name === 'admin') admin?.onEnterAdmin();
  if (name === 'leaderboard') {
    leaderboard?.refresh({ period: state.leaderboardPeriod || 'all' });
  }
  // Viewing Map or List clears the home-screen unread badge.
  if (name === 'map' || name === 'list') {
    clearAppUnreadBadge().catch(() => {});
  }
  if (updateUrl) {
    if (location.pathname.startsWith('/spot/') && state.activeSpotId) {
      destroyDetailMap();
      closeLightbox();
      const sheet = $('#spotSheet');
      if (sheet) sheet.hidden = true;
      state.activeSpotId = null;
      state.trimPhoto = null;
    }
    if (name === 'leaderboard') {
      history.replaceState(
        { view: 'leaderboard', period: state.leaderboardPeriod || 'all' },
        '',
        leaderboardPath(state.leaderboardPeriod || 'all')
      );
    } else {
      history.replaceState(null, '', `/#${name}`);
    }
  }
  // Keep A2HS banner in sync with the active view (map/list only)
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/** @type {'login' | 'signup'} */
let authMode = 'login';
/** @type {'email' | 'pin'} */
let authStep = 'email';
/** Email waiting for PIN verification (survives syncAuthUi re-renders). */
let authPinEmail = '';

function maskEmail(email) {
  const raw = String(email || '').trim();
  const at = raw.indexOf('@');
  if (at <= 0) return raw || 'your email';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const head = local.slice(0, 1) || '•';
  return `${head}•••@${domain}`;
}

function applyAuthMode(mode = authMode) {
  authMode = mode === 'signup' ? 'signup' : 'login';
  const isSignup = authMode === 'signup';
  const nameField = $('#loginNameField');
  if (nameField) nameField.hidden = !isSignup;
  if (!isSignup) {
    const nameInput = $('#loginName');
    if (nameInput) nameInput.value = '';
  }
  document.querySelectorAll('[data-auth-mode]').forEach((btn) => {
    const active = btn.getAttribute('data-auth-mode') === authMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  const pinSubmit = $('#loginPinSubmit');
  if (pinSubmit) pinSubmit.textContent = isSignup ? 'Verify' : 'Log in';
  // Brand wordmark stays; only the lede flips with mode (Figma M7a/M7b).
  if (!state.user && authStep === 'email') {
    const title = $('#accountTitle');
    const lede = $('#accountLede');
    if (title) title.textContent = 'Tree One One';
    if (lede) {
      lede.textContent = isSignup
        ? 'Create an account to flag low branches and track trims.'
        : 'Welcome back. Sign in to report spots and log trims.';
    }
  }
}

function syncAuthStepUi() {
  const emailStep = $('#authStepEmail');
  const pinStep = $('#authStepPin');
  const guest = $('#youSettingsGuest');
  const onPin = !state.user && authStep === 'pin' && Boolean(authPinEmail);

  if (emailStep) emailStep.hidden = onPin;
  if (pinStep) pinStep.hidden = !onPin;

  if (onPin) {
    const sent = $('#loginPinSent');
    if (sent) sent.textContent = `We sent a PIN to ${maskEmail(authPinEmail)}`;
    const title = $('#accountTitle');
    const lede = $('#accountLede');
    if (title) title.textContent = authMode === 'signup' ? 'Check your email' : 'Enter your PIN';
    if (lede) {
      lede.textContent =
        'Enter the 4-digit PIN we emailed — no links to tap.';
    }
    if (guest) guest.hidden = true;
    // Turnstile lives in step 1; leave it mounted until we return or leave Account.
  } else if (!state.user) {
    if (guest) guest.hidden = false;
    applyAuthMode(authMode);
  }
}

function goAuthEmailStep({ keepEmail = true } = {}) {
  const kept = keepEmail ? authPinEmail || $('#loginEmail')?.value || '' : '';
  authStep = 'email';
  if (!keepEmail) authPinEmail = '';
  clearPinValue();
  stopResendCooldown();
  const status = $('#loginCodeStatus');
  if (status) status.textContent = '';
  const loginStatus = $('#loginStatus');
  if (loginStatus) loginStatus.textContent = '';
  if (kept) {
    const emailInput = $('#loginEmail');
    if (emailInput) emailInput.value = kept;
  }
  syncAuthStepUi();
  // Fresh Turnstile when returning from PIN (prior token was consumed on send).
  destroyTurnstile();
  requestAnimationFrame(() => {
    syncTurnstileMount();
    $('#loginEmail')?.focus();
  });
}

function goAuthPinStep(email) {
  authPinEmail = String(email || '').trim();
  authStep = 'pin';
  clearPinValue();
  const status = $('#loginCodeStatus');
  if (status) status.textContent = '';
  const emailStep = $('#authStepEmail');
  if (emailStep) emailStep.classList.remove('too-auth-step--turnstile-only');
  syncAuthStepUi();
  // Token was consumed for the send — remove the widget until email step returns.
  destroyTurnstile();
  requestAnimationFrame(() => focusPinField());
}

function renderAuthChip() {
  const chip = $('#authChip');
  if (!chip) return;
  const user = state.user;
  if (!user) {
    chip.classList.remove('is-signed-in', 'too-chip--avatar');
    chip.textContent = 'Log in / Sign up';
    chip.setAttribute('aria-label', 'Log in or sign up');
    return;
  }
  const label = user.name || user.email.split('@')[0];
  chip.classList.add('is-signed-in');
  chip.setAttribute('aria-label', `Account: ${label}`);
  if (user.avatarUrl) {
    chip.classList.add('too-chip--avatar');
    chip.innerHTML = `<img class="too-chip__avatar" src="${escapeHtml(user.avatarUrl)}" alt="">`;
  } else {
    chip.classList.remove('too-chip--avatar');
    chip.innerHTML = `<span class="too-chip__initials" aria-hidden="true">${escapeHtml(
      initialsFromUser(user)
    )}</span>`;
  }
}

function syncAvatarPanel() {
  const img = $('#avatarPreviewImg');
  const initials = $('#avatarPreviewInitials');
  const removeBtn = $('#avatarRemoveBtn');
  if (!img || !initials) return;
  const user = state.user;
  if (!user) return;
  if (user.avatarUrl) {
    img.src = user.avatarUrl;
    img.hidden = false;
    initials.hidden = true;
    if (removeBtn) removeBtn.hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    initials.hidden = false;
    initials.textContent = initialsFromUser(user);
    if (removeBtn) removeBtn.hidden = true;
  }
}

function syncAccountBadges() {
  const el = $('#accountBadges');
  if (!el) return;
  const html = state.user?.id ? badgeHtmlForUser(state.user.id, state.champions, { size: 28 }) : '';
  if (html) {
    el.innerHTML = html;
    el.hidden = false;
  } else {
    el.innerHTML = '';
    el.hidden = true;
  }
}

async function refreshAccountStats() {
  if (!state.user) return;
  try {
    const stats = await api('/api/account/stats');
    const reported = $('#statReported');
    const trimmed = $('#statTrimmed');
    const badges = $('#statBadges');
    const rankLine = $('#accountRankLine');
    if (reported) reported.textContent = String(stats.reportCount ?? 0);
    if (trimmed) trimmed.textContent = String(stats.trimCount ?? 0);
    if (badges) badges.textContent = String(stats.badges?.length ?? 0);
    if (rankLine) rankLine.textContent = stats.rank?.title ? stats.rank.title : '';
  } catch {
    /* non-fatal */
  }
}

function syncYouSettingsMeta() {
  const homeMeta = $('#youHomeMeta');
  if (homeMeta) {
    const home = userHomePoint(state.user);
    homeMeta.textContent = home
      ? home.label || `${Number(home.lat).toFixed(4)}, ${Number(home.lng).toFixed(4)}`
      : 'Set a private map home';
  }
}

function setGuestAuthChromeHidden(hidden) {
  const guest = $('#youSettingsGuest');
  if (state.user) {
    if (guest) guest.hidden = true;
    return;
  }
  const emailStep = $('#authStepEmail');
  const pinStep = $('#authStepPin');
  if (hidden) {
    if (emailStep) emailStep.hidden = true;
    if (pinStep) pinStep.hidden = true;
    if (guest) guest.hidden = true;
    return;
  }
  if (guest) guest.hidden = authStep === 'pin';
  syncAuthStepUi();
}

function closeYouSubpanels() {
  const home = $('#homePanel');
  const notify = $('#notifyPanel');
  const privacy = $('#privacyPanel');
  const theme = $('#themePanel');
  const settings = $('#youSettings');
  if (home) home.hidden = true;
  if (notify) notify.hidden = true;
  if (privacy) privacy.hidden = true;
  if (theme) theme.hidden = true;
  if (settings) settings.hidden = !state.user;
  setGuestAuthChromeHidden(false);
  if (!state.user) applyAuthMode(authMode);
  syncAppearanceUi(getPreference());
}

function openYouSubpanel(name) {
  if (name !== 'theme' && !state.user) return;

  const settings = $('#youSettings');
  const home = $('#homePanel');
  const notify = $('#notifyPanel');
  const privacy = $('#privacyPanel');
  const theme = $('#themePanel');

  if (settings) settings.hidden = true;
  if (home) home.hidden = name !== 'home';
  if (notify) notify.hidden = name !== 'notify';
  if (privacy) privacy.hidden = name !== 'privacy';
  if (theme) theme.hidden = name !== 'theme';

  if (name === 'theme') {
    setGuestAuthChromeHidden(true);
    syncAppearanceUi(getPreference());
    return;
  }

  setGuestAuthChromeHidden(false);
  if (name === 'home') {
    ensureHomeMap();
    requestAnimationFrame(() => state.homeMap?.invalidateSize());
  }
  if (name === 'notify') notificationsCtl?.refresh?.();
}

function wireYouPanels() {
  $$('[data-you-panel]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const panel = btn.dataset.youPanel;
      if (panel) openYouSubpanel(panel);
    });
  });
  $$('[data-you-panel-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeYouSubpanels());
  });
}

function syncAuthUi() {

  const signedOut = $('#accountSignedOut');
  const signedIn = $('#accountSignedIn');
  const sheetTree = document.querySelector('#view-account > .too-sheet > .too-sheet__tree');
  if (state.user) {
    renderAuthChip();
    signedOut.hidden = true;
    signedIn.hidden = false;
    const guestSettings = $('#youSettingsGuest');
    if (guestSettings) guestSettings.hidden = true;
    if (sheetTree) sheetTree.hidden = true;
    const nameEl = $('#accountName');
    if (nameEl) {
      nameEl.textContent =
        state.user.name || state.user.displayName || state.user.email || 'Neighbor';
    }
    $('#accountEmail').textContent = state.user.email || '';
    $('#accountTitle').textContent = 'You’re in';
    $('#accountLede').textContent =
      'Submit Austin spots, mark them trimmed, keep faces branch-free.';
    authStep = 'email';
    authPinEmail = '';
    clearPinValue();
    stopResendCooldown();
    destroyTurnstile();
    syncAvatarPanel();
    syncAccountBadges();
    syncYouSettingsMeta();
    refreshAccountStats();
  } else {
    renderAuthChip();
    signedOut.hidden = false;
    signedIn.hidden = true;
    if (sheetTree) sheetTree.hidden = false;
    closeYouSubpanels();
    // Preserve PIN step across syncAuthUi so a re-render can't bounce to email.
    syncAuthStepUi();
    const rankLine = $('#accountRankLine');
    if (rankLine) rankLine.textContent = '';
    ['#statReported', '#statTrimmed', '#statBadges'].forEach((sel) => {
      const el = $(sel);
      if (el) el.textContent = '0';
    });
  }
  syncSubmitGate();
  const deletePanel = $('#deleteAccountPanel');
  if (deletePanel) deletePanel.hidden = !state.user;
  const deskAdmin = $('#adminDeskNav');
  if (deskAdmin) {
    deskAdmin.hidden = !(state.user && (state.user.role === 'admin' || state.user.role === 'super_admin'));
  }
  if (state.user?.role === 'admin' || state.user?.role === 'super_admin') {
    ensureAdmin()
      .then((ctl) => ctl.syncAdminVisibility())
      .catch(() => {});
  } else {
    admin?.syncAdminVisibility();
  }
  syncHomeUi();
  syncTurnstileMount();
  // Refresh notification panel when auth changes
  window.dispatchEvent(new CustomEvent('too:auth'));
}

function syncSubmitGate() {
  const loggedIn = Boolean(state.user);
  const gate = $('#submitGate');
  const form = $('#submitForm');
  if (gate) gate.hidden = loggedIn;
  if (form) form.hidden = !loggedIn;
}

function syncReportTabActive(open) {
  $$('.too-tab--report, .too-desk-nav__link--cta').forEach((el) => {
    el.classList.toggle('is-report-open', open);
    /* Report uses tertiary border when the sheet is open; do not steal sage pills. */
    el.classList.toggle('is-active', open);
    el.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
}

function openReportSheet({ pushHistory = true, focusReturn } = {}) {
  const sheet = $('#reportSheet');
  const panel = sheet?.querySelector('.too-report-sheet__panel');
  if (!sheet || !panel || state.reportSheetOpen) {
    if (state.reportSheetOpen) {
      syncSubmitGate();
      return;
    }
    return;
  }

  state.reportFocusEl =
    focusReturn ||
    document.activeElement?.closest?.('[data-nav="submit"]') ||
    $('.too-tab--report') ||
    $('.too-desk-nav__link--cta');
  state.reportSheetOpen = true;
  state.reportSheetClosing = false;
  state.reportDragY = 0;

  sheet.hidden = false;
  sheet.classList.remove('is-closing');
  panel.style.transform = '';
  document.body.classList.add('too-report-open');
  syncReportTabActive(true);
  syncSubmitGate();
  ensureSubmitMap();
  maybeSeedSubmitFromHome();
  refreshGeoPermissionHint();

  requestAnimationFrame(() => {
    sheet.classList.add('is-open');
    panel.focus?.({ preventScroll: true });
  });

  const settleMs = prefersReducedMotion() ? 20 : 420;
  setTimeout(() => {
    state.submitMap?.invalidateSize();
  }, settleMs);

  if (pushHistory) {
    const cur = (location.hash || '#map').replace(/^#/, '').split('?')[0];
    if (cur !== 'report' && cur !== 'submit') {
      history.pushState({ reportSheet: true }, '', '#report');
    } else {
      history.replaceState({ reportSheet: true }, '', '#report');
    }
  }
}

function closeReportSheet({ fromPopstate = false, skipFocus = false } = {}) {
  const sheet = $('#reportSheet');
  const panel = sheet?.querySelector('.too-report-sheet__panel');
  if (!sheet || !state.reportSheetOpen || state.reportSheetClosing) {
    if (!state.reportSheetOpen && history.state?.reportSheet && !fromPopstate) {
      history.back();
    }
    return;
  }

  state.reportSheetClosing = true;
  sheet.classList.add('is-closing');
  sheet.classList.remove('is-open');
  if (panel) panel.style.transform = '';

  const finish = () => {
    sheet.hidden = true;
    sheet.classList.remove('is-closing', 'is-open');
    document.body.classList.remove('too-report-open');
    state.reportSheetOpen = false;
    state.reportSheetClosing = false;
    state.reportDragY = 0;
    syncReportTabActive(false);
    if (!skipFocus) {
      state.reportFocusEl?.focus?.({ preventScroll: true });
    }
    state.reportFocusEl = null;
    if (!fromPopstate && history.state?.reportSheet) {
      history.back();
    } else if (!fromPopstate && (location.hash === '#report' || location.hash === '#submit')) {
      const fallback =
        document.querySelector('.too-view.is-active')?.dataset?.view || 'map';
      history.replaceState(null, '', `/#${fallback}`);
    }
    flushDeferredUpdateSnackbar();
  };

  const outMs = prefersReducedMotion() ? 20 : 260;
  setTimeout(finish, outMs);
}

function wireReportSheet() {
  const sheet = $('#reportSheet');
  const panel = sheet?.querySelector('.too-report-sheet__panel');
  const grab = sheet?.querySelector('[data-report-drag]');
  const body = sheet?.querySelector('.too-report-sheet__body');
  if (!sheet || !panel) return;

  sheet.querySelectorAll('[data-close-report]').forEach((el) => {
    el.addEventListener('click', () => closeReportSheet());
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.reportSheetOpen) {
      e.preventDefault();
      closeReportSheet();
    }
  });

  let dragging = false;
  let startY = 0;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;

  const onPointerDown = (e) => {
    if (!state.reportSheetOpen || state.reportSheetClosing) return;
    if (window.matchMedia('(min-width: 900px)').matches) return;
    const fromGrab = Boolean(e.target.closest('[data-report-drag]'));
    const fromBody = Boolean(e.target.closest('.too-report-sheet__body'));
    if (!fromGrab && !fromBody) return;
    if (fromBody && body && body.scrollTop > 0) return;
    dragging = true;
    startY = e.clientY ?? e.touches?.[0]?.clientY ?? 0;
    lastY = startY;
    lastT = performance.now();
    velocity = 0;
    panel.style.transition = 'none';
    grab?.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    if (!dragging) return;
    const y = e.clientY ?? e.touches?.[0]?.clientY ?? lastY;
    const now = performance.now();
    const dy = Math.max(0, y - startY);
    const dt = Math.max(1, now - lastT);
    velocity = ((y - lastY) / dt) * 1000;
    lastY = y;
    lastT = now;
    state.reportDragY = dy;
    panel.style.transform = `translate3d(0, ${dy}px, 0)`;
  };

  const onPointerUp = () => {
    if (!dragging) return;
    dragging = false;
    panel.style.transition = '';
    const height = panel.getBoundingClientRect().height || window.innerHeight * 0.92;
    const dy = state.reportDragY || 0;
    const shouldDismiss = dy > height * 0.3 || velocity > 900;
    state.reportDragY = 0;
    if (shouldDismiss) {
      closeReportSheet();
      return;
    }
    panel.style.transform = '';
  };

  const pointerOpts = { passive: true };
  grab?.addEventListener('pointerdown', onPointerDown);
  body?.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, pointerOpts);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}

/** Open You/auth in login or signup mode, then return to Report after success. */
function openAuthForReport(mode = 'login') {
  state.pendingAuthReturn = 'submit';
  if (state.reportSheetOpen) {
    closeReportSheet({ skipFocus: true });
  }
  applyAuthMode(mode);
  setView('account');
  requestAnimationFrame(() => {
    $('#loginEmail')?.focus();
  });
}

function consumePendingAuthReturn() {
  const next = state.pendingAuthReturn;
  state.pendingAuthReturn = null;
  if (next === 'submit') {
    openReportSheet();
    return true;
  }
  return false;
}

async function refreshUser() {
  const { user } = await api('/api/auth/me');
  state.user = user;
  await syncThemeWithUser(user, saveThemePreference);
  syncAuthUi();
  window.dispatchEvent(new CustomEvent('too:auth-changed', { detail: { user } }));
}

function canViewUsage() {
  return Boolean(
    state.user && (state.user.role === 'admin' || state.user.role === 'super_admin')
  );
}

async function refreshUsage() {
  if (!canViewUsage()) {
    state.usage = null;
    return;
  }
  try {
    state.usage = await api('/api/usage');
    if (state.usage.limits) {
      state.limits.maxPhotosPerSpot = state.usage.limits.maxPhotosPerSpot;
      state.limits.maxUploadBytes = state.usage.limits.maxUploadBytes;
    }
  } catch {
    /* non-fatal */
  }
}

async function resolveListNearPoint() {
  const gps = await refreshUserCoordsIfGranted();
  if (gps) return gps;
  const home = userHomePoint(state.user);
  if (home) return { lat: home.lat, lng: home.lng };
  return null;
}

function syncListSortUi() {
  const btn = $('#listSortBtn');
  if (!btn) return;
  const nearest = state.listSort === 'nearest';
  btn.setAttribute('aria-pressed', nearest ? 'true' : 'false');
  btn.textContent = nearest ? 'Nearest first' : 'Newest first';
}

function formatListDistanceMi(distanceM) {
  const m = Number(distanceM);
  if (!Number.isFinite(m)) return '';
  return `${(m / 1609.344).toFixed(1)} mi`;
}

function updateSpotCountLabel(total) {
  const label = $('#spotCountLabel');
  if (!label) return;
  const n = Number(total) || 0;
  const word = n === 1 ? 'spot' : 'spots';
  const suffix = state.listSort === 'nearest' ? ' near you' : '';
  label.textContent = `${n} ${word}${suffix}`;
}

async function refreshSpots({ append = false } = {}) {
  if (!append) {
    state.page.offset = 0;
    state.spots = [];
  }

  const params = new URLSearchParams();
  if (state.filter !== 'all') params.set('status', state.filter);
  if (state.search) params.set('q', state.search);
  params.set('limit', String(state.page.limit));
  params.set('offset', String(state.page.offset));

  if (state.listSort === 'nearest') {
    const near = await resolveListNearPoint();
    if (!near) {
      toast('Turn on location or set a starting point to sort by distance.');
      state.listSort = 'newest';
      syncListSortUi();
    } else {
      params.set('sort', 'nearest');
      params.set('nearLat', String(near.lat));
      params.set('nearLng', String(near.lng));
    }
  }

  const data = await api(`/api/spots?${params}`);
  state.page = data.page || state.page;
  state.spots = append ? state.spots.concat(data.spots) : data.spots;
  renderList();
  syncListSortUi();
  // When Map/List is not the active view, keep the icon badge in sync with unseen spots.
  const view = document.querySelector('.too-view.is-active')?.dataset?.view;
  if (view !== 'map' && view !== 'list') {
    syncBadgeFromSpots(state.spots, { userId: state.user?.id }).catch(() => {});
  }
}

async function refreshMapSpotCityCounts() {
  try {
    const data = await api('/api/spots?fields=map');
    const spots = data.spots || [];
    let needs = 0;
    let trimmed = 0;
    for (const s of spots) {
      if (s.status === 'trimmed') trimmed += 1;
      else needs += 1;
    }
    state.mapSpotCityCounts = { needs_trimming: needs, trimmed };
    updateMapLegendCounts();
  } catch {
    /* non-fatal */
  }
}

async function refreshMapLayersAfterMutation() {
  await Promise.all([refreshMapSpots(), refreshMapSpotCityCounts()]);
}

function syncMapFilterChips() {
  const filter = state.mapFilter || 'needs_trimming';
  $$('[data-map-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mapFilter === filter);
  });
  const legend = state.mapLegendEl;
  if (legend) {
    legend.querySelectorAll('[data-map-legend-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mapLegendFilter === filter);
    });
  }
}

function updateMapLegendCounts() {
  const legend = state.mapLegendEl;
  if (!legend) return;
  const { needs_trimming: needs, trimmed } = state.mapSpotCityCounts || {};
  const needsEl = legend.querySelector('[data-legend-count="needs_trimming"]');
  const trimmedEl = legend.querySelector('[data-legend-count="trimmed"]');
  if (needsEl) needsEl.textContent = String(needs ?? 0);
  if (trimmedEl) trimmedEl.textContent = String(trimmed ?? 0);
}

async function refreshMapSpots() {
  const params = new URLSearchParams({ fields: 'map' });
  const filter = state.mapFilter || state.filter;
  if (filter !== 'all') params.set('status', filter);

  let spots;
  if (
    !earlyMapSpotsConsumed &&
    filter === 'needs_trimming' &&
    earlyMapSpotsPromise
  ) {
    earlyMapSpotsConsumed = true;
    const early = await earlyMapSpotsPromise;
    if (early?.spots) {
      spots = early.spots;
    }
  }
  if (!spots) {
    const data = await api(`/api/spots?${params}`);
    spots = data.spots;
  }
  state.mapSpots = spots || [];
  hideMapPreview();
  syncMapFilterChips();
  renderMapMarkers();
  renderMapSidebar();
  const view = document.querySelector('.too-view.is-active')?.dataset?.view;
  if (view !== 'map' && view !== 'list') {
    syncBadgeFromSpots(state.mapSpots, { userId: state.user?.id }).catch(() => {});
  }
}

function filteredSpots() {
  return state.spots;
}

function renderList() {
  const list = $('#spotList');
  const empty = $('#listEmpty');
  const spots = filteredSpots();
  const total = state.page.total ?? spots.length;
  updateSpotCountLabel(total);
  list.innerHTML = '';
  empty.hidden = spots.length > 0;
  if (empty && spots.length === 0) {
    empty.textContent = navigator.onLine === false
      ? 'Offline — no saved spots to show yet.'
      : 'No spots match this filter.';
  }

  for (const spot of spots) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'too-spot';
    const statusTrimmed = spot.status === 'trimmed';
    const dist =
      spot.distanceM != null ? formatListDistanceMi(spot.distanceM) : null;
    const metaParts = [formatDate(spot.createdAt)];
    if (dist) metaParts.push(dist);
    // Figma M2 spot card: status + meta row, Title Medium address, Body Medium desc
    btn.innerHTML = `
      <span class="too-spot__body">
        <span class="too-spot__row">
          <span class="too-spot__status ${statusTrimmed ? 'is-trimmed' : ''}">
            ${statusTrimmed ? 'Trimmed' : 'Needs trim'}
          </span>
          <span class="too-spot__meta">${escapeHtml(metaParts.join(' · '))}</span>
        </span>
        <div class="too-spot__address">${escapeHtml(spot.address)}</div>
        ${spot.description ? `<div class="too-spot__desc">${escapeHtml(spot.description)}</div>` : ''}
      </span>
    `;
    btn.addEventListener('click', () => openSpot(spot.id));
    li.appendChild(btn);
    list.appendChild(li);
  }

  const more = $('#loadMoreBtn');
  if (more) {
    more.hidden = !state.page.hasMore;
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function pinIcon(status, { selected = false } = {}) {
  const size = selected ? 30 : 22;
  const tone = status === 'trimmed' ? 'trimmed' : 'needs';
  const selectedClass = selected ? ' too-pin--selected' : '';
  return L.divIcon({
    className: 'too-pin-wrap',
    html: `<div class="too-pin too-pin--${tone}${selectedClass}"></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -Math.round(size / 2)],
  });
}

function syncSelectedMapPin(spotId) {
  if (!state.markerById) return;
  for (const [id, marker] of state.markerById) {
    const selected = Boolean(spotId) && id === spotId;
    const status = marker.options?.spotStatus === 'trimmed' ? 'trimmed' : 'needs_trimming';
    marker.setIcon(pinIcon(status, { selected }));
    if (selected && marker.setZIndexOffset) marker.setZIndexOffset(600);
    else if (marker.setZIndexOffset) marker.setZIndexOffset(0);
  }
}

/** Cluster bubble: count + magenta / green / split ring by child mix. */
function clusterIcon(cluster) {
  const children = cluster.getAllChildMarkers();
  let needs = 0;
  let trimmed = 0;
  for (const marker of children) {
    if (marker.options?.spotStatus === 'trimmed') trimmed += 1;
    else needs += 1;
  }
  const total = children.length;
  const needsPct = total ? Math.round((needs / total) * 100) : 100;
  let tone = 'mixed';
  if (trimmed === 0) tone = 'needs';
  else if (needs === 0) tone = 'trimmed';
  const size = total < 10 ? 40 : total < 40 ? 48 : 56;
  const label = `${total} spot${total === 1 ? '' : 's'}`;
  return L.divIcon({
    className: 'too-cluster-wrap',
    html: `<div class="too-cluster too-cluster--${tone}" style="--size:${size}px;--needs-pct:${needsPct}" role="img" aria-label="${escapeHtml(label)}"><span class="too-cluster__count">${total}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createSpotClusterGroup() {
  const reduced = prefersReducedMotion();
  return L.markerClusterGroup({
    maxClusterRadius: 50,
    disableClusteringAtZoom: 17,
    spiderfyOnMaxZoom: true,
    showCoverageOnHover: false,
    zoomToBoundsOnClick: true,
    animate: !reduced,
    animateAddingMarkers: false,
    chunkedLoading: true,
    chunkInterval: 200,
    chunkDelay: 50,
    spiderLegPolylineOptions: {
      weight: 1.5,
      color: '#2d3235',
      opacity: 0.45,
    },
    iconCreateFunction: clusterIcon,
  });
}

function homePinIcon() {
  return L.divIcon({
    className: '',
    html: `<div class="too-home-pin" title="Home"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function formatHomeStatus(home) {
  if (!home) return 'No starting point yet.';
  const label = home.label ? home.label : `${home.lat.toFixed(4)}, ${home.lng.toFixed(4)}`;
  return `Starting point: ${label}`;
}

function milesLabel(m) {
  if (m <= 900) return '0.5 mi';
  if (m <= 2000) return '1 mi';
  return '2 mi';
}

function cssToken(name, fallback) {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  } catch {
    return fallback;
  }
}

function priorityCircleStyle() {
  // M3 primary wash — readable on Voyager and Dark Matter.
  const primary = cssToken('--md-sys-color-primary', '#3f6900');
  return {
    color: primary,
    weight: 1.5,
    opacity: 0.45,
    fillColor: primary,
    fillOpacity: 0.12,
    interactive: false,
    className: 'too-home-radius-circle too-priority-circle',
  };
}

function syncOwnerHomeCircle() {
  if (!state.map || typeof L === 'undefined') return;
  const home = userHomePoint(state.user);
  if (!home) {
    if (state.ownerHomeCircle) {
      state.map.removeLayer(state.ownerHomeCircle);
      state.ownerHomeCircle = null;
    }
    return;
  }
  const radiusM = userPriorityRadiusM(state.user);
  if (state.ownerHomeCircle) {
    state.ownerHomeCircle.setLatLng([home.lat, home.lng]);
    state.ownerHomeCircle.setRadius(radiusM);
  } else {
    state.ownerHomeCircle = L.circle(
      [home.lat, home.lng],
      { radius: radiusM, ...priorityCircleStyle() }
    ).addTo(state.map);
  }
}

/** Pixels of air between the priority circle and the usable map edge. */
const PRIORITY_FIT_EDGE = 8;

/**
 * Insets so the circle nearly fills the free map, clearing the legend
 * and any install banner / tab bar that overlaps the map.
 */
function priorityFitPadding() {
  const edge = PRIORITY_FIT_EDGE;
  const fallback = {
    paddingTopLeft: [edge, edge],
    paddingBottomRight: [edge, edge],
  };
  const mapEl = state.map?.getContainer?.();
  if (!mapEl) return fallback;
  const mapRect = mapEl.getBoundingClientRect();
  if (mapRect.width < 40 || mapRect.height < 40) return fallback;

  let top = edge;
  const legend = mapEl.querySelector('.too-map__legend');
  if (legend) {
    const r = legend.getBoundingClientRect();
    top = Math.max(edge, Math.ceil(r.bottom - mapRect.top) + edge);
  }

  let bottom = edge;
  const consider = (el) => {
    if (!el || el.hidden) return;
    const r = el.getBoundingClientRect();
    if (r.height < 1 || r.width < 1) return;
    const overlap = mapRect.bottom - r.top;
    if (overlap > 0) bottom = Math.max(bottom, Math.ceil(overlap) + edge);
  };
  consider(document.getElementById('a2hsBanner'));
  consider(document.querySelector('.too-tabbar'));

  return {
    paddingTopLeft: [edge, top],
    paddingBottomRight: [edge, bottom],
  };
}

function fitMapToPriorityRadius({ animate = false } = {}) {
  if (!state.map || typeof L === 'undefined') return false;
  const home = userHomePoint(state.user);
  if (!home) return false;
  state.map.invalidateSize({ pan: false, animate: false });
  const size = state.map.getSize();
  if (!size || size.x < 40 || size.y < 40) return false;
  syncOwnerHomeCircle();
  const bounds = state.ownerHomeCircle
    ? state.ownerHomeCircle.getBounds()
    : L.latLng(home.lat, home.lng).toBounds(userPriorityRadiusM(state.user) * 2);
  state.map.fitBounds(bounds, {
    ...priorityFitPadding(),
    maxZoom: 17,
    animate,
  });
  return true;
}

function applyHomeMapView({ force = false } = {}) {
  if (!state.map) return;
  if (state.activeSpotId || parseSpotIdFromLocation()) return;
  const home = userHomePoint(state.user);
  if (!home) return;
  if (state.homeViewApplied && !force) return;
  fitMapToPriorityRadius({ animate: false });
  state.homeViewApplied = true;
  // Legend and the install banner finish layout a frame later — remeasure insets.
  requestAnimationFrame(() => {
    if (state.activeSpotId || parseSpotIdFromLocation()) return;
    if (!userHomePoint(state.user)) return;
    fitMapToPriorityRadius({ animate: false });
  });
}

function syncPriorityRadiusUi() {
  const select = $('#prefNearbyRadius');
  if (!select) return;
  const hasHome = Boolean(userHomePoint(state.user));
  const current = userPriorityRadiusM(state.user);
  const choices = PRIORITY_RADIUS_CHOICES_M;
  if (!select.options.length || select.options.length !== choices.length) {
    select.innerHTML = choices
      .map(
        (m) =>
          `<option value="${m}" ${m === current ? 'selected' : ''}>${milesLabel(m)}</option>`
      )
      .join('');
  } else {
    select.value = String(current);
  }
  select.disabled = !hasHome;
  const hint = $('#homeRadiusHint');
  if (hint) hint.hidden = hasHome;

  const chips = $('#prefNearbyRadiusChips');
  if (chips) {
    chips.innerHTML = choices
      .map(
        (m) =>
          `<button type="button" class="too-radius-chip${m === current ? ' is-active' : ''}" data-radius-m="${m}"${
            hasHome ? '' : ' disabled'
          }>${escapeHtml(milesLabel(m))}</button>`
      )
      .join('');
  }
}

function defaultSubmitCenter() {
  const home = userHomePoint(state.user);
  if (home) return { lat: home.lat, lng: home.lng, zoom: Math.max(HOME_ZOOM, 15) };
  return { lat: AUSTIN.lat, lng: AUSTIN.lng, zoom: AUSTIN.zoom };
}

function ensureHomeMap() {
  const el = $('#homeMap');
  if (!el || typeof L === 'undefined') return null;
  const start = userHomePoint(state.user) || {
    lat: AUSTIN.lat,
    lng: AUSTIN.lng,
  };
  if (!state.homeMap) {
    state.homeMap = L.map(el, {
      zoomControl: false,
      attributionControl: true,
    }).setView([start.lat, start.lng], HOME_ZOOM);
    addConfiguredBasemap(state.homeMap);
    state.homeMarker = L.marker([start.lat, start.lng], {
      draggable: true,
      icon: homePinIcon(),
    }).addTo(state.homeMap);
    state.homeMarker.on('dragend', () => {
      const ll = state.homeMarker.getLatLng();
      const status = $('#homeFormStatus');
      if (status) {
        status.textContent = isWithinHomeBounds(ll.lat, ll.lng)
          ? 'Pin moved — tap Save starting point.'
          : 'That pin is outside Texas — drag it back into Texas.';
      }
    });
  } else {
    state.homeMap.setView([start.lat, start.lng], HOME_ZOOM);
    state.homeMarker?.setLatLng([start.lat, start.lng]);
  }
  requestAnimationFrame(() => state.homeMap?.invalidateSize());
  setTimeout(() => state.homeMap?.invalidateSize(), 80);
  return state.homeMap;
}

function syncHomeUi() {
  if (!state.user) return;
  const home = userHomePoint(state.user);
  const status = $('#homeStatus');
  if (status) status.textContent = formatHomeStatus(home);
  const clearBtn = $('#homeClearBtn');
  if (clearBtn) clearBtn.hidden = !home;
  const addr = $('#homeAddress');
  if (addr && home?.label && !addr.value) addr.value = home.label;
  ensureHomeMap();
  syncPriorityRadiusUi();
  syncOwnerHomeCircle();
  syncYouSettingsMeta();
}

async function saveHomePoint({ lat, lng, label = null } = {}) {
  const data = await api('/api/account/home', {
    method: 'PUT',
    body: { lat, lng, label },
  });
  if (data?.user) state.user = data.user;
  else if (data?.home) state.user = { ...state.user, home: data.home };
  syncHomeUi();
  applyHomeMapView({ force: true });
  return data?.home || userHomePoint(state.user);
}

async function clearHomePoint() {
  const data = await api('/api/account/home', { method: 'DELETE' });
  if (data?.user) state.user = data.user;
  else if (state.user) state.user.home = null;
  syncHomeUi();
  syncOwnerHomeCircle();
}

function homePromptSeenKey() {
  return state.user?.id ? `too_home_prompt_seen:${state.user.id}` : 'too_home_prompt_seen';
}

function maybePromptHomePoint() {
  if (!state.user || userHomePoint(state.user)) return;
  try {
    if (localStorage.getItem(homePromptSeenKey()) === '1') return;
  } catch {
    /* ignore */
  }
  const sheet = $('#homePromptSheet');
  if (!sheet || !sheet.hidden) return;
  sheet.hidden = false;
}

function dismissHomePrompt() {
  const sheet = $('#homePromptSheet');
  if (sheet) sheet.hidden = true;
  try {
    localStorage.setItem(homePromptSeenKey(), '1');
  } catch {
    /* ignore */
  }
}

function wireHomePoint() {
  $('#homeGeocodeBtn')?.addEventListener('click', async () => {
    const status = $('#homeFormStatus');
    const q = ($('#homeAddress')?.value || '').trim();
    if (!q) {
      if (status) status.textContent = 'Type an Austin-area address first.';
      return;
    }
    if (status) status.textContent = 'Looking up address…';
    try {
      const data = await api(`/api/geocode?q=${encodeURIComponent(withAustinDefault(q))}`);
      const lat = Number(data?.lat);
      const lng = Number(data?.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error('No match for that address');
      }
      if (!isWithinHomeBounds(lat, lng)) {
        if (status) status.textContent = 'That address is outside Texas — try an Austin-area spot.';
        return;
      }
      ensureHomeMap();
      state.homeMarker?.setLatLng([lat, lng]);
      state.homeMap?.setView([lat, lng], HOME_ZOOM);
      if (data.address && $('#homeAddress')) $('#homeAddress').value = data.address;
      if (status) status.textContent = 'Address found — tap Save starting point.';
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not find that address';
    }
  });

  $('#homeGpsBtn')?.addEventListener('click', async () => {
    const status = $('#homeFormStatus');
    if (!navigator.geolocation) {
      if (status) status.textContent = 'Location isn’t available in this browser.';
      return;
    }
    const consent = await ensureLocationConsent({ context: 'nearby' });
    if (consent === 'denied') {
      if (status) status.textContent = GEO_DENIED_HINT;
      return;
    }
    if (consent === 'skip') {
      if (status) status.textContent = 'No problem — drag the pin or type an address.';
      return;
    }
    if (status) status.textContent = 'Finding you…';
    try {
      const pos = await getCurrentPositionWithRetry();
      const { latitude: lat, longitude: lng } = pos.coords;
      if (!isWithinHomeBounds(lat, lng)) {
        if (status) status.textContent = 'GPS is outside Texas — drag the pin or type an Austin address.';
        return;
      }
      ensureHomeMap();
      state.homeMarker?.setLatLng([lat, lng]);
      state.homeMap?.setView([lat, lng], HOME_ZOOM);
      if (status) status.textContent = `Got GPS${accuracyLabel(pos.coords)} — tap Save starting point.`;
    } catch (err) {
      if (status) {
        status.textContent =
          err?.code === 1 ? GEO_DENIED_HINT : 'Couldn’t find your location — try the pin or address.';
      }
    }
  });

  $('#homeSaveBtn')?.addEventListener('click', async () => {
    const status = $('#homeFormStatus');
    ensureHomeMap();
    const ll = state.homeMarker?.getLatLng();
    if (!ll) {
      if (status) status.textContent = 'Place a pin on the map first.';
      return;
    }
    if (!isWithinHomeBounds(ll.lat, ll.lng)) {
      if (status) status.textContent = 'Home must be in Texas — drag the pin back.';
      return;
    }
    if (status) status.textContent = 'Saving…';
    try {
      const label = ($('#homeAddress')?.value || '').trim() || null;
      await saveHomePoint({ lat: ll.lat, lng: ll.lng, label });
      dismissHomePrompt();
      if (status) status.textContent = 'Starting point saved.';
      toast('Starting point saved');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not save starting point';
    }
  });

  $('#homeClearBtn')?.addEventListener('click', async () => {
    const status = $('#homeFormStatus');
    try {
      await clearHomePoint();
      if ($('#homeAddress')) $('#homeAddress').value = '';
      ensureHomeMap();
      state.homeMap?.setView([AUSTIN.lat, AUSTIN.lng], HOME_ZOOM);
      state.homeMarker?.setLatLng([AUSTIN.lat, AUSTIN.lng]);
      if (status) status.textContent = 'Starting point cleared.';
      toast('Starting point cleared');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not clear starting point';
    }
  });

  $('#homePromptSet')?.addEventListener('click', () => {
    dismissHomePrompt();
    setView('account');
    ensureHomeMap();
    $('#homeAddress')?.focus();
  });
  $$('[data-close-home-prompt]').forEach((el) => {
    el.addEventListener('click', () => dismissHomePrompt());
  });

  async function savePriorityRadiusM(radiusM) {
    const normalized = normalizePriorityRadiusM(radiusM);
    if (!userHomePoint(state.user)) {
      syncPriorityRadiusUi();
      return;
    }
    try {
      const data = await api('/api/push/prefs', {
        method: 'PUT',
        body: { nearbyRadiusM: normalized },
      });
      if (state.user) {
        state.user.priorityRadiusM =
          data?.prefs?.nearbyRadiusM != null
            ? normalizePriorityRadiusM(data.prefs.nearbyRadiusM)
            : normalized;
      }
      syncPriorityRadiusUi();
      syncOwnerHomeCircle();
    } catch (err) {
      toast(err.message || 'Could not save priority radius');
      syncPriorityRadiusUi();
    }
  }

  $('#prefNearbyRadius')?.addEventListener('change', async (e) => {
    await savePriorityRadiusM(e.target.value);
  });

  $('#prefNearbyRadiusChips')?.addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-radius-m]');
    if (!chip || chip.disabled) return;
    const radiusM = normalizePriorityRadiusM(chip.dataset.radiusM);
    const select = $('#prefNearbyRadius');
    if (select) select.value = String(radiusM);
    await savePriorityRadiusM(radiusM);
  });

  window.addEventListener('too:priority-radius', () => {
    syncPriorityRadiusUi();
    syncOwnerHomeCircle();
  });
}

function setMapLegendFilter(filter) {
  state.mapFilter = filter;
  syncMapFilterChips();
  hideMapPreview();
  refreshMapSpots();
}

function addMapLegend(map) {
  const Legend = L.Control.extend({
    options: { position: 'topleft' },
    onAdd() {
      const el = L.DomUtil.create('div', 'too-map__legend');
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', 'Map spot filters');
      el.innerHTML =
        '<button type="button" class="legend legend--needs" data-map-legend-filter="needs_trimming">' +
        'Needs trim · <span data-legend-count="needs_trimming">0</span></button>' +
        '<button type="button" class="legend legend--trimmed" data-map-legend-filter="trimmed">' +
        'Trimmed · <span data-legend-count="trimmed">0</span></button>';
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
      L.DomEvent.on(el, 'click', (e) => {
        const btn = e.target.closest('[data-map-legend-filter]');
        if (!btn) return;
        setMapLegendFilter(btn.dataset.mapLegendFilter);
      });
      state.mapLegendEl = el;
      updateMapLegendCounts();
      syncMapFilterChips();
      return el;
    },
  });
  const control = new Legend().addTo(map);
  state.mapLegendControl = control;
  return control;
}

function mountMapOverlays() {
  if (!state.map) return;
  const container = state.map.getContainer();
  for (const id of ['mapControls', 'mapPreviewCard']) {
    const el = document.getElementById(id);
    if (el && el.parentElement !== container) {
      container.appendChild(el);
    }
  }
}

function syncMapPreviewChrome() {
  const open = Boolean(state.mapPreviewSpotId);
  document.body.classList.toggle('has-map-preview', open);
  window.dispatchEvent(new CustomEvent('too:map-preview', { detail: { open } }));
}

function hideMapPreview() {
  state.mapPreviewSpotId = null;
  syncSelectedMapPin(null);
  const card = $('#mapPreviewCard');
  if (card) card.hidden = true;
  syncMapPreviewChrome();
}

function formatTappedPinMeta(spot) {
  const dist =
    spot?.distanceM != null
      ? formatListDistanceMi(spot.distanceM)
      : formatDistanceAway(spot)?.replace(/\s+away$/, '') || null;
  return dist ? `Tapped pin · ${dist} away` : 'Tapped pin';
}

async function showMapPreview(spotId, mapSpot = null) {
  const card = $('#mapPreviewCard');
  if (!card || !state.map) return;
  state.mapPreviewSpotId = spotId;
  syncSelectedMapPin(spotId);
  card.hidden = false;
  syncMapPreviewChrome();

  let spot = mapSpot;
  const needsFetch = !spot || !spot.description;
  if (needsFetch) {
    try {
      const data = await api(`/api/spots/${encodeURIComponent(spotId)}`);
      spot = data?.spot || spot;
    } catch {
      /* use map payload */
    }
  }
  if (!spot) return;

  const statusEl = $('#mapPreviewStatus');
  const addrEl = $('#mapPreviewAddress');
  const descEl = $('#mapPreviewDesc');
  const metaEl = $('#mapPreviewMeta');
  const trimmed = spot.status === 'trimmed';
  if (statusEl) {
    statusEl.textContent = trimmed ? 'Trimmed' : 'Needs trim';
    statusEl.classList.toggle('is-trimmed', trimmed);
  }
  if (addrEl) addrEl.textContent = spot.address || 'Spot';
  if (descEl) {
    const desc = String(spot.description || '').trim();
    descEl.textContent = desc;
    descEl.hidden = !desc;
  }
  if (metaEl) metaEl.textContent = formatTappedPinMeta(spot);
}

function wireMapChrome() {
  $('#mapZoomInBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    state.map?.zoomIn();
  });
  $('#mapZoomOutBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    state.map?.zoomOut();
  });
  $('#mapLocateBtn')?.addEventListener('click', async (e) => {
    e.preventDefault();
    if (!state.map) return;
    const btn = e.currentTarget;
    btn?.classList.add('is-locating');
    try {
      const home = userHomePoint(state.user);
      if (home?.lat != null && home?.lng != null) {
        state.map.setView([home.lat, home.lng], Math.max(state.map.getZoom(), 15), {
          animate: true,
        });
        return;
      }
      const consent = await ensureLocationConsent({ context: 'nearby' });
      if (consent === 'denied') {
        toast(GEO_DENIED_HINT);
        return;
      }
      if (consent === 'skip') return;
      const pos = await getCurrentPositionWithRetry();
      const { latitude: lat, longitude: lng } = pos.coords;
      state.userCoords = { lat, lng };
      state.map.setView([lat, lng], Math.max(state.map.getZoom(), 15), { animate: true });
    } catch (err) {
      toast(err?.code === 1 ? GEO_DENIED_HINT : 'Could not find your location');
    } finally {
      btn?.classList.remove('is-locating');
    }
  });
  $('#mapPreviewCard')?.addEventListener('click', () => {
    if (state.mapPreviewSpotId) openSpot(state.mapPreviewSpotId);
  });
}

function initMap() {
  const reduced = prefersReducedMotion();
  const saved = readSavedMapView();
  // Start near final zoom to avoid loading a second tile pyramid (LCP).
  const start = saved || { lat: AUSTIN.lat, lng: AUSTIN.lng, zoom: 14 };

  state.map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
    // Continuous zoom so startup fitBounds can sit ~8px inside the free
    // map instead of flooring to a quarter-step (which left a wide margin).
    // +/- buttons still jump half a level; pinch stays continuous.
    zoomSnap: 0,
    zoomDelta: 0.5,
    // Finite maxZoom required by Leaflet.markercluster.
    maxZoom: 19,
    zoomAnimation: !reduced,
    fadeAnimation: !reduced,
    markerZoomAnimation: !reduced,
  }).setView([start.lat, start.lng], start.zoom, { animate: false });

  mountMapOverlays();
  addMapLegend(state.map);
  wireMapChrome();

  addConfiguredBasemap(state.map);
  wireBasemapColorScheme();

  state.markers = createSpotClusterGroup().addTo(state.map);

  state.map.on('click', () => hideMapPreview());
  state.map.on('moveend', () => saveMapView(state.map));

  // Leaflet measures the container before flex layout finishes — invalidate once painted.
  requestAnimationFrame(() => {
    state.map?.invalidateSize();
  });
}

function renderMapMarkers() {
  if (!state.map || !state.markers) return;
  state.markers.clearLayers();
  state.markerById = new Map();
  const bounds = [];
  const layers = [];

  const reduced = prefersReducedMotion();
  const saved = readSavedMapView();

  for (const spot of state.mapSpots) {
    if (spot.lat == null || spot.lng == null) continue;
    const statusLabel = spot.status === 'trimmed' ? 'Trimmed' : 'Needs trimming';
    const title = `${spot.address || 'Spot'} — ${statusLabel}`;
    const marker = L.marker([spot.lat, spot.lng], {
      icon: pinIcon(spot.status),
      title,
      alt: title,
      keyboard: true,
      spotStatus: spot.status === 'trimmed' ? 'trimmed' : 'needs_trimming',
      spotId: spot.id,
    });
    marker.on('click', (e) => {
      L.DomEvent.stopPropagation(e);
      highlightMapSidebarItem(spot.id);
      showMapPreview(spot.id, spot);
    });
    layers.push(marker);
    state.markerById.set(spot.id, marker);
    bounds.push([spot.lat, spot.lng]);
  }

  if (layers.length) {
    state.markers.addLayers(layers);
  }

  // Prefer private home / saved view over auto-fitting markers.
  if (userHomePoint(state.user) || saved) {
    syncOwnerHomeCircle();
    return;
  }

  if (bounds.length > 1) {
    state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15, animate: !reduced });
  } else if (bounds.length === 1) {
    state.map.setView(bounds[0], 15, { animate: !reduced });
  }
  syncOwnerHomeCircle();
}

function renderMapSidebar() {
  const list = $('#mapSpotList');
  const empty = $('#mapListEmpty');
  const count = $('#mapSpotCount');
  if (!list) return;
  list.innerHTML = '';
  const spots = state.mapSpots || [];
  if (count) count.textContent = String(spots.length);
  if (empty) empty.hidden = spots.length > 0;

  for (const spot of spots) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'too-spot';
    btn.dataset.spotId = spot.id;
    btn.innerHTML = `
      <span class="too-spot__body">
        <span class="too-spot__status ${spot.status === 'trimmed' ? 'is-trimmed' : ''}">
          ${spot.status === 'trimmed' ? 'Trimmed' : 'Needs trim'}
        </span>
        <div class="too-spot__address">${escapeHtml(spot.address)}</div>
        <div class="too-spot__meta">${formatDate(spot.createdAt)}</div>
      </span>
    `;
    btn.addEventListener('click', () => focusSpotOnMap(spot.id, { open: true }));
    li.appendChild(btn);
    list.appendChild(li);
  }
}

function highlightMapSidebarItem(spotId) {
  $$('#mapSpotList .too-spot').forEach((el) => {
    el.classList.toggle('is-selected', el.dataset.spotId === spotId);
  });
  const selected = $$(`#mapSpotList .too-spot`).find((el) => el.dataset.spotId === spotId);
  selected?.scrollIntoView({ block: 'nearest' });
}

function focusSpotOnMap(spotId, { open = false } = {}) {
  highlightMapSidebarItem(spotId);
  const marker = state.markerById.get(spotId);
  const spot = (state.mapSpots || []).find((s) => s.id === spotId);
  const afterVisible = () => {
    if (open) openSpot(spotId);
    else showMapPreview(spotId, spot);
  };
  if (marker && state.map && typeof state.markers?.zoomToShowLayer === 'function') {
    state.markers.zoomToShowLayer(marker, afterVisible);
    return;
  }
  if (marker && state.map) {
    const ll = marker.getLatLng();
    state.map.setView(ll, Math.max(state.map.getZoom(), 15), { animate: true });
    afterVisible();
    return;
  }
  if (spot?.lat != null && spot?.lng != null && state.map) {
    state.map.setView([spot.lat, spot.lng], 15, { animate: true });
  }
  if (open) openSpot(spotId);
}

function spotPath(id) {
  return `/spot/${encodeURIComponent(id)}`;
}

function parseSpotIdFromLocation() {
  const pathMatch = location.pathname.match(/^\/spot\/([^/]+)\/?$/);
  if (pathMatch) return decodeURIComponent(pathMatch[1]);
  const params = new URLSearchParams(location.search);
  if (params.get('spot')) return params.get('spot');
  const fromHash = location.hash.match(/(?:[?#&]|^#)(?:.*[?&])?spot=([^&]+)/);
  if (fromHash) return decodeURIComponent(fromHash[1]);
  const hashSpot = location.hash.match(/^#spot[=/]([^&]+)/);
  if (hashSpot) return decodeURIComponent(hashSpot[1]);
  return null;
}

function personLabel(person) {
  if (!person) return 'Unknown';
  return person.displayName || person.name || 'A TreeOneOne neighbor';
}

function personWithAvatarHtml(person) {
  const label = escapeHtml(personLabel(person));
  const badges = person?.id ? badgeHtmlForUser(person.id, state.champions, { size: 18 }) : '';
  if (!person?.avatarUrl) {
    return badges ? `<span class="too-person">${label}${badges}</span>` : label;
  }
  return `<span class="too-person"><img class="too-person__avatar" src="${escapeHtml(
    person.avatarUrl
  )}" alt=""><span>${label}</span>${badges}</span>`;
}

function formatDistanceAway(spot) {
  const coords = state.userCoords;
  if (!coords || spot.lat == null || spot.lng == null) return null;
  const km = distanceKm(coords.lat, coords.lng, Number(spot.lat), Number(spot.lng));
  if (!Number.isFinite(km)) return null;
  if (km < 0.1) return 'Under 100 m away';
  if (km < 1.6) return `${Math.round(km * 1000)} m away`;
  const miles = km * 0.621371;
  return miles < 10 ? `${miles.toFixed(1)} mi away` : `${Math.round(miles)} mi away`;
}

/** Use already-granted location only — never triggers a permission prompt. */
async function refreshUserCoordsIfGranted() {
  if (state.userCoords) return state.userCoords;
  const permission = await queryGeolocationPermission();
  if (permission !== 'granted' || !navigator.geolocation) return null;
  try {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        timeout: 4_000,
        maximumAge: 300_000,
      });
    });
    state.userCoords = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
    };
    return state.userCoords;
  } catch {
    return null;
  }
}

function destroyDetailMap() {
  if (state.detailMap) {
    state.detailMap.remove();
    state.detailMap = null;
    state.detailMarker = null;
  }
}

/** Bare city / city+state defaults — not a real submitter street address. */
function isAustinFallbackAddress(address) {
  const s = String(address || '').trim();
  if (!s) return true;
  if (/^Austin$/i.test(s)) return true;
  if (/^Austin,?\s*TX\.?$/i.test(s)) return true;
  if (/^Austin,\s*Texas\.?$/i.test(s)) return true;
  return false;
}

function formatCoordsLabel(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function prefersAppleMaps() {
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ may report as Mac with touch
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  return false;
}

/** Directions deep link: Apple Maps on iOS, Google Maps otherwise. */
function mapsDirectionsUrl({ address, lat, lng }) {
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
  if (prefersAppleMaps()) {
    if (hasCoords) return `https://maps.apple.com/?daddr=${lat},${lng}`;
    return `https://maps.apple.com/?daddr=${encodeURIComponent(address || '')}`;
  }
  if (hasCoords) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    address || ''
  )}`;
}

/**
 * Prefer the exact address the submitter entered. If empty / Austin fallback,
 * use reverse-geocoded label or coordinates — never a bare "Austin, TX".
 */
async function resolveSpotDisplayAddress(spot) {
  const stored = String(spot.address || '').trim();
  if (stored && !isAustinFallbackAddress(stored)) {
    return { label: stored, source: 'stored' };
  }
  if (Number.isFinite(spot.lat) && Number.isFinite(spot.lng)) {
    try {
      const data = await api(
        `/api/geocode?lat=${encodeURIComponent(spot.lat)}&lng=${encodeURIComponent(spot.lng)}`
      );
      if (data?.address && !isAustinFallbackAddress(data.address)) {
        return { label: data.address, source: 'reverse' };
      }
    } catch {
      /* offline / geocoder */
    }
    const coords = formatCoordsLabel(spot.lat, spot.lng);
    if (coords) return { label: coords, source: 'coords' };
  }
  return { label: stored || 'Unknown location', source: 'fallback' };
}

function spotAddressLinkHtml(label, spot) {
  const href = mapsDirectionsUrl({
    address: label,
    lat: spot.lat,
    lng: spot.lng,
  });
  return `<a class="too-spot-detail__address" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
    <span class="too-spot-detail__address-pin" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" focusable="false">
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z"/>
      </svg>
    </span>
    <span class="too-spot-detail__address-text">${escapeHtml(label)}</span>
    <span class="too-spot-detail__address-hint">Directions</span>
  </a>`;
}

function initDetailMap(spot) {
  destroyDetailMap();
  const el = $('#spotDetailMap');
  if (!el || typeof L === 'undefined') return;
  if (spot.lat == null || spot.lng == null) {
    el.innerHTML = '<p class="too-hint" style="padding:16px">No map coordinates for this spot.</p>';
    return;
  }
  const map = L.map(el, {
    zoomControl: false,
    attributionControl: true,
    dragging: !window.matchMedia('(pointer: coarse)').matches,
    scrollWheelZoom: false,
  }).setView([spot.lat, spot.lng], 16);
  addConfiguredBasemap(map);
  const marker = L.marker([spot.lat, spot.lng], { icon: pinIcon(spot.status) }).addTo(map);
  state.detailMap = map;
  state.detailMarker = marker;
  requestAnimationFrame(() => map.invalidateSize());
  setTimeout(() => map.invalidateSize(), 80);
}

function openLightbox(url, alt) {
  const box = $('#photoLightbox');
  const img = $('#photoLightboxImg');
  if (!box || !img) return;
  img.src = url;
  img.alt = alt || 'Spot photo';
  box.hidden = false;
}

function closeLightbox() {
  const box = $('#photoLightbox');
  const img = $('#photoLightboxImg');
  if (box) box.hidden = true;
  if (img) {
    img.removeAttribute('src');
    img.alt = '';
  }
}

function photoFigures(spot) {
  const photos = spot.photos || [];
  const ordered = [
    ...photos.filter((p) => p.kind === 'before'),
    ...photos.filter((p) => p.kind === 'after'),
    ...photos.filter((p) => p.kind !== 'before' && p.kind !== 'after'),
  ];
  if (!ordered.length) return '<p class="too-hint">No photos</p>';
  return ordered
    .map((p) => {
      const label = p.kind === 'after' ? 'After' : p.kind === 'before' ? 'Before' : p.kind;
      return `<figure>
        <button type="button" data-photo-url="${escapeHtml(p.url)}" data-photo-alt="${escapeHtml(label)} photo" aria-label="View ${escapeHtml(label)} photo full size">
          <img src="${escapeHtml(p.url)}" alt="${escapeHtml(label)} photo" loading="lazy">
        </button>
        <figcaption class="too-hint">${escapeHtml(label)}</figcaption>
      </figure>`;
    })
    .join('');
}

function trimActionsHtml(spot) {
  if (spot.status === 'trimmed') {
    return `<p class="too-hint">Already marked trimmed${
      spot.trimmedAt ? ` on ${escapeHtml(formatDate(spot.trimmedAt))}` : ''
    }${
      spot.trimmedBy ? ` by ${escapeHtml(personLabel(spot.trimmedBy))}` : ''
    }.</p>`;
  }
  if (!state.user) {
    return `<div class="too-gate"><p>Sign in to mark this spot trimmed.</p><button type="button" class="too-btn too-btn--primary" data-nav="account" data-close-sheet>Sign in</button></div>`;
  }
  return `
    <div class="too-field">
      <span class="too-label">After photo <span class="optional">(encouraged)</span></span>
      <label class="too-photo-add">
        <input type="file" id="trimPhotoInput" accept="image/*">
        <span>+ Add after photo</span>
      </label>
      <div id="trimPhotoPreview" class="too-photo-previews"></div>
    </div>
    <button type="button" class="too-btn too-btn--primary too-btn--block" id="trimBtn">Mark trimmed</button>
    <p id="trimStatus" class="too-hint" aria-live="polite"></p>
  `;
}

function adminActionsHtml(spot) {
  if (state.user?.role !== 'super_admin') return '';
  return `
    <div class="too-spot-detail__admin" data-admin-actions>
      <p class="too-hint">Super admin</p>
      <button type="button" class="too-btn too-btn--outline too-btn--block" id="adminEditAddressBtn">Edit address</button>
      ${
        spot.status === 'needs_trimming'
          ? `<button type="button" class="too-btn too-btn--outline too-btn--block" id="adminMarkTrimmedBtn">Mark trimmed (admin)</button>`
          : `<button type="button" class="too-btn too-btn--outline too-btn--block" id="adminReopenBtn">Reopen as needs trimming</button>`
      }
      <button type="button" class="too-btn too-btn--danger too-btn--block" id="adminDeleteSpotBtn">Delete spot</button>
    </div>
  `;
}

async function openSpot(id, { pushUrl = true } = {}) {
  state.activeSpotId = id;
  await refreshUserCoordsIfGranted();

  const { spot } = await api(`/api/spots/${id}`);
  const sheet = $('#spotSheet');
  const body = $('#spotSheetBody');
  const display = await resolveSpotDisplayAddress(spot);
  const title = display.label || 'Spot';
  $('#spotSheetTitle').textContent = title;
  $('#spotSheetTitle').title = title;

  const statusLabel = spot.status === 'trimmed' ? 'Trimmed' : 'Needs trimming';
  const statusClass = spot.status === 'trimmed' ? 'trimmed' : 'needs';
  const distance = formatDistanceAway(spot);

  // Address is shown prominently under the map — omit duplicate from the dl.
  const rows = [
    ['Status', escapeHtml(statusLabel)],
    ['Reported', escapeHtml(formatDate(spot.createdAt) || '—')],
    ['Reported by', personWithAvatarHtml(spot.createdBy)],
  ];
  if (spot.description) rows.push(['Notes', escapeHtml(spot.description)]);
  if (spot.status === 'trimmed') {
    rows.push(['Trimmed', escapeHtml(formatDate(spot.trimmedAt) || '—')]);
    rows.push(['Trimmed by', personWithAvatarHtml(spot.trimmedBy)]);
  }
  if (distance) rows.push(['Distance', escapeHtml(distance)]);
  if (state.user?.role === 'super_admin' && spot.notifyEmail) {
    rows.push(['Notify email', escapeHtml(spot.notifyEmail)]);
  }

  body.innerHTML = `
    <div class="too-spot-detail">
      <div id="spotDetailMap" class="too-spot-detail__map" role="img" aria-label="Map of this spot"></div>
      ${spotAddressLinkHtml(display.label, spot)}
      <p class="too-spot-detail__status">
        <span class="too-spot-detail__status-dot too-spot-detail__status-dot--${statusClass}" aria-hidden="true"></span>
        ${escapeHtml(statusLabel)}
      </p>
      <div class="too-spot-detail__photos">${photoFigures(spot)}</div>
      <dl class="too-spot-detail__dl">
        ${rows
          .map(
            ([dt, dd]) => `<div><dt>${escapeHtml(dt)}</dt><dd>${dd}</dd></div>`
          )
          .join('')}
      </dl>
      <div class="too-spot-detail__actions">
        ${trimActionsHtml(spot)}
        ${adminActionsHtml(spot)}
      </div>
    </div>
  `;

  sheet.hidden = false;
  state.trimPhoto = null;
  initDetailMap(spot);

  if (pushUrl) {
    const path = spotPath(id);
    if (location.pathname !== path) {
      history.pushState({ spotId: id }, '', path);
    } else {
      history.replaceState({ spotId: id }, '', path);
    }
  }

  body.querySelectorAll('[data-photo-url]').forEach((btn) => {
    btn.addEventListener('click', () => openLightbox(btn.dataset.photoUrl, btn.dataset.photoAlt));
  });

  const trimInput = $('#trimPhotoInput');
  if (trimInput) {
    trimInput.addEventListener('change', async () => {
      const file = trimInput.files?.[0];
      if (!file) return;
      try {
        const compressed = await compressImage(file);
        state.trimPhoto = compressed;
        const preview = $('#trimPhotoPreview');
        preview.innerHTML = `<figure><img src="${URL.createObjectURL(compressed)}" alt="After preview"></figure>`;
      } catch (err) {
        toast(err.message || 'Could not process photo');
      }
    });
  }

  $('#trimBtn')?.addEventListener('click', () => markTrimmed(spot.id));

  body.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      closeSheet();
      setView(el.dataset.nav);
    });
  });

  wireSpotAdminActions(spot);

  sheet.querySelector('.too-spot-sheet__panel')?.focus?.();
}

function wireSpotAdminActions(spot) {
  if (state.user?.role !== 'super_admin') return;

  $('#adminEditAddressBtn')?.addEventListener('click', async () => {
    const next = prompt('Address', spot.address);
    if (next == null || !next.trim()) return;
    try {
      await api(`/api/admin/spots/${spot.id}`, {
        method: 'PATCH',
        body: { address: withAustinDefault(next.trim()) },
      });
      toast('Spot updated');
      await Promise.all([refreshSpots(), refreshMapLayersAfterMutation()]);
      openSpot(spot.id, { pushUrl: false });
    } catch (err) {
      toast(err.message || 'Update failed');
    }
  });

  $('#adminMarkTrimmedBtn')?.addEventListener('click', async () => {
    try {
      await api(`/api/admin/spots/${spot.id}`, {
        method: 'PATCH',
        body: { status: 'trimmed' },
      });
      toast('Marked trimmed');
      await Promise.all([refreshSpots(), refreshMapLayersAfterMutation(), refreshUsage()]);
      openSpot(spot.id, { pushUrl: false });
    } catch (err) {
      toast(err.message || 'Failed');
    }
  });

  $('#adminReopenBtn')?.addEventListener('click', async () => {
    try {
      await api(`/api/admin/spots/${spot.id}`, {
        method: 'PATCH',
        body: { status: 'needs_trimming' },
      });
      toast('Reopened');
      await Promise.all([refreshSpots(), refreshMapLayersAfterMutation()]);
      openSpot(spot.id, { pushUrl: false });
    } catch (err) {
      toast(err.message || 'Failed');
    }
  });

  $('#adminDeleteSpotBtn')?.addEventListener('click', async () => {
    if (!confirm('Delete this spot and all its photos from R2?')) return;
    try {
      await api(`/api/admin/spots/${spot.id}`, { method: 'DELETE' });
      toast('Spot deleted');
      closeSheet();
      await Promise.all([refreshSpots(), refreshMapLayersAfterMutation(), refreshUsage()]);
    } catch (err) {
      toast(err.message || 'Delete failed');
    }
  });
}

function closeSheet({ fromPopstate = false } = {}) {
  destroyDetailMap();
  closeLightbox();
  const sheet = $('#spotSheet');
  if (sheet) sheet.hidden = true;
  const wasSpot = state.activeSpotId;
  state.activeSpotId = null;
  state.trimPhoto = null;

  if (fromPopstate || !wasSpot) return;
  if (location.pathname.startsWith('/spot/')) {
    state.closingSpotFromUi = true;
    const fallback = '/#map';
    if (history.state?.spotId) {
      history.back();
      // If back doesn't leave /spot/ (no history), replace shortly
      setTimeout(() => {
        if (location.pathname.startsWith('/spot/')) {
          history.replaceState(null, '', fallback);
        }
        state.closingSpotFromUi = false;
      }, 50);
    } else {
      history.replaceState(null, '', fallback);
      state.closingSpotFromUi = false;
    }
  }
}

function handleSpotRouting() {
  window.addEventListener('popstate', () => {
    if (state.closingSpotFromUi) {
      state.closingSpotFromUi = false;
      return;
    }
    const spotId = parseSpotIdFromLocation();
    if (spotId) {
      openSpot(spotId, { pushUrl: false }).catch(() => toast('Could not open that spot'));
    } else if (state.activeSpotId) {
      closeSheet({ fromPopstate: true });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#photoLightbox')?.hidden) {
        closeLightbox();
        return;
      }
      if (!$('#spotSheet')?.hidden) closeSheet();
    }
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-close-lightbox]')) closeLightbox();
    if (e.target === $('#photoLightbox')) closeLightbox();
  });
}

async function markTrimmed(spotId) {
  const status = $('#trimStatus');
  const btn = $('#trimBtn');
  try {
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Saving…';
    let afterPhotoId = null;
    if (state.trimPhoto) {
      afterPhotoId = await uploadPhoto(state.trimPhoto, 'after');
    }
    await api(`/api/spots/${spotId}/trim`, {
      method: 'POST',
      body: { afterPhotoId },
    });
    toast('Marked trimmed — nice work');
    closeSheet();
    await Promise.all([
      refreshSpots(),
      refreshMapLayersAfterMutation(),
      refreshUsage(),
      refreshAccountStats(),
    ]);
  } catch (err) {
    if (status) status.textContent = err.message || 'Could not mark trimmed';
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function compressImage(file, { maxDim = 1600, quality = 0.75 } = {}) {
  const serverMax = state.limits.maxUploadBytes || 600 * 1024;
  // Stay well under the server cap so /api/photos/upload never sees an oversized blob.
  const targetBytes = Math.min(Math.floor(serverMax * 0.85), 450 * 1024);
  // Always downscale client-side — never gate on the original file.size.
  return compressPhoto(file, { maxDim, maxBytes: targetBytes, quality });
}

async function uploadPhoto(file, kind) {
  async function post(blobFile) {
    const form = new FormData();
    form.append('file', blobFile);
    form.append('kind', kind);
    const { photo } = await api('/api/photos/upload', { method: 'POST', body: form });
    return photo.id;
  }
  try {
    return await post(file);
  } catch (err) {
    const tooLarge = err.status === 413 || err.data?.code === 'file_too_large';
    if (!tooLarge) throw err;
    // Retry once at a smaller max dimension / lower quality.
    const smaller = await compressPhoto(file, {
      maxDim: 1200,
      maxBytes: Math.min(state.limits.maxUploadBytes || 600 * 1024, 350 * 1024),
      quality: 0.55,
    });
    return post(smaller);
  }
}

function renderPhotoPreviews() {
  const root = $('#photoPreviews');
  root.innerHTML = '';
  state.pendingPhotos.forEach((item, index) => {
    const fig = document.createElement('figure');
    fig.innerHTML = `<img src="${item.previewUrl}" alt="Photo ${index + 1}"><button type="button" aria-label="Remove photo">×</button>`;
    fig.querySelector('button').addEventListener('click', () => {
      URL.revokeObjectURL(item.previewUrl);
      state.pendingPhotos.splice(index, 1);
      renderPhotoPreviews();
    });
    root.appendChild(fig);
  });
}

function ensureSubmitMap() {
  const el = $('#submitMap');
  if (!el || typeof L === 'undefined') return null;
  const center = defaultSubmitCenter();
  if (state.submitMap) return state.submitMap;
  state.submitMap = L.map(el, {
    zoomControl: false,
    attributionControl: true,
  }).setView([center.lat, center.lng], center.zoom);
  addConfiguredBasemap(state.submitMap);
  requestAnimationFrame(() => state.submitMap?.invalidateSize());
  return state.submitMap;
}

/** Recenter submit picker on home when opening Submit with no coords yet. */
function maybeSeedSubmitFromHome() {
  const home = userHomePoint(state.user);
  if (!home) return;
  const latEl = $('#lat');
  const lngEl = $('#lng');
  if (latEl?.value && lngEl?.value) return;
  const map = ensureSubmitMap();
  if (!map) return;
  latEl.value = String(home.lat);
  lngEl.value = String(home.lng);
  placeDraftPin(home.lat, home.lng);
  const geo = $('#geoStatus');
  if (geo) {
    geo.textContent = 'Starting near your home — move the pin or type an address if needed.';
  }
}

function placeDraftPin(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

  const submitMap = ensureSubmitMap();
  if (submitMap) {
    if (state.submitMarker) {
      state.submitMarker.setLatLng([lat, lng]);
    } else {
      state.submitMarker = L.marker([lat, lng], { icon: pinIcon('needs_trimming') }).addTo(
        submitMap
      );
    }
    submitMap.setView([lat, lng], Math.max(submitMap.getZoom(), 16));
    requestAnimationFrame(() => submitMap.invalidateSize());
  }

  if (state.map) {
    if (state.draftMarker) {
      state.draftMarker.setLatLng([lat, lng]);
    } else {
      state.draftMarker = L.marker([lat, lng], { icon: pinIcon('needs_trimming') }).addTo(
        state.map
      );
    }
  }
}

function clearDraftPin() {
  if (state.submitMarker && state.submitMap) {
    state.submitMap.removeLayer(state.submitMarker);
    state.submitMarker = null;
  }
  if (state.draftMarker && state.map) {
    state.map.removeLayer(state.draftMarker);
    state.draftMarker = null;
  }
}

/** After both GPS attempts fail — Austin coords only as a starting pin, clear message. */
function applyAustinLocationFallback(reason) {
  $('#lat').value = String(AUSTIN.lat);
  $('#lng').value = String(AUSTIN.lng);
  placeDraftPin(AUSTIN.lat, AUSTIN.lng);
  if (state.map) state.map.setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
  if (state.submitMap) state.submitMap.setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
  $('#geoStatus').textContent = reason || GEO_UNAVAILABLE_HINT;
}

/** Permission denied: do not fill Austin into address or lat/lng — map view only. */
function applyPermissionDeniedUi() {
  $('#lat').value = '';
  $('#lng').value = '';
  const addr = $('#address');
  if (addr.value.trim() === AUSTIN.name || !addr.value.trim()) {
    addr.value = '';
  }
  clearDraftPin();
  ensureSubmitMap();
  if (state.map) state.map.setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
  if (state.submitMap) state.submitMap.setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
  $('#geoStatus').textContent = GEO_DENIED_HINT;
}

async function applyGpsSuccess(pos) {
  const { latitude: lat, longitude: lng } = pos.coords;
  const acc = accuracyLabel(pos.coords);
  state.userCoords = { lat, lng };
  $('#lat').value = String(lat);
  $('#lng').value = String(lng);
  placeDraftPin(lat, lng);

  const status = $('#geoStatus');
  status.textContent = `Got your location${acc} — looking up address…`;

  try {
    const data = await api(
      `/api/geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
    );
    // Keep real GPS coords even if geocode fails or returns nothing.
    if (data?.address) {
      $('#address').value = data.address;
      status.textContent = isFarFromAustin(lat, lng)
        ? `Address filled${acc} — this looks outside the Austin area. You can still submit.`
        : `Address filled from your location${acc}.`;
    } else {
      status.textContent = `Got your location${acc} — type the street address.`;
    }
  } catch {
    status.textContent = `Got your location${acc} — type the street address.`;
  }
}

async function useLocation() {
  const status = $('#geoStatus');
  ensureSubmitMap();

  if (!navigator.geolocation) {
    applyAustinLocationFallback(
      'Location isn’t available in this browser. Map is on Austin, TX — type the street address.'
    );
    return;
  }

  const consent = await ensureLocationConsent({ context: 'submit' });
  if (consent === 'denied') {
    applyPermissionDeniedUi();
    return;
  }
  if (consent === 'skip') {
    status.textContent = 'No problem — type the street address, or try location again later.';
    return;
  }

  status.textContent = 'Finding you…';
  try {
    const pos = await getCurrentPositionWithRetry();
    await applyGpsSuccess(pos);
  } catch (err) {
    if (err?.code === 1) {
      applyPermissionDeniedUi();
      return;
    }
    applyAustinLocationFallback(GEO_UNAVAILABLE_HINT);
  }
}

async function refreshGeoPermissionHint() {
  const status = $('#geoStatus');
  if (!status || $('#lat').value) return;
  const permission = await queryGeolocationPermission();
  if (permission === 'denied') {
    status.textContent = GEO_DENIED_HINT;
  }
}

function wireNav() {
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav?.dataset.nav) {
      e.preventDefault();
      const name = nav.dataset.nav;
      if (name === 'submit') {
        if (state.reportSheetOpen) closeReportSheet();
        else openReportSheet({ focusReturn: nav });
        return;
      }
      if (state.reportSheetOpen) {
        closeReportSheet({ skipFocus: true });
      }
      setView(name);
    }
    if (e.target.closest('[data-close-sheet]')) {
      closeSheet();
    }
  });
}

function wireListFilters() {
  $$('#view-list .too-filter[data-filter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      $$('#view-list .too-filter[data-filter]').forEach((b) => {
        b.classList.remove('is-active');
        if ('selected' in b) b.selected = false;
      });
      btn.classList.add('is-active');
      if ('selected' in btn) btn.selected = true;
      state.filter = btn.dataset.filter;
      await refreshSpots();
    });
  });

  $$('[data-map-filter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.mapFilter = btn.dataset.mapFilter;
      syncMapFilterChips();
      hideMapPreview();
      await refreshMapSpots();
    });
  });

  $('#listSortBtn')?.addEventListener('click', async () => {
    state.listSort = state.listSort === 'nearest' ? 'newest' : 'nearest';
    syncListSortUi();
    await refreshSpots();
  });

  let t;
  $('#listSearch').addEventListener('input', (e) => {
    clearTimeout(t);
    t = setTimeout(async () => {
      state.search = e.target.value.trim();
      await refreshSpots();
    }, 250);
  });

  $('#loadMoreBtn')?.addEventListener('click', async () => {
    state.page.offset = state.spots.length;
    await refreshSpots({ append: true });
  });
}

function wireDeleteAccount() {
  const sheet = $('#deleteAccountSheet');
  const panel = sheet?.querySelector('.too-modal__panel');
  const openBtn = $('#deleteAccountBtn');
  const confirmInput = $('#deleteConfirmInput');
  const confirmBtn = $('#deleteAccountConfirmBtn');
  const status = $('#deleteAccountStatus');
  if (!sheet || !panel || !openBtn || !confirmInput || !confirmBtn) return;

  let lastFocus = null;

  function syncConfirmEnabled() {
    const ok = confirmInput.value.trim().toLowerCase() === 'delete';
    confirmBtn.disabled = !ok;
  }

  function closeSheet() {
    sheet.hidden = true;
    confirmInput.value = '';
    if (status) status.textContent = '';
    syncConfirmEnabled();
    document.removeEventListener('keydown', onKey);
    if (lastFocus && typeof lastFocus.focus === 'function') {
      try {
        lastFocus.focus();
      } catch {
        /* ignore */
      }
    }
  }

  function onKey(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSheet();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [
      ...panel.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ].filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function openSheet() {
    if (!state.user) return;
    lastFocus = document.activeElement;
    sheet.hidden = false;
    confirmInput.value = '';
    if (status) status.textContent = '';
    syncConfirmEnabled();
    document.addEventListener('keydown', onKey);
    confirmInput.focus();
  }

  openBtn.addEventListener('click', openSheet);
  confirmInput.addEventListener('input', syncConfirmEnabled);
  sheet.querySelectorAll('[data-close-delete-account]').forEach((el) => {
    el.addEventListener('click', closeSheet);
  });

  confirmBtn.addEventListener('click', async () => {
    if (confirmBtn.disabled) return;
    confirmBtn.disabled = true;
    if (status) status.textContent = 'Deleting your account…';
    try {
      await api('/api/account', {
        method: 'DELETE',
        body: { confirm: confirmInput.value },
      });
      state.user = null;
      syncAuthUi();
      closeSheet();
      setView('account');
      toast('Your account and posts were deleted');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not delete account';
      syncConfirmEnabled();
    }
  });
}

function pinField() {
  return $('#loginPin');
}

function readPinValue() {
  const el = pinField();
  return String(el?.value || '')
    .replace(/\D/g, '')
    .slice(0, 4);
}

function clearPinValue() {
  const el = pinField();
  if (el) el.value = '';
}

function focusPinField() {
  const el = pinField();
  if (!el) return;
  try {
    el.focus();
  } catch {
    /* ignore */
  }
}

let resendTimer = null;
let resendRemaining = 0;

function stopResendCooldown() {
  if (resendTimer) {
    clearInterval(resendTimer);
    resendTimer = null;
  }
  resendRemaining = 0;
  const btn = $('#loginPinResend');
  if (btn) {
    btn.disabled = false;
    btn.textContent = 'Resend PIN';
  }
}

function startResendCooldown(seconds = 30) {
  stopResendCooldown();
  const btn = $('#loginPinResend');
  if (!btn) return;
  resendRemaining = Math.max(0, Math.floor(Number(seconds) || 30));
  btn.disabled = true;
  const tick = () => {
    if (resendRemaining <= 0) {
      stopResendCooldown();
      return;
    }
    btn.textContent = `Resend PIN (${resendRemaining}s)`;
    resendRemaining -= 1;
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

function wirePinInputs() {
  const el = pinField();
  if (!el || el.dataset.pinWired === '1') return;
  el.dataset.pinWired = '1';

  const normalize = () => {
    const digits = readPinValue();
    if (el.value !== digits) el.value = digits;
    return digits;
  };

  el.addEventListener('input', () => {
    const digits = normalize();
    const status = $('#loginCodeStatus');
    if (status && status.textContent) status.textContent = '';
    if (digits.length === 4) {
      $('#loginCodeForm')?.requestSubmit?.();
    }
  });

  el.addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const digits = String(text).replace(/\D/g, '').slice(0, 4);
    if (!digits) return;
    e.preventDefault();
    el.value = digits;
    if (digits.length === 4) {
      $('#loginCodeForm')?.requestSubmit?.();
    }
  });
}

let turnstileWidgetId = null;
let turnstileScriptPromise = null;
let turnstileMounting = false;
let turnstileToken = '';
/** True after a successful callback until expire / error / consume+reset. */
let turnstileSolved = false;
let pinRequestInFlight = false;

const TURNSTILE_EMULATION_HINT =
  'If you’re using browser device emulation, turn it off and try again.';

function turnstileSitekey() {
  return (
    window.__TURNSTILE_SITE_KEY ||
    document.querySelector('meta[name="turnstile-sitekey"]')?.content ||
    '0x4AAAAAAGtGwachHxxw8qly'
  );
}

/** Email-step Turnstile host is mounted, attached, and laid out (avoids 600010). */
function turnstileHostReady() {
  if (state.user) return false;
  const view = $('#view-account');
  const signedOut = $('#accountSignedOut');
  const emailStep = $('#authStepEmail');
  const host = $('#turnstileHost');
  if (!view || view.hidden || !signedOut || signedOut.hidden) return false;
  if (!emailStep || !host || !host.isConnected) return false;
  // Normal email step, or a temporary unhide while resending from the PIN step.
  const resendMount = emailStep.classList.contains('too-auth-step--turnstile-only');
  if (authStep !== 'email' && !resendMount) return false;
  if (emailStep.hidden && !resendMount) return false;
  const rect = host.getBoundingClientRect();
  return rect.width > 0 && host.getClientRects().length > 0;
}

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Turnstile failed to load'));
    };
    document.head.appendChild(s);
  });
  return turnstileScriptPromise;
}

function destroyTurnstile() {
  if (window.turnstile && turnstileWidgetId != null) {
    try {
      window.turnstile.remove(turnstileWidgetId);
    } catch {
      /* ignore */
    }
  }
  turnstileWidgetId = null;
  turnstileToken = '';
  turnstileSolved = false;
  const host = $('#turnstileHost');
  if (host) host.replaceChildren();
  const btn = $('#turnstileRetryBtn');
  if (btn) btn.hidden = true;
}

function handleTurnstileClientError() {
  turnstileToken = '';
  turnstileSolved = false;
  const status = $('#loginStatus');
  if (status && authStep === 'email') {
    status.textContent = `Verification failed — tap to try again. ${TURNSTILE_EMULATION_HINT}`;
  }
  const btn = $('#turnstileRetryBtn');
  if (btn) btn.hidden = false;
  // Reset only — never re-render or execute() from here.
  if (window.turnstile && turnstileWidgetId != null) {
    try {
      window.turnstile.reset(turnstileWidgetId);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Mount at most one widget while the email step is visible.
 * Managed mode (default execution) — never call turnstile.execute().
 */
function syncTurnstileMount() {
  if (turnstileHostReady()) {
    mountTurnstile().catch((err) => {
      if (err && !isTurnstileNoise(err)) console.warn(err?.message || err);
      handleTurnstileClientError();
    });
    return;
  }
  // Leaving Account or entering PIN step: tear down the single widget.
  if (turnstileWidgetId != null) destroyTurnstile();
}

async function mountTurnstile() {
  if (turnstileWidgetId != null || turnstileMounting) return;
  if (!turnstileHostReady()) return;
  turnstileMounting = true;
  try {
    await loadTurnstileScript();
    // Re-check after async load — view may have changed; never double-render.
    if (turnstileWidgetId != null || !window.turnstile || !turnstileHostReady()) return;
    const host = $('#turnstileHost');
    if (!host || host.childElementCount > 0) {
      // Stale DOM without a tracked id — clear once, then render.
      host.replaceChildren();
    }
    const theme = resolveTheme() === 'dark' ? 'dark' : 'light';
    turnstileWidgetId = window.turnstile.render(host, {
      sitekey: turnstileSitekey(),
      theme,
      size: 'flexible',
      // Default managed execution — challenge runs itself; do not call execute().
      appearance: 'always',
      retry: 'auto',
      'refresh-expired': 'auto',
      callback: (token) => {
        turnstileToken = token || '';
        turnstileSolved = Boolean(turnstileToken);
        const btn = $('#turnstileRetryBtn');
        if (btn) btn.hidden = true;
      },
      'expired-callback': () => {
        turnstileToken = '';
        turnstileSolved = false;
      },
      'timeout-callback': () => {
        turnstileToken = '';
        turnstileSolved = false;
      },
      'error-callback': () => {
        handleTurnstileClientError();
        return true;
      },
    });
  } catch (err) {
    turnstileWidgetId = null;
    turnstileSolved = false;
    if (!isTurnstileNoise(err)) handleTurnstileClientError();
  } finally {
    turnstileMounting = false;
  }
}

function getTurnstileToken() {
  if (turnstileToken) return turnstileToken;
  if (turnstileWidgetId == null || !window.turnstile) return '';
  try {
    return window.turnstile.getResponse(turnstileWidgetId) || '';
  } catch {
    return '';
  }
}

/** Reset after error, expiry, or a consumed token — never on focus/input. */
function resetTurnstile() {
  turnstileToken = '';
  turnstileSolved = false;
  if (turnstileWidgetId == null || !window.turnstile) return;
  try {
    window.turnstile.reset(turnstileWidgetId);
  } catch {
    /* ignore */
  }
}

/** Poll for a managed-mode token. Never calls execute(). */
async function waitForTurnstileToken(ms = 10000) {
  const start = Date.now();
  let token = getTurnstileToken();
  while (!token && Date.now() - start < ms) {
    await new Promise((r) => setTimeout(r, 200));
    token = getTurnstileToken();
  }
  return token;
}

function turnstileUiMessage(err) {
  const code = err?.data?.code || '';
  if (code === 'turnstile_missing' || code === 'turnstile_failed' || code === 'turnstile_reused') {
    return `Verification failed — tap to try again. ${TURNSTILE_EMULATION_HINT}`;
  }
  if (code === 'rate_email_min' || code === 'rate_ip_min') {
    return err?.message || 'Please wait before requesting another PIN.';
  }
  return err?.message || 'Could not send PIN';
}

/**
 * @param {{ statusEl?: HTMLElement|null, forResend?: boolean }} [opts]
 */
async function requestLoginPin({ statusEl, forResend = false } = {}) {
  if (pinRequestInFlight) return null;
  pinRequestInFlight = true;
  const status = statusEl || (forResend ? $('#loginCodeStatus') : $('#loginStatus'));
  const submit = $('#loginSubmitBtn');
  const emailInput = $('#loginEmail');
  const email = (authPinEmail || emailInput?.value || '').trim();
  const name =
    authMode === 'signup' ? ($('#loginName').value.trim() || null) : null;
  const website = $('#loginWebsite')?.value || '';
  if (!forResend && submit) submit.disabled = true;
  try {
    if (!email) {
      if (status) status.textContent = 'Enter your email first.';
      return null;
    }
    if (emailInput && !emailInput.value.trim()) emailInput.value = email;
    if (status) status.textContent = forResend ? 'Resending PIN…' : 'Sending PIN…';

    // Resend from PIN step: park a fresh widget on a visible host (email step
    // fields stay hidden via too-auth-step--turnstile-only).
    if (forResend && authStep === 'pin') {
      prepareTurnstileForResend();
      destroyTurnstile();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }

    await mountTurnstile();
    const token = await waitForTurnstileToken();
    if (!token) {
      if (status) {
        status.textContent = `Complete the security check, then try again. ${TURNSTILE_EMULATION_HINT}`;
      }
      const btn = $('#turnstileRetryBtn');
      if (btn) btn.hidden = false;
      return null;
    }

    // Consume token for this request only; reset widget so it cannot be reused.
    turnstileToken = '';
    turnstileSolved = false;
    resetTurnstile();

    const data = await api('/api/auth/request-link', {
      method: 'POST',
      body: {
        email,
        name,
        turnstileToken: token,
        website,
      },
    });
    if (status) {
      status.textContent =
        data?.message || 'If that email can receive mail, a sign-in PIN is on the way.';
    }
    const retry = $('#turnstileRetryBtn');
    if (retry) retry.hidden = true;
    toast(forResend ? 'New PIN sent' : 'Check your email for a PIN');
    goAuthPinStep(email);
    // Prefer a 30s UI cooldown; honor a longer server cooldown when returned.
    const serverCd = Number(data?.cooldownSec) || 0;
    startResendCooldown(Math.max(30, serverCd || 30));
    return data;
  } catch (err) {
    const code = err?.data?.code || '';
    if (code === 'rate_email_min' || code === 'rate_ip_min') {
      const cd = Number(err?.data?.cooldownSec) || 30;
      startResendCooldown(cd);
    }
    throw err;
  } finally {
    clearTurnstileResendMount();
    syncAuthStepUi();
    pinRequestInFlight = false;
    if (!forResend && submit) submit.disabled = false;
  }
}

function prepareTurnstileForResend() {
  const emailStep = $('#authStepEmail');
  const slot = $('#turnstileSlot');
  if (emailStep) {
    emailStep.hidden = false;
    emailStep.classList.add('too-auth-step--turnstile-only');
  }
  if (slot) slot.hidden = false;
}

function clearTurnstileResendMount() {
  const emailStep = $('#authStepEmail');
  if (emailStep) emailStep.classList.remove('too-auth-step--turnstile-only');
}

function wireAuth() {
  wirePinInputs();
  authStep = 'email';
  applyAuthMode('login');
  syncAuthStepUi();

  $('#authModeToggle')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-auth-mode]');
    if (!btn || authStep !== 'email') return;
    applyAuthMode(btn.getAttribute('data-auth-mode'));
    // Mode switch must keep the same Turnstile widget + token — no remount.
  });

  $('#turnstileRetryBtn')?.addEventListener('click', () => {
    const btn = $('#turnstileRetryBtn');
    if (btn) btn.hidden = true;
    const status = $('#loginStatus');
    if (status) status.textContent = '';
    // Reset the existing widget; do not create a second one.
    if (turnstileWidgetId != null) {
      resetTurnstile();
    } else {
      mountTurnstile().catch(() => handleTurnstileClientError());
    }
  });

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginStatus');
    try {
      await requestLoginPin({ statusEl: status });
    } catch (err) {
      if (status) status.textContent = turnstileUiMessage(err);
      resetTurnstile();
      const code = err?.data?.code || '';
      if (code.startsWith('turnstile_')) {
        const btn = $('#turnstileRetryBtn');
        if (btn) btn.hidden = false;
      }
    }
  });

  $('#loginCodeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginCodeStatus');
    const email = (authPinEmail || $('#loginEmail')?.value || '').trim();
    const code = readPinValue();
    if (!email) {
      if (status) status.textContent = 'Enter the same email you used above.';
      return;
    }
    if (code.length !== 4) {
      if (status) status.textContent = 'Enter the 4-digit PIN from the email.';
      return;
    }
    if (status) status.textContent = 'Checking PIN…';
    const submit = $('#loginPinSubmit');
    if (submit) submit.disabled = true;
    try {
      await api('/api/auth/verify-code', {
        method: 'POST',
        body: { email, code },
      });
      authStep = 'email';
      authPinEmail = '';
      clearPinValue();
      stopResendCooldown();
      destroyTurnstile();
      await refreshUser();
      toast('Signed in — welcome');
      applyHomeMapView({ force: true });
      maybePromptHomePoint();
      if (!consumePendingAuthReturn()) setView('map');
    } catch (err) {
      const msg = err?.message || 'Could not verify PIN';
      const codeName = err?.data?.code || '';
      if (status) {
        if (codeName === 'pin_expired' || /expir/i.test(msg)) {
          status.textContent = 'That PIN expired — resend a new one.';
        } else if (codeName === 'pin_invalid' || /invalid|incorrect|wrong/i.test(msg)) {
          status.textContent = 'Wrong PIN — try again.';
        } else {
          status.textContent = msg;
        }
      }
      clearPinValue();
      focusPinField();
    } finally {
      if (submit) submit.disabled = false;
    }
  });

  $('#loginPinDifferentEmail')?.addEventListener('click', () => {
    goAuthEmailStep({ keepEmail: true });
  });

  $('#loginPinResend')?.addEventListener('click', async () => {
    const status = $('#loginCodeStatus');
    try {
      const data = await requestLoginPin({ statusEl: status, forResend: true });
      if (data && status) status.textContent = 'New PIN sent — check your email.';
    } catch (err) {
      if (status) status.textContent = turnstileUiMessage(err);
      resetTurnstile();
    }
  });

  wireDeleteAccount();
  wireAvatar();

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    authStep = 'email';
    authPinEmail = '';
    syncAuthUi();
    window.dispatchEvent(new CustomEvent('too:auth-changed', { detail: { user: null } }));
    toast('Signed out');
  });
}

function wireAvatar() {
  const take = $('#avatarTakeInput');
  const choose = $('#avatarChooseInput');
  const removeBtn = $('#avatarRemoveBtn');
  const status = $('#avatarStatus');

  async function handleFile(input) {
    const file = input.files?.[0];
    // Reset so choosing the same library photo again still fires change.
    input.value = '';
    if (!file) return;
    if (!state.user) {
      setView('account');
      return;
    }
    if (status) status.textContent = 'Cropping…';
    try {
      let cropped = await openAvatarCropper(file, {
        toast: (m) => {
          if (status) status.textContent = m;
          toast(m);
        },
      });
      if (!cropped) {
        if (status && status.textContent === 'Cropping…') status.textContent = '';
        return;
      }
      if (status) status.textContent = 'Uploading…';
      let data;
      try {
        const form = new FormData();
        form.append('file', cropped);
        data = await api('/api/avatar', { method: 'POST', body: form });
      } catch (err) {
        const tooLarge =
          err.status === 413 || err.data?.code === 'file_too_large';
        if (!tooLarge) throw err;
        if (status) status.textContent = 'Shrinking & retrying…';
        cropped = await shrinkAvatarFile(cropped);
        const form = new FormData();
        form.append('file', cropped);
        data = await api('/api/avatar', { method: 'POST', body: form });
      }
      if (state.user) {
        state.user.avatarUrl = data.avatarUrl;
        state.user.avatarUpdatedAt = data.avatarUpdatedAt;
      }
      syncAuthUi();
      if (status) status.textContent = 'Photo updated.';
      toast('Profile photo saved');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not update photo';
    }
  }

  take?.addEventListener('change', () => handleFile(take));
  choose?.addEventListener('change', () => handleFile(choose));

  removeBtn?.addEventListener('click', async () => {
    if (!state.user?.avatarUrl) return;
    if (!confirm('Remove your profile photo?')) return;
    if (status) status.textContent = 'Removing…';
    try {
      await api('/api/avatar', { method: 'DELETE' });
      if (state.user) {
        state.user.avatarUrl = null;
        state.user.avatarUpdatedAt = null;
      }
      syncAuthUi();
      if (status) status.textContent = 'Photo removed.';
      toast('Profile photo removed');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not remove photo';
    }
  });
}

async function geocodeTypedAddress({ force = false } = {}) {
  const input = $('#address');
  const status = $('#geoStatus');
  if (!input || !status) return null;
  const raw = input.value.trim();
  if (raw.length < 3) return null;

  const assumed = withAustinDefault(raw);
  if (assumed !== raw) {
    status.textContent = `Assuming Austin — searching “${assumed}”…`;
  } else {
    status.textContent = 'Looking up that address…';
  }

  const seq = ++state.addressGeocodeSeq;
  try {
    const data = await api(`/api/geocode?q=${encodeURIComponent(raw)}`);
    if (seq !== state.addressGeocodeSeq) return null;
    if (data?.lat == null || data?.lng == null) {
      status.textContent = assumed !== raw
        ? `No match for “${assumed}”. Try a fuller street address.`
        : 'No match for that address. Try adding a street number.';
      return null;
    }
    $('#lat').value = String(data.lat);
    $('#lng').value = String(data.lng);
    placeDraftPin(data.lat, data.lng);
    if (force && data.address && input.value.trim() === raw) {
      input.value = data.address;
    }
    status.textContent = isFarFromAustin(data.lat, data.lng)
      ? `Pinned${data.address ? ` at ${data.address}` : ''} — looks outside the Austin area.`
      : `Pinned${data.address ? ` near ${data.address}` : ' in Austin'}.`;
    return data;
  } catch (err) {
    if (seq !== state.addressGeocodeSeq) return null;
    status.textContent = err.message || 'Could not look up that address.';
    return null;
  }
}

function wireAddressGeocode() {
  const input = $('#address');
  if (!input) return;
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const raw = input.value.trim();
    if (raw.length < 3) return;
    const assumed = withAustinDefault(raw);
    if (assumed !== raw) {
      $('#geoStatus').textContent = `Will search as “${assumed}”`;
    }
    timer = setTimeout(() => {
      geocodeTypedAddress();
    }, 400);
  });
  input.addEventListener('change', () => {
    clearTimeout(timer);
    geocodeTypedAddress({ force: true });
  });
}

function wireSubmit() {
  $('#submitGateLogin')?.addEventListener('click', () => openAuthForReport('login'));
  $('#submitGateSignup')?.addEventListener('click', () => openAuthForReport('signup'));
  $('#useLocationBtn').addEventListener('click', useLocation);
  wireAddressGeocode();

  $('#photoInput').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    const room = Math.max(0, (state.limits.maxPhotosPerSpot || 4) - state.pendingPhotos.length);
    for (const file of files.slice(0, room)) {
      try {
        const compressed = await compressImage(file);
        state.pendingPhotos.push({
          file: compressed,
          previewUrl: URL.createObjectURL(compressed),
        });
      } catch (err) {
        toast(err.message || 'Could not process photo');
      }
    }
    if (files.length > room) {
      toast(`Max ${state.limits.maxPhotosPerSpot} photos per spot`);
    }
    renderPhotoPreviews();
  });

  $('#submitForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#submitStatus');
    const btn = $('#submitBtn');
    if (!state.user) {
      openAuthForReport('login');
      return;
    }
    if (!state.pendingPhotos.length) {
      status.textContent = 'Add at least one photo.';
      return;
    }

    try {
      btn.disabled = true;

      let latVal = $('#lat').value ? Number($('#lat').value) : null;
      let lngVal = $('#lng').value ? Number($('#lng').value) : null;
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) {
        status.textContent = 'Looking up address…';
        const geo = await geocodeTypedAddress({ force: true });
        latVal = geo?.lat ?? null;
        lngVal = geo?.lng ?? null;
        if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) {
          status.textContent = 'Could not place that address on the map. Check the street and try again.';
          return;
        }
      }

      if (
        isFarFromAustin(latVal, lngVal) &&
        !window.confirm(
          'This spot looks pretty far from Austin, TX. TreeOneOne is built for Austin — submit anyway?'
        )
      ) {
        status.textContent = 'Submission cancelled. Adjust the location if needed.';
        return;
      }

      // Soft duplicate check (~30 m) against cached map pins
      const near = (state.mapSpots || []).find((s) => {
        if (s.status !== 'needs_trimming' || s.lat == null || s.lng == null) return false;
        return haversineMeters(latVal, lngVal, Number(s.lat), Number(s.lng)) <= 30;
      });
      if (near) {
        const dist = Math.round(haversineMeters(latVal, lngVal, Number(near.lat), Number(near.lng)));
        const go = window.confirm(
          `Already reported about ${dist} m away (“${near.address || 'a spot'}”). View it instead?`
        );
        if (go) {
          status.textContent = '';
          await openSpot(near.id);
          return;
        }
      }

      status.textContent = 'Uploading photos…';
      const photoIds = [];
      for (const item of state.pendingPhotos) {
        photoIds.push(await uploadPhoto(item.file, 'before'));
      }
      status.textContent = 'Saving spot…';
      const created = await api('/api/spots', {
        method: 'POST',
        body: {
          address: withAustinDefault($('#address').value.trim()),
          description: $('#description').value.trim() || null,
          notifyOnTrim: Boolean($('#notifyOnTrim')?.checked),
          lat: latVal,
          lng: lngVal,
          photoIds,
        },
      });
      if (created?.warning) {
        toast(created.warning, 4200);
      }
      state.pendingPhotos.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      state.pendingPhotos = [];
      renderPhotoPreviews();
      $('#submitForm').reset();
      $('#lat').value = '';
      $('#lng').value = '';
      clearDraftPin();
      $('#geoStatus').textContent = 'Austin, TX — use your location or type a street address.';
      status.textContent = '';
      toast('Spot submitted — thank you!');
      await Promise.all([
        refreshSpots(),
        refreshMapLayersAfterMutation(),
        refreshUsage(),
        refreshAccountStats(),
      ]);
      setView('list');
    } catch (err) {
      status.textContent = err.message || 'Submit failed';
    } finally {
      btn.disabled = false;
    }
  });
}

function handleAuthQuery() {
  const params = new URLSearchParams(location.search);
  const auth = params.get('auth');
  if (!auth) return;
  const url = new URL(location.href);
  url.searchParams.delete('auth');
  history.replaceState(null, '', url.pathname + url.hash || '/');
  // Legacy magic-link landings — steer people to PIN entry.
  if (auth === 'signed-in' || auth === 'ok') {
    toast('You’re signed in');
    refreshUser().catch(() => {});
  } else if (auth === 'invalid' || auth === 'missing' || auth === 'error') {
    toast('Sign-in links aren’t used anymore — request a PIN on the Sign in screen.');
    setView('account');
  }
}

function reportHasUnsavedInput() {
  if (!state.reportSheetOpen) return false;
  const address = String($('#address')?.value || '').trim();
  const description = String($('#description')?.value || '').trim();
  const lat = String($('#lat')?.value || '').trim();
  const photos = Array.isArray(state.pendingPhotos) && state.pendingPhotos.length > 0;
  return Boolean(address || description || lat || photos);
}

function readDismissedUpdateVersion() {
  try {
    return localStorage.getItem(UPDATE_DISMISS_KEY) || '';
  } catch {
    return '';
  }
}

function writeDismissedUpdateVersion(version) {
  try {
    if (version) localStorage.setItem(UPDATE_DISMISS_KEY, version);
    else localStorage.removeItem(UPDATE_DISMISS_KEY);
  } catch {
    /* ignore */
  }
}

function stripRefreshQueryParam() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('too_refresh')) return;
    url.searchParams.delete('too_refresh');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    /* ignore */
  }
}

const updateUi = {
  registration: null,
  remoteVersion: null,
  waitingWorker: null,
  deferred: false,
  pollTimer: null,
  refreshing: false,
  wired: false,
};

function hideUpdateSnackbar() {
  const bar = $('#updateSnackbar');
  if (bar) bar.hidden = true;
}

function showUpdateSnackbar() {
  const bar = $('#updateSnackbar');
  if (!bar) return;
  bar.hidden = false;
}

function offerUpdate({ remoteVersion = null, waitingWorker = null } = {}) {
  if (remoteVersion) updateUi.remoteVersion = remoteVersion;
  if (waitingWorker) updateUi.waitingWorker = waitingWorker;

  const versionKey = updateUi.remoteVersion || updateUi.waitingWorker?.scriptURL || 'waiting';
  if (versionKey && versionKey === readDismissedUpdateVersion()) return;

  if (reportHasUnsavedInput()) {
    updateUi.deferred = true;
    return;
  }

  updateUi.deferred = false;
  showUpdateSnackbar();
}

function flushDeferredUpdateSnackbar() {
  if (!updateUi.deferred) return;
  if (reportHasUnsavedInput()) return;
  offerUpdate({
    remoteVersion: updateUi.remoteVersion,
    waitingWorker: updateUi.waitingWorker,
  });
}

function hardReloadForUpdate(version) {
  if (updateUi.refreshing) return;
  updateUi.refreshing = true;
  try {
    sessionStorage.setItem(UPDATE_RELOAD_GUARD, '1');
  } catch {
    /* ignore */
  }
  const url = new URL(location.href);
  url.searchParams.set('too_refresh', version || String(Date.now()));
  location.replace(url.pathname + url.search + url.hash);
}

function activateWaitingWorkerAndReload(worker) {
  if (updateUi.refreshing) return;
  updateUi.refreshing = true;
  try {
    sessionStorage.setItem(UPDATE_RELOAD_GUARD, '1');
  } catch {
    /* ignore */
  }
  const target = worker || updateUi.waitingWorker || updateUi.registration?.waiting;
  if (target) {
    target.postMessage({ type: 'too:skipWaiting' });
    // controllerchange handler reloads once; fallback if it never fires
    setTimeout(() => {
      if (updateUi.refreshing) location.reload();
    }, 2500);
    return;
  }
  hardReloadForUpdate(updateUi.remoteVersion);
}

async function fetchRemoteVersion() {
  const res = await fetch(`/version.json?t=${Date.now()}`, {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) return null;
  const data = await res.json();
  const version = typeof data?.version === 'string' ? data.version.trim() : '';
  return version || null;
}

async function checkForAppUpdate({ via = 'poll' } = {}) {
  void via;
  try {
    if (updateUi.registration) {
      try {
        await updateUi.registration.update();
      } catch {
        /* ignore update() failures (offline / unsupported) */
      }
      if (updateUi.registration.waiting) {
        offerUpdate({ waitingWorker: updateUi.registration.waiting });
      }
    }

    const remote = await fetchRemoteVersion();
    if (!remote) return;
    if (remote === APP_BUILD) {
      // Same build as this page — clear a stale dismiss for older builds only when equal
      return;
    }
    offerUpdate({ remoteVersion: remote });
  } catch {
    /* offline / parse errors — ignore */
  }
}

function wireUpdateSnackbarOnce() {
  if (updateUi.wired) return;
  updateUi.wired = true;

  $('#updateRefreshBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    hideUpdateSnackbar();
    activateWaitingWorkerAndReload(updateUi.waitingWorker);
  });

  $('#updateDismissBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    const key = updateUi.remoteVersion || updateUi.waitingWorker?.scriptURL || 'waiting';
    writeDismissedUpdateVersion(key);
    updateUi.deferred = false;
    hideUpdateSnackbar();
  });
}

function startUpdatePolling() {
  if (updateUi.pollTimer) return;
  updateUi.pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      checkForAppUpdate({ via: 'interval' });
    }
  }, UPDATE_POLL_MS);
}

function registerSw() {
  stripRefreshQueryParam();
  wireUpdateSnackbarOnce();

  try {
    if (sessionStorage.getItem(UPDATE_RELOAD_GUARD)) {
      sessionStorage.removeItem(UPDATE_RELOAD_GUARD);
      updateUi.refreshing = false;
    }
  } catch {
    /* ignore */
  }

  const onVisibleOrOnline = () => {
    if (document.visibilityState !== 'visible') return;
    checkForAppUpdate({ via: 'lifecycle' });
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') onVisibleOrOnline();
  });
  window.addEventListener('online', onVisibleOrOnline);

  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    if (!updateUi.refreshing) {
      // New controller without our Refresh tap — probe again; never force-reload mid-flow.
      checkForAppUpdate({ via: 'controllerchange' });
      return;
    }
    location.reload();
  });

  // boot() awaits network before registerSw(), so `load` often already fired.
  const start = async () => {
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        updateUi.registration = reg;
        if (reg.waiting) offerUpdate({ waitingWorker: reg.waiting });
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              offerUpdate({ waitingWorker: reg.waiting || installing });
            }
          });
        });
      } catch (err) {
        console.warn('SW registration failed', err);
      }
    }
    await checkForAppUpdate({ via: 'load' });
    startUpdatePolling();
  };

  if (document.readyState === 'complete') {
    start();
  } else {
    window.addEventListener('load', () => {
      start();
    });
  }
}

async function boot() {
  leaderboard = createLeaderboardController({ api, toast, state, $, $$ });
  leaderboard.wire();

  // Re-apply from preference (default Light); wire Appearance settings.
  setPreference(getPreference(), { persist: false });
  initAppearanceSettings({ onPersist: saveThemePreference });

  wireNav();
  wireListFilters();
  wireYouPanels();
  wireAuth();
  wireHomePoint();
  wireSubmit();
  handleSpotRouting();
  wireReportSheet();
  window.addEventListener('popstate', () => {
    if (state.reportSheetOpen) {
      closeReportSheet({ fromPopstate: true });
      return;
    }
    const hash = (location.hash || '').replace(/^#/, '').split('?')[0];
    if (hash === 'report' || hash === 'submit') {
      openReportSheet({ pushHistory: false });
      return;
    }
    const loc = parseLeaderboardLocation();
    if (loc.active) {
      state.leaderboardPeriod = loc.period || 'all';
      setView('leaderboard', { updateUrl: false });
    }
  });
  initInstallCta({
    toast,
    api,
    getUser: () => state.user,
  });
  window.addEventListener('too:user-patch', (e) => {
    const next = e.detail?.user;
    if (!next) return;
    state.user = { ...(state.user || {}), ...next };
  });
  notificationsCtl = initNotifications({ api, toast, $, state });
  await ensureMapConfig();
  initMap();
  registerSw();
  handleAuthQuery();

  const lbLoc = parseLeaderboardLocation();
  const deepSpotId = parseSpotIdFromLocation();
  let initial = (location.hash || '#map').replace(/^#/, '').split('?')[0].split('&')[0];
  if (lbLoc.active) {
    initial = 'leaderboard';
    state.leaderboardPeriod = lbLoc.period || 'all';
  }
  const openReportOnBoot = initial === 'report' || initial === 'submit';
  if (openReportOnBoot) initial = 'map';
  const allowed = ['map', 'list', 'leaderboard', 'account', 'admin'];
  setView(allowed.includes(initial) ? initial : 'map', {
    updateUrl: !deepSpotId && !lbLoc.active && !openReportOnBoot,
  });
  if (openReportOnBoot && !deepSpotId) {
    openReportSheet({ pushHistory: false });
    history.replaceState({ reportSheet: true }, '', '#report');
  }

  try {
    await refreshUser();
  } catch {
    state.user = null;
    syncAuthUi();
    window.dispatchEvent(new CustomEvent('too:auth-changed', { detail: { user: null } }));
  }

  const deepSpotPending = Boolean(parseSpotIdFromLocation());
  if (!deepSpotPending) {
    applyHomeMapView();
  } else {
    state.homeViewApplied = true;
  }
  syncOwnerHomeCircle();
  maybePromptHomePoint();

  if (state.user?.role === 'admin' || state.user?.role === 'super_admin') {
    await ensureAdmin();
  }

  try {
    await Promise.all([
      refreshSpots(),
      refreshMapSpots(),
      refreshMapSpotCityCounts(),
      refreshUsage(),
      leaderboard.refreshChampions().then(() => syncAccountBadges()),
    ]);
  } catch (err) {
    console.error(err);
    reportClientError(err);
    toast(navigator.onLine === false ? 'Offline — showing what we can' : 'Could not load spots');
  }

  if (lbLoc.active || initial === 'leaderboard') {
    await leaderboard.refresh({ period: state.leaderboardPeriod || 'all' });
  }

  await notificationsCtl.refresh();
  await refreshUserCoordsIfGranted();

  handleNotificationDeepLink({ openSpot, setView, toast, parseSpotIdFromLocation });

  if (deepSpotId) {
    try {
      await openSpot(deepSpotId, { pushUrl: false });
      history.replaceState({ spotId: deepSpotId }, '', spotPath(deepSpotId));
    } catch {
      toast('Could not open that spot');
      history.replaceState(null, '', '/#map');
    }
  }

  if (initial === 'admin' && admin?.isAdminUser?.(state.user) && !deepSpotId) {
    setView('admin');
  }
}

boot();
