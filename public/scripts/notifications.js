import {
  GEO_DENIED_HINT,
  accuracyLabel,
  ensureLocationConsent,
  getCurrentPositionWithRetry,
} from './geolocation.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIos() {
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/**
 * @param {{ api: Function, toast: Function, $: Function, state: object }} deps
 */
export function initNotifications(deps) {
  const { api, toast, $, state } = deps;
  const panel = $('#notifyPanel');
  if (!panel) return { refresh: async () => {} };

  let prefs = null;
  let busy = false;

  function milesLabel(m) {
    if (m <= 900) return '0.5 mi';
    if (m <= 2000) return '1 mi';
    return '2 mi';
  }

  function render() {
    if (!state.user) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;

    const status = $('#notifyStatus');
    const toggles = $('#notifyToggles');
    const enableBtn = $('#notifyEnableBtn');
    const iosNote = $('#notifyIosInstallNote');

    if (isIos() && !isStandalone()) {
      if (iosNote) {
        iosNote.hidden = false;
        iosNote.textContent =
          'On iPhone/iPad, notifications only work after you Add TreeOneOne to your Home Screen (Safari), then open it from there.';
      }
    } else if (iosNote) {
      iosNote.hidden = true;
    }

    if (!prefs) {
      if (status) status.textContent = 'Loading notification settings…';
      if (toggles) toggles.hidden = true;
      if (enableBtn) enableBtn.hidden = true;
      return;
    }

    const pushOn = Boolean(prefs.pushEnabled) && Notification.permission === 'granted';
    if (status) {
      status.textContent = pushOn
        ? 'Push is on for this device.'
        : 'Push is off — tap Turn on notifications to opt in (we never auto-prompt).';
    }
    if (enableBtn) {
      enableBtn.hidden = pushOn;
      enableBtn.textContent = 'Turn on notifications';
    }
    if (toggles) toggles.hidden = !pushOn;

    const setChecked = (id, val) => {
      const el = $(id);
      if (el) el.checked = Boolean(val);
    };
    setChecked('#prefTrimmed', prefs.trimmed);
    setChecked('#prefNearby', prefs.nearby);
    setChecked('#prefAllAustin', prefs.allAustin);
    setChecked('#prefAdminEvents', prefs.adminEvents);

    const adminRow = $('#prefAdminRow');
    if (adminRow) adminRow.hidden = !prefs.canAdminEvents;

    const radius = $('#prefNearbyRadius');
    if (radius) {
      radius.innerHTML = (prefs.radiusChoicesM || [805, 1609, 3219])
        .map(
          (m) =>
            `<option value="${m}" ${Number(prefs.nearbyRadiusM) === m ? 'selected' : ''}>${milesLabel(m)}</option>`
        )
        .join('');
    }

    const homeStatus = $('#prefHomeStatus');
    if (homeStatus) {
      homeStatus.textContent =
        prefs.homeLat != null && prefs.homeLng != null
          ? `Home pin: ${Number(prefs.homeLat).toFixed(4)}, ${Number(prefs.homeLng).toFixed(4)}`
          : 'No home location yet — set one for nearby alerts.';
    }
  }

  async function loadPrefs() {
    if (!state.user) {
      prefs = null;
      render();
      return;
    }
    try {
      const data = await api('/api/push/prefs');
      prefs = data.prefs;
    } catch (err) {
      prefs = null;
      const status = $('#notifyStatus');
      if (status) status.textContent = err.message || 'Could not load notification settings.';
    }
    render();
  }

  async function savePrefs(patch) {
    if (!prefs || busy) return;
    busy = true;
    try {
      const body = {
        pushEnabled: prefs.pushEnabled,
        trimmed: prefs.trimmed,
        nearby: prefs.nearby,
        nearbyRadiusM: prefs.nearbyRadiusM,
        homeLat: prefs.homeLat,
        homeLng: prefs.homeLng,
        allAustin: prefs.allAustin,
        adminEvents: prefs.adminEvents,
        ...patch,
      };
      const data = await api('/api/push/prefs', { method: 'PUT', body });
      prefs = data.prefs;
      render();
    } catch (err) {
      toast(err.message || 'Could not save preferences');
      await loadPrefs();
    } finally {
      busy = false;
    }
  }

  async function turnOn() {
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      toast('This browser does not support Web Push');
      return;
    }
    if (isIos() && !isStandalone()) {
      toast('Install TreeOneOne to your Home Screen first (Safari), then open it from there');
      return;
    }
    if (!prefs?.vapidPublicKey) {
      toast('Push is not configured on the server yet');
      return;
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('Notifications permission was not granted');
      return;
    }

    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(prefs.vapidPublicKey),
        });
      }
      await api('/api/push/subscribe', {
        method: 'POST',
        body: { subscription: sub.toJSON() },
      });
      await savePrefs({
        pushEnabled: true,
        trimmed: prefs.trimmed !== false,
      });
      toast('Notifications turned on');
    } catch (err) {
      console.error(err);
      toast(err.message || 'Could not enable notifications');
    }
  }

  $('#notifyEnableBtn')?.addEventListener('click', () => turnOn());

  $('#prefTrimmed')?.addEventListener('change', (e) => savePrefs({ trimmed: e.target.checked }));
  $('#prefNearby')?.addEventListener('change', (e) => savePrefs({ nearby: e.target.checked }));
  $('#prefAllAustin')?.addEventListener('change', (e) =>
    savePrefs({ allAustin: e.target.checked })
  );
  $('#prefAdminEvents')?.addEventListener('change', (e) =>
    savePrefs({ adminEvents: e.target.checked })
  );
  $('#prefNearbyRadius')?.addEventListener('change', (e) =>
    savePrefs({ nearbyRadiusM: Number(e.target.value) })
  );

  $('#prefUseLocation')?.addEventListener('click', async () => {
    if (!navigator.geolocation) {
      toast('Geolocation not available');
      return;
    }
    const consent = await ensureLocationConsent({ context: 'nearby' });
    if (consent === 'denied') {
      toast(GEO_DENIED_HINT, 5200);
      const homeStatus = $('#prefHomeStatus');
      if (homeStatus) homeStatus.textContent = GEO_DENIED_HINT;
      return;
    }
    if (consent === 'skip') {
      toast('You can set home from the map center anytime');
      return;
    }
    try {
      const pos = await getCurrentPositionWithRetry();
      const acc = accuracyLabel(pos.coords);
      await savePrefs({
        homeLat: pos.coords.latitude,
        homeLng: pos.coords.longitude,
        nearby: true,
      });
      toast(`Home location set from GPS${acc}`);
      if (state.map) {
        state.map.setView([pos.coords.latitude, pos.coords.longitude], 15);
      }
    } catch (err) {
      if (err?.code === 1) {
        toast(GEO_DENIED_HINT, 5200);
        const homeStatus = $('#prefHomeStatus');
        if (homeStatus) homeStatus.textContent = GEO_DENIED_HINT;
        return;
      }
      toast('Couldn’t find your location — try again or use map center');
    }
  });

  $('#prefUseMapCenter')?.addEventListener('click', async () => {
    if (!state.map) {
      toast('Open the Map tab first');
      return;
    }
    const c = state.map.getCenter();
    await savePrefs({ homeLat: c.lat, homeLng: c.lng, nearby: true });
    toast('Home location set from map center');
  });

  window.addEventListener('too:auth', () => {
    loadPrefs();
  });

  return {
    refresh: loadPrefs,
  };
}

export function handleNotificationDeepLink({ openSpot, setView, toast, parseSpotIdFromLocation }) {
  const params = new URLSearchParams(location.search);
  const fromHash = location.hash.match(/spot=([^&]+)/);
  const fromPath =
    typeof parseSpotIdFromLocation === 'function' ? parseSpotIdFromLocation() : null;
  const spotId =
    fromPath || params.get('spot') || (fromHash ? decodeURIComponent(fromHash[1]) : null);
  // Path deep links are opened by boot(); only handle legacy ?spot= / #spot= here once.
  if (spotId && !location.pathname.startsWith('/spot/')) {
    setView('map');
    openSpot(spotId).catch(() => toast?.('Could not open that spot'));
  }

  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'too:open' && event.data.url) {
      const url = new URL(event.data.url, location.origin);
      location.assign(url.pathname + url.search + url.hash);
    }
  });
}
