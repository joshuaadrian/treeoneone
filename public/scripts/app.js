import { AUSTIN, distanceKm, isFarFromAustin, withAustinDefault } from './austin.js';
import { initialsFromUser, openAvatarCropper } from './avatar.js';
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

const formatDate = formatCentral;

const prefersReducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Start map payload fetch ASAP (parallel with module graph). */
const earlyMapSpotsPromise = fetch('/api/spots?fields=map&status=needs_trimming', {
  credentials: 'same-origin',
})
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null);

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

window.addEventListener('error', (e) => reportClientError(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportClientError(e.reason));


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
  mapFilter: 'needs_trimming',
  pendingPhotos: [],
  trimPhoto: null,
  activeSpotId: null,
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
};

let admin;
let leaderboard;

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
  if (name === 'account') {
    mountTurnstile().catch(() => {});
  }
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
    tab.classList.toggle('is-active', tab.dataset.nav === name);
  });
  $$('.too-desk-nav__link').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.nav === name);
  });
  if (name === 'map' && state.map) {
    setTimeout(() => state.map.invalidateSize(), 80);
  }
  if (name === 'submit') {
    syncSubmitGate();
    ensureSubmitMap();
    setTimeout(() => state.submitMap?.invalidateSize(), 50);
    refreshGeoPermissionHint();
  }
  if (name === 'admin') admin?.onEnterAdmin();
  if (name === 'leaderboard') {
    leaderboard?.refresh({ period: state.leaderboardPeriod || 'all' });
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

function renderAuthChip() {
  const chip = $('#authChip');
  if (!chip) return;
  const user = state.user;
  if (!user) {
    chip.classList.remove('is-signed-in', 'too-chip--avatar');
    chip.textContent = 'Sign in';
    chip.setAttribute('aria-label', 'Sign in');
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

function syncAuthUi() {

  const signedOut = $('#accountSignedOut');
  const signedIn = $('#accountSignedIn');
  if (state.user) {
    renderAuthChip();
    signedOut.hidden = true;
    signedIn.hidden = false;
    $('#accountEmail').textContent = state.user.email;
    $('#accountTitle').textContent = 'You’re in';
    $('#accountLede').textContent =
      'Submit Austin spots, mark them trimmed, keep faces branch-free.';
    hideLoginCodePanel();
    syncAvatarPanel();
    syncAccountBadges();
  } else {
    renderAuthChip();
    signedOut.hidden = false;
    signedIn.hidden = true;
    $('#accountTitle').textContent = 'Sign in';
    $('#accountLede').textContent =
      'We’ll email a magic link and a 6-digit code. On iPhone, use the code (or open the link then switch back) so the home-screen app can sign in.';
  }
  syncSubmitGate();
  const deletePanel = $('#deleteAccountPanel');
  if (deletePanel) deletePanel.hidden = !state.user;
  const usagePanel = $('#usagePanel');
  if (usagePanel) {
    usagePanel.hidden = !(state.user && state.user.role === 'super_admin');
  }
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
  // Refresh notification panel when auth changes
  window.dispatchEvent(new CustomEvent('too:auth'));
}

function syncSubmitGate() {
  const loggedIn = Boolean(state.user);
  $('#submitGate').hidden = loggedIn;
  $('#submitForm').hidden = !loggedIn;
}

async function refreshUser() {
  const { user } = await api('/api/auth/me');
  state.user = user;
  syncAuthUi();
}

function canViewUsage() {
  return Boolean(
    state.user && (state.user.role === 'admin' || state.user.role === 'super_admin')
  );
}

async function refreshUsage() {
  if (!canViewUsage()) {
    state.usage = null;
    const panel = $('#usagePanel');
    if (panel) panel.hidden = true;
    return;
  }
  try {
    state.usage = await api('/api/usage');
    if (state.usage.limits) {
      state.limits.maxPhotosPerSpot = state.usage.limits.maxPhotosPerSpot;
      state.limits.maxUploadBytes = state.usage.limits.maxUploadBytes;
    }
    renderUsage();
  } catch {
    /* non-fatal */
  }
}

function renderUsage() {
  const u = state.usage;
  if (!u?.storage) return;
  const panel = $('#usagePanel');
  if (panel) panel.hidden = state.user?.role !== 'super_admin';
  const bar = $('#usageBar');
  const pct = Math.min(100, u.storage.percent || 0);
  if (bar) bar.style.width = `${pct}%`;
  const storage = $('#usageStorage');
  if (storage) {
    storage.textContent = `Storage: ${u.storage.usedLabel} / ${u.storage.capLabel} (${pct}%)`;
  }
  const ops = $('#usageOps');
  if (ops) {
    if (u.ops) {
      ops.textContent = `${u.ops.yearMonth} ops — writes ${u.ops.classA.used}/${u.ops.classA.cap}, reads ${u.ops.classB.used}/${u.ops.classB.cap}`;
    } else {
      ops.textContent = u.uploadsOpen
        ? 'Uploads open.'
        : 'Uploads paused to protect the free tier.';
    }
  }
  const emailEl = $('#usageEmail');
  if (emailEl && u.email) {
    emailEl.textContent = `Email today (CT ${u.email.day}): ${u.email.used}/${u.email.cap} (last ${u.email.authReserve} reserved for sign-in)`;
  }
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

  const data = await api(`/api/spots?${params}`);
  state.page = data.page || state.page;
  state.spots = append ? state.spots.concat(data.spots) : data.spots;
  renderList();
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
  renderMapMarkers();
  renderMapSidebar();
}

function filteredSpots() {
  return state.spots;
}

function renderList() {
  const list = $('#spotList');
  const empty = $('#listEmpty');
  const spots = filteredSpots();
  const total = state.page.total ?? spots.length;
  $('#spotCount').textContent = String(total);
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
    btn.innerHTML = `
      <div>
        <div class="too-spot__meta">${formatDate(spot.createdAt)}</div>
        <div class="too-spot__address">${escapeHtml(spot.address)}</div>
        ${spot.description ? `<div class="too-spot__desc">${escapeHtml(spot.description)}</div>` : ''}
      </div>
      <span class="too-spot__status ${spot.status === 'trimmed' ? 'is-trimmed' : ''}">
        ${spot.status === 'trimmed' ? 'Trimmed' : 'Needs trim'}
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

function pinIcon(status) {
  return L.divIcon({
    className: '',
    html: `<div class="too-pin too-pin--${status === 'trimmed' ? 'trimmed' : 'needs'}"></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -24],
  });
}

function addMapLegend(map) {
  const Legend = L.Control.extend({
    // Top-left stays clear of zoom, attribution, A2HS banner, and tab bar
    options: { position: 'topleft' },
    onAdd() {
      const el = L.DomUtil.create('div', 'too-map__legend');
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML =
        '<span class="legend legend--needs">Needs trimming</span>' +
        '<span class="legend legend--trimmed">Trimmed</span>';
      // Never capture map drags / taps
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
      return el;
    },
  });
  return new Legend().addTo(map);
}

function initMap() {
  const reduced = prefersReducedMotion();
  const saved = readSavedMapView();
  // Start near final zoom to avoid loading a second tile pyramid (LCP).
  const start = saved || { lat: AUSTIN.lat, lng: AUSTIN.lng, zoom: 14 };

  state.map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
    zoomAnimation: !reduced,
    fadeAnimation: !reduced,
    markerZoomAnimation: !reduced,
  }).setView([start.lat, start.lng], start.zoom, { animate: false });

  L.control.zoom({ position: 'bottomright' }).addTo(state.map);
  addMapLegend(state.map);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(state.map);

  state.markers = L.layerGroup().addTo(state.map);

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
    });
    marker.bindPopup(
      `<strong>${escapeHtml(spot.address || 'Spot')}</strong><br>${statusLabel}`
    );
    marker.on('click', () => {
      highlightMapSidebarItem(spot.id);
      openSpot(spot.id);
    });
    state.markers.addLayer(marker);
    state.markerById.set(spot.id, marker);
    bounds.push([spot.lat, spot.lng]);
  }

  // If user already has a saved view, don't jump zoom (avoids second tile set).
  if (saved) return;

  if (bounds.length > 1) {
    state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15, animate: !reduced });
  } else if (bounds.length === 1) {
    state.map.setView(bounds[0], 15, { animate: !reduced });
  }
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
      <div>
        <div class="too-spot__meta">${formatDate(spot.createdAt)}</div>
        <div class="too-spot__address">${escapeHtml(spot.address)}</div>
      </div>
      <span class="too-spot__status ${spot.status === 'trimmed' ? 'is-trimmed' : ''}">
        ${spot.status === 'trimmed' ? 'Trimmed' : 'Needs trim'}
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
  if (marker && state.map) {
    const ll = marker.getLatLng();
    state.map.setView(ll, Math.max(state.map.getZoom(), 15), { animate: true });
    marker.openPopup();
  } else if (spot?.lat != null && spot?.lng != null && state.map) {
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
    attributionControl: false,
    dragging: !window.matchMedia('(pointer: coarse)').matches,
    scrollWheelZoom: false,
  }).setView([spot.lat, spot.lng], 16);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
  }).addTo(map);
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
        <input type="file" id="trimPhotoInput" accept="image/*" capture="environment">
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
      await Promise.all([refreshSpots(), refreshMapSpots()]);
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
      await Promise.all([refreshSpots(), refreshMapSpots(), refreshUsage()]);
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
      await Promise.all([refreshSpots(), refreshMapSpots()]);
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
      await Promise.all([refreshSpots(), refreshMapSpots(), refreshUsage()]);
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
    await Promise.all([refreshSpots(), refreshMapSpots(), refreshUsage()]);
  } catch (err) {
    if (status) status.textContent = err.message || 'Could not mark trimmed';
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function compressImage(file, { maxDim = 1600, quality = 0.75 } = {}) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image');
  }
  const targetBytes = Math.min(state.limits.maxUploadBytes || 600 * 1024, 500 * 1024);
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Compression failed'))),
      'image/jpeg',
      quality
    );
  });

  // Aggressively re-encode until under target (typical phone photos → few hundred KB).
  if (blob.size > targetBytes && (maxDim > 900 || quality > 0.5)) {
    return compressImage(new File([blob], 'photo.jpg', { type: 'image/jpeg' }), {
      maxDim: Math.round(maxDim * 0.85),
      quality: Math.max(0.5, quality - 0.08),
    });
  }

  if (blob.size > (state.limits.maxUploadBytes || 600 * 1024)) {
    throw new Error('Could not compress photo small enough — try a simpler shot.');
  }

  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
}

async function uploadPhoto(file, kind) {
  const form = new FormData();
  form.append('file', file);
  form.append('kind', kind);
  const { photo } = await api('/api/photos/upload', { method: 'POST', body: form });
  return photo.id;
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
  if (state.submitMap) return state.submitMap;
  state.submitMap = L.map(el, {
    zoomControl: false,
    attributionControl: false,
  }).setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
  }).addTo(state.submitMap);
  requestAnimationFrame(() => state.submitMap?.invalidateSize());
  return state.submitMap;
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
      setView(nav.dataset.nav);
    }
    if (e.target.closest('[data-close-sheet]')) {
      closeSheet();
    }
  });
}

function wireListFilters() {
  $$('#view-list .too-filter[data-filter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      $$('#view-list .too-filter[data-filter]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.filter = btn.dataset.filter;
      await refreshSpots();
    });
  });

  $$('[data-map-filter]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      $$('[data-map-filter]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.mapFilter = btn.dataset.mapFilter;
      await refreshMapSpots();
    });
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

const PENDING_LOGIN_KEY = 'too_pending_login';

function readPendingLogin() {
  try {
    const raw = sessionStorage.getItem(PENDING_LOGIN_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.id || !data?.expiresAt) return null;
    if ((parseUtc(data.expiresAt)?.getTime() || 0) <= Date.now()) {
      sessionStorage.removeItem(PENDING_LOGIN_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function writePendingLogin(pendingId, expiresAt, email, confirmCode) {
  try {
    sessionStorage.setItem(
      PENDING_LOGIN_KEY,
      JSON.stringify({
        id: pendingId,
        expiresAt,
        email: email || null,
        confirmCode: confirmCode || null,
      })
    );
  } catch {
    /* private mode */
  }
}

function clearPendingLogin() {
  try {
    sessionStorage.removeItem(PENDING_LOGIN_KEY);
  } catch {
    /* ignore */
  }
}

function showLoginConfirmCode(confirmCode) {
  const box = $('#loginConfirmBox');
  const digits = $('#loginConfirmCode');
  if (!box || !digits) return;
  if (confirmCode) {
    digits.textContent = String(confirmCode);
    box.hidden = false;
  } else {
    digits.textContent = '••';
    box.hidden = true;
  }
}

function showLoginCodePanel(email, confirmCode) {
  const panel = $('#loginCodePanel');
  if (!panel) return;
  panel.hidden = false;
  if (email) {
    const emailInput = $('#loginEmail');
    if (emailInput && !emailInput.value.trim()) emailInput.value = email;
  }
  const pending = readPendingLogin();
  showLoginConfirmCode(confirmCode || pending?.confirmCode || null);
  const handoff = $('#loginHandoffStatus');
  if (handoff) {
    handoff.hidden = false;
    handoff.textContent =
      'Waiting for you to open the email link and enter the number above… or type the 6-digit code below.';
  }
}

function hideLoginCodePanel() {
  const panel = $('#loginCodePanel');
  if (panel) panel.hidden = true;
  const handoff = $('#loginHandoffStatus');
  if (handoff) {
    handoff.hidden = true;
    handoff.textContent = '';
  }
  showLoginConfirmCode(null);
}

let pendingPollTimer = null;

function stopPendingLoginPoll() {
  if (pendingPollTimer) {
    clearTimeout(pendingPollTimer);
    pendingPollTimer = null;
  }
}

async function onPendingLoginApproved() {
  stopPendingLoginPoll();
  clearPendingLogin();
  hideLoginCodePanel();
  try {
    await refreshUser();
  } catch {
    /* ignore */
  }
  toast('Signed in — welcome');
  setView('map');
}

let pendingPollAttempt = 0;
const PENDING_POLL_STARTED_KEY = 'too:pendingPollStarted';

function nextPollDelayMs() {
  // 3s → 10s → 30s backoff; stop after 5 minutes wall clock
  if (pendingPollAttempt <= 1) return 3000;
  if (pendingPollAttempt === 2) return 10000;
  return 30000;
}

function schedulePendingLoginPoll(delayMs) {
  stopPendingLoginPoll();
  const delay = delayMs == null ? nextPollDelayMs() : delayMs;
  pendingPollTimer = setTimeout(() => {
    pollPendingLoginOnce().catch(() => {});
  }, delay);
}

async function pollPendingLoginOnce() {
  const pending = readPendingLogin();
  if (!pending?.id) {
    stopPendingLoginPoll();
    return;
  }
  if (document.visibilityState === 'hidden') {
    schedulePendingLoginPoll(10000);
    return;
  }
  let started = Number(sessionStorage.getItem(PENDING_POLL_STARTED_KEY) || 0);
  if (!started) {
    started = Date.now();
    sessionStorage.setItem(PENDING_POLL_STARTED_KEY, String(started));
  }
  if (Date.now() - started > 5 * 60 * 1000) {
    stopPendingLoginPoll();
    const handoff = $('#loginHandoffStatus');
    if (handoff) {
      handoff.hidden = false;
      handoff.textContent = 'Still waiting — open the email link, or enter the 6-digit code. Polling paused to save resources.';
    }
    return;
  }
  if ((parseUtc(pending.expiresAt)?.getTime() || 0) <= Date.now()) {
    clearPendingLogin();
    stopPendingLoginPoll();
    sessionStorage.removeItem(PENDING_POLL_STARTED_KEY);
    const handoff = $('#loginHandoffStatus');
    if (handoff) {
      handoff.hidden = false;
      handoff.textContent = 'That sign-in email expired. Request a new link.';
    }
    return;
  }

  pendingPollAttempt += 1;
  try {
    const data = await api(`/api/auth/poll?id=${encodeURIComponent(pending.id)}`);
    if (data.status === 'approved') {
      sessionStorage.removeItem(PENDING_POLL_STARTED_KEY);
      await onPendingLoginApproved();
      return;
    }
    if (data.status === 'claimed') {
      clearPendingLogin();
      stopPendingLoginPoll();
      sessionStorage.removeItem(PENDING_POLL_STARTED_KEY);
      if (!state.user) {
        try {
          await refreshUser();
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (data.status === 'expired' || data.status === 'not_found' || data.status === 'invalid') {
      clearPendingLogin();
      stopPendingLoginPoll();
      sessionStorage.removeItem(PENDING_POLL_STARTED_KEY);
      const handoff = $('#loginHandoffStatus');
      if (handoff) {
        handoff.hidden = false;
        handoff.textContent = 'Sign-in expired. Request a new link or enter a fresh code.';
      }
      return;
    }
  } catch (err) {
    console.warn('pending login poll', err);
  }
  schedulePendingLoginPoll();
}

function startPendingLoginPoll() {
  const pending = readPendingLogin();
  if (!pending?.id) return;
  pendingPollAttempt = 0;
  sessionStorage.setItem(PENDING_POLL_STARTED_KEY, String(Date.now()));
  showLoginCodePanel(pending.email);
  schedulePendingLoginPoll(1200);
}

let turnstileWidgetId = null;
let turnstileScriptPromise = null;

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Turnstile failed to load'));
    document.head.appendChild(s);
  });
  return turnstileScriptPromise;
}

async function mountTurnstile() {
  const host = $('#turnstileHost');
  if (!host || turnstileWidgetId != null) return;
  const sitekey =
    window.__TURNSTILE_SITE_KEY ||
    document.querySelector('meta[name="turnstile-sitekey"]')?.content ||
    '0x4AAAAAAGtGwachHxxw8qly';
  try {
    await loadTurnstileScript();
  } catch (err) {
    console.warn(err);
    return;
  }
  if (!window.turnstile || turnstileWidgetId != null) return;
  turnstileWidgetId = window.turnstile.render(host, {
    sitekey,
    theme: 'light',
    size: 'flexible',
    appearance: 'interaction-only',
  });
}

function getTurnstileToken() {
  if (turnstileWidgetId == null || !window.turnstile) return '';
  try {
    return window.turnstile.getResponse(turnstileWidgetId) || '';
  } catch {
    return '';
  }
}

function resetTurnstile() {
  if (turnstileWidgetId == null || !window.turnstile) return;
  try {
    window.turnstile.reset(turnstileWidgetId);
  } catch {
    /* ignore */
  }
}

function wireAuth() {
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginStatus');
    const email = $('#loginEmail').value.trim();
    const name = $('#loginName').value.trim();
    status.textContent = 'Sending link…';
    stopPendingLoginPoll();
    try {
      await mountTurnstile();
      let token = getTurnstileToken();
      if (!token && window.turnstile && turnstileWidgetId != null) {
        // Give managed widget a moment if still solving
        await new Promise((r) => setTimeout(r, 400));
        token = getTurnstileToken();
      }
      const data = await api('/api/auth/request-link', {
        method: 'POST',
        body: { email, name: name || null, turnstileToken: token },
      });
      status.textContent =
        'Check your email — open the link and enter the 2-digit number below, or type the 6-digit code.';
      toast('Magic link sent');
      if (data?.pendingId && data?.expiresAt) {
        writePendingLogin(data.pendingId, data.expiresAt, email, data.confirmCode);
        showLoginCodePanel(email, data.confirmCode);
        startPendingLoginPoll();
      } else {
        showLoginCodePanel(email, data?.confirmCode);
      }
      $('#loginCode')?.focus();
    } catch (err) {
      status.textContent = err.message || 'Could not send link';
      resetTurnstile();
    }
  });

  $('#loginCodeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginCodeStatus');
    const email = $('#loginEmail').value.trim();
    const code = ($('#loginCode').value || '').replace(/\D/g, '').slice(0, 6);
    if (!email) {
      if (status) status.textContent = 'Enter the same email you used above.';
      return;
    }
    if (code.length !== 6) {
      if (status) status.textContent = 'Enter the 6-digit code from the email.';
      return;
    }
    if (status) status.textContent = 'Checking code…';
    try {
      await api('/api/auth/verify-code', {
        method: 'POST',
        body: { email, code },
      });
      stopPendingLoginPoll();
      clearPendingLogin();
      hideLoginCodePanel();
      await refreshUser();
      toast('Signed in — welcome');
      setView('map');
    } catch (err) {
      if (status) status.textContent = err.message || 'Could not verify code';
    }
  });

  $('#loginCode')?.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && readPendingLogin()) {
      pollPendingLoginOnce().catch(() => {});
    }
  });

  wireDeleteAccount();
  wireAvatar();

  $('#logoutBtn').addEventListener('click', async () => {
    stopPendingLoginPoll();
    clearPendingLogin();
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    syncAuthUi();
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
    input.value = '';
    if (!file) return;
    if (!state.user) {
      setView('account');
      return;
    }
    if (status) status.textContent = 'Cropping…';
    try {
      const cropped = await openAvatarCropper(file, { toast });
      if (!cropped) {
        if (status) status.textContent = '';
        return;
      }
      if (status) status.textContent = 'Uploading…';
      const form = new FormData();
      form.append('file', cropped);
      const data = await api('/api/avatar', { method: 'POST', body: form });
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
      setView('account');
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
      await Promise.all([refreshSpots(), refreshMapSpots(), refreshUsage()]);
      setView('list');
    } catch (err) {
      status.textContent = err.message || 'Submit failed';
    } finally {
      btn.disabled = false;
    }
  });
}

function openAuthHandoffSheet() {
  const sheet = $('#authHandoffSheet');
  if (!sheet) return;
  sheet.hidden = false;
  sheet.querySelector('.too-modal__panel')?.focus?.();
  // Never show A2HS on the magic-link landing
  window.dispatchEvent(new CustomEvent('too:auth-landing', { detail: { active: true } }));
}

function closeAuthHandoffSheet() {
  const sheet = $('#authHandoffSheet');
  if (sheet) sheet.hidden = true;
  window.dispatchEvent(new CustomEvent('too:auth-landing', { detail: { active: false } }));
}

function wireAuthHandoffSheet() {
  const sheet = $('#authHandoffSheet');
  if (!sheet) return;
  sheet.querySelectorAll('[data-close-auth-handoff]').forEach((el) => {
    el.addEventListener('click', () => {
      closeAuthHandoffSheet();
      const nav = el.dataset.nav;
      if (nav) setView(nav);
    });
  });
}

function handleAuthQuery() {
  const params = new URLSearchParams(location.search);
  const auth = params.get('auth');
  if (!auth) return;
  const url = new URL(location.href);
  url.searchParams.delete('auth');
  history.replaceState(null, '', url.pathname + url.hash || '/');
  if (auth === 'signed-in' || auth === 'ok') {
    openAuthHandoffSheet();
    toast('Signed in — welcome');
    refreshUser().catch(() => {});
  } else if (auth === 'invalid') toast('That sign-in link is invalid or expired');
  else if (auth === 'missing') toast('Missing sign-in token');
  else if (auth === 'error') toast('Sign-in failed');
}

function registerSw() {
  if (!('serviceWorker' in navigator)) return;

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });

  function showUpdateBar(worker) {
    const bar = $('#swUpdateBar');
    const btn = $('#swUpdateBtn');
    if (!bar || !btn) return;
    bar.hidden = false;
    btn.onclick = () => {
      worker?.postMessage?.({ type: 'too:skipWaiting' });
      // If already waiting was claimed somehow, just reload
      if (!worker) location.reload();
    };
  }

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      if (reg.waiting) showUpdateBar(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBar(reg.waiting || installing);
          }
        });
      });
    } catch (err) {
      console.warn('SW registration failed', err);
    }
  });
}

async function boot() {
  leaderboard = createLeaderboardController({ api, toast, state, $, $$ });
  leaderboard.wire();

  wireNav();
  wireListFilters();
  wireAuth();
  wireAuthHandoffSheet();
  wireSubmit();
  handleSpotRouting();
  window.addEventListener('popstate', () => {
    const loc = parseLeaderboardLocation();
    if (loc.active) {
      state.leaderboardPeriod = loc.period || 'all';
      setView('leaderboard', { updateUrl: false });
    }
  });
  initInstallCta({ toast });
  const notifications = initNotifications({ api, toast, $, state });
  initMap();
  registerSw();
  handleAuthQuery();
  startPendingLoginPoll();

  const lbLoc = parseLeaderboardLocation();
  const deepSpotId = parseSpotIdFromLocation();
  let initial = (location.hash || '#map').replace(/^#/, '').split('?')[0].split('&')[0];
  if (lbLoc.active) {
    initial = 'leaderboard';
    state.leaderboardPeriod = lbLoc.period || 'all';
  }
  const allowed = ['map', 'list', 'leaderboard', 'submit', 'account', 'admin'];
  setView(allowed.includes(initial) ? initial : 'map', {
    updateUrl: !deepSpotId && !lbLoc.active,
  });

  try {
    await refreshUser();
  } catch {
    state.user = null;
    syncAuthUi();
  }

  if (state.user?.role === 'admin' || state.user?.role === 'super_admin') {
    await ensureAdmin();
  }

  try {
    await Promise.all([
      refreshSpots(),
      refreshMapSpots(),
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

  await notifications.refresh();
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
