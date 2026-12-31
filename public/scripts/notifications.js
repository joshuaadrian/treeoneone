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

  function syncRadiusOntoUser() {
    if (!state.user || !prefs) return;
    state.user.priorityRadiusM = prefs.nearbyRadiusM;
    window.dispatchEvent(new CustomEvent('too:priority-radius'));
  }

  function render() {
    const pill = $('#youNotifyPill');
    if (!state.user) {
      panel.hidden = true;
      if (pill) pill.textContent = 'Off';
      return;
    }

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
    if (pill) pill.textContent = pushOn ? 'On' : 'Off';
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

    const setSwitch = (id, val) => {
      const el = $(id);
      if (!el) return;
      const on = Boolean(val);
      if ('selected' in el) el.selected = on;
      else el.checked = on;
    };
    setSwitch('#prefTrimmed', prefs.trimmed);
    setSwitch('#prefNearby', prefs.nearby);
    setSwitch('#prefAllAustin', prefs.allAustin);
    setSwitch('#prefAdminEvents', prefs.adminEvents);

    const adminRow = $('#prefAdminRow');
    if (adminRow) adminRow.hidden = !prefs.canAdminEvents;

    const nearbyHomeHint = $('#notifyNearbyHomeHint');
    if (nearbyHomeHint) {
      const hasHome =
        Number.isFinite(Number(prefs.homeLat)) && Number.isFinite(Number(prefs.homeLng));
      nearbyHomeHint.hidden = !(pushOn && prefs.nearby && !hasHome);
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
      syncRadiusOntoUser();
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
      syncRadiusOntoUser();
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

  const switchOn = (el) =>
    Boolean(el && ('selected' in el ? el.selected : el.checked));

  $('#prefTrimmed')?.addEventListener('change', (e) =>
    savePrefs({ trimmed: switchOn(e.target) })
  );
  $('#prefNearby')?.addEventListener('change', (e) =>
    savePrefs({ nearby: switchOn(e.target) })
  );
  $('#prefAllAustin')?.addEventListener('change', (e) =>
    savePrefs({ allAustin: switchOn(e.target) })
  );
  $('#prefAdminEvents')?.addEventListener('change', (e) =>
    savePrefs({ adminEvents: switchOn(e.target) })
  );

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
