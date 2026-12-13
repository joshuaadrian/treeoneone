import { createAdminController } from './admin.js';
import { AUSTIN, isFarFromAustin } from './austin.js';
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
  mapFilter: 'needs_trimming',
  pendingPhotos: [],
  trimPhoto: null,
  activeSpotId: null,
  page: { limit: 50, offset: 0, total: 0, hasMore: false },
  limits: { maxPhotosPerSpot: 4, maxUploadBytes: 600 * 1024 },
  usage: null,
};

let admin;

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

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function setView(name) {
  if (name === 'admin' && admin && !admin.isAdminUser(state.user)) {
    name = 'account';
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
  history.replaceState(null, '', `#${name}`);
  // Keep A2HS banner in sync with the active view (map/list only)
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

function syncAuthUi() {
  const chip = $('#authChip');
  const signedOut = $('#accountSignedOut');
  const signedIn = $('#accountSignedIn');
  if (state.user) {
    chip.textContent = state.user.name || state.user.email.split('@')[0];
    chip.classList.add('is-signed-in');
    signedOut.hidden = true;
    signedIn.hidden = false;
    $('#accountEmail').textContent = state.user.email;
    $('#accountTitle').textContent = 'You’re in';
    $('#accountLede').textContent =
      'Submit Austin spots, mark them trimmed, keep faces branch-free.';
  } else {
    chip.textContent = 'Sign in';
    chip.classList.remove('is-signed-in');
    signedOut.hidden = false;
    signedIn.hidden = true;
    $('#accountTitle').textContent = 'Sign in';
    $('#accountLede').textContent =
      'We’ll email you a magic link. No passwords to forget under a pile of leaves.';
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
  admin?.syncAdminVisibility();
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
    emailEl.textContent = `Email today (UTC ${u.email.day}): ${u.email.used}/${u.email.cap} (last ${u.email.authReserve} reserved for sign-in)`;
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
  const { spots } = await api(`/api/spots?${params}`);
  state.mapSpots = spots;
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
  state.map = L.map('map', {
    zoomControl: false,
    attributionControl: true,
  }).setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);

  L.control.zoom({ position: 'bottomright' }).addTo(state.map);
  addMapLegend(state.map);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  }).addTo(state.map);

  state.markers = L.layerGroup().addTo(state.map);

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

  for (const spot of state.mapSpots) {
    if (spot.lat == null || spot.lng == null) continue;
    const marker = L.marker([spot.lat, spot.lng], { icon: pinIcon(spot.status) });
    marker.bindPopup(
      `<strong>${escapeHtml(spot.address || 'Spot')}</strong><br>${
        spot.status === 'trimmed' ? 'Trimmed' : 'Needs trimming'
      }`
    );
    marker.on('click', () => {
      highlightMapSidebarItem(spot.id);
      openSpot(spot.id);
    });
    state.markers.addLayer(marker);
    state.markerById.set(spot.id, marker);
    bounds.push([spot.lat, spot.lng]);
  }

  if (bounds.length > 1) {
    state.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
  } else if (bounds.length === 1) {
    state.map.setView(bounds[0], 15);
  } else {
    state.map.setView([AUSTIN.lat, AUSTIN.lng], AUSTIN.zoom);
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

async function openSpot(id) {
  state.activeSpotId = id;
  const { spot } = await api(`/api/spots/${id}`);
  const sheet = $('#spotSheet');
  const body = $('#spotSheetBody');
  $('#spotSheetTitle').textContent = spot.address;

  const photos = (spot.photos || [])
    .map(
      (p) =>
        `<figure><img src="${p.url}" alt="${p.kind} photo"><figcaption class="too-hint">${p.kind}</figcaption></figure>`
    )
    .join('');

  const trimBlock =
    spot.status === 'needs_trimming'
      ? state.user
        ? `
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
      `
        : `<div class="too-gate"><p>Sign in to mark this spot trimmed.</p><button type="button" class="too-btn too-btn--primary" data-nav="account" data-close-sheet>Sign in</button></div>`
      : `<p class="too-hint">Trimmed ${formatDate(spot.trimmedAt)}${
          spot.trimmedBy?.name || spot.trimmedBy?.email
            ? ` by ${escapeHtml(spot.trimmedBy.name || spot.trimmedBy.email)}`
            : ''
        }</p>`;

  body.innerHTML = `
    <div class="too-spot-detail">
      <p class="too-spot__meta">${formatDate(spot.createdAt)} · ${
        spot.status === 'trimmed' ? 'Trimmed' : 'Needs trimming'
      }</p>
      ${spot.description ? `<p>${escapeHtml(spot.description)}</p>` : ''}
      <div class="too-spot-detail__photos">${photos || '<p class="too-hint">No photos</p>'}</div>
      ${trimBlock}
    </div>
  `;

  sheet.hidden = false;
  state.trimPhoto = null;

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

  const trimBtn = $('#trimBtn');
  if (trimBtn) {
    trimBtn.addEventListener('click', () => markTrimmed(spot.id));
  }

  body.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      closeSheet();
      setView(el.dataset.nav);
    });
  });
}

function closeSheet() {
  $('#spotSheet').hidden = true;
  state.activeSpotId = null;
  state.trimPhoto = null;
}

async function markTrimmed(spotId) {
  const status = $('#trimStatus');
  const btn = $('#trimBtn');
  try {
    btn.disabled = true;
    status.textContent = 'Saving…';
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
    status.textContent = err.message || 'Could not mark trimmed';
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

function wireAuth() {
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#loginStatus');
    const email = $('#loginEmail').value.trim();
    const name = $('#loginName').value.trim();
    status.textContent = 'Sending link…';
    try {
      await api('/api/auth/request-link', {
        method: 'POST',
        body: { email, name: name || null },
      });
      status.textContent = 'Check your email for the sign-in link.';
      toast('Magic link sent');
    } catch (err) {
      status.textContent = err.message || 'Could not send link';
    }
  });

  wireDeleteAccount();

  $('#logoutBtn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
    syncAuthUi();
    toast('Signed out');
  });
}

function wireSubmit() {
  $('#useLocationBtn').addEventListener('click', useLocation);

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

    const latVal = $('#lat').value ? Number($('#lat').value) : null;
    const lngVal = $('#lng').value ? Number($('#lng').value) : null;
    if (
      Number.isFinite(latVal) &&
      Number.isFinite(lngVal) &&
      isFarFromAustin(latVal, lngVal) &&
      !window.confirm(
        'This spot looks pretty far from Austin, TX. TreeOneOne is built for Austin — submit anyway?'
      )
    ) {
      status.textContent = 'Submission cancelled. Adjust the location if needed.';
      return;
    }

    try {
      btn.disabled = true;
      status.textContent = 'Uploading photos…';
      const photoIds = [];
      for (const item of state.pendingPhotos) {
        photoIds.push(await uploadPhoto(item.file, 'before'));
      }
      status.textContent = 'Saving spot…';
      const created = await api('/api/spots', {
        method: 'POST',
        body: {
          address: $('#address').value.trim(),
          description: $('#description').value.trim() || null,
          notifyEmail: $('#notifyEmail').value.trim() || null,
          lat: $('#lat').value || null,
          lng: $('#lng').value || null,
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
      $('#geoStatus').textContent = 'Austin, TX — use your location or type an address.';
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

function handleAuthQuery() {
  const params = new URLSearchParams(location.search);
  const auth = params.get('auth');
  if (!auth) return;
  const url = new URL(location.href);
  url.searchParams.delete('auth');
  history.replaceState(null, '', url.pathname + url.hash);
  if (auth === 'ok') toast('Signed in — welcome');
  else if (auth === 'invalid') toast('That sign-in link is invalid or expired');
  else if (auth === 'missing') toast('Missing sign-in token');
  else if (auth === 'error') toast('Sign-in failed');
}

function registerSw() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('SW registration failed', err);
    });
  });
}

async function boot() {
  admin = createAdminController({
    api,
    toast,
    formatDate,
    escapeHtml,
    state,
    refreshUsage,
    $,
  });
  admin.wireAdmin();

  wireNav();
  wireListFilters();
  wireAuth();
  wireSubmit();
  initInstallCta({ toast });
  const notifications = initNotifications({ api, toast, $, state });
  initMap();
  registerSw();
  handleAuthQuery();

  const initial = (location.hash || '#map').replace('#', '').split('?')[0];
  const allowed = ['map', 'list', 'submit', 'account', 'admin'];
  setView(allowed.includes(initial) ? initial : 'map');

  try {
    await refreshUser();
  } catch {
    state.user = null;
    syncAuthUi();
  }

  try {
    await Promise.all([refreshSpots(), refreshMapSpots(), refreshUsage()]);
  } catch (err) {
    console.error(err);
    toast('Could not load spots');
  }

  await notifications.refresh();

  handleNotificationDeepLink({ openSpot, setView, toast });

  if (initial === 'admin' && admin.isAdminUser(state.user)) {
    setView('admin');
  }
}

boot();
