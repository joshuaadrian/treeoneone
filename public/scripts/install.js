const STORAGE_KEY = 'too_a2hs_dismissed_at';
const NEVER_KEY = 'too_a2hs_never';
/** Soft dismiss used to be 14 days; persist dismisses permanently going forward. */
const DISMISS_MS = Number.POSITIVE_INFINITY;

const IOS_SHARE_SVG = `<svg class="too-ios-share" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
  <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    d="M12 16V4m0 0 4 4M12 4 8 8"/>
  <path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
    d="M6 14v4a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-4"/>
</svg>`;

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    window.navigator.standalone === true
  );
}

function isAuthLanding() {
  const params = new URLSearchParams(location.search);
  const auth = params.get('auth');
  return auth === 'signed-in' || auth === 'ok';
}

function detectPlatform() {
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari =
    isIos &&
    /Safari/.test(ua) &&
    !/CriOS|FxiOS|OPiOS|EdgiOS|Chrome|Android/.test(ua);
  const isAndroid = /Android/i.test(ua);
  return { isIos, isSafari, isAndroid };
}

function isNeverShow() {
  try {
    return localStorage.getItem(NEVER_KEY) === '1';
  } catch {
    return false;
  }
}

function isDismissedRecently() {
  if (isNeverShow()) return true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    if (raw === 'forever' || raw === '1') return true;
    const at = Number(raw);
    if (!Number.isFinite(at)) return false;
    if (!Number.isFinite(DISMISS_MS)) return true;
    return Date.now() - at < DISMISS_MS;
  } catch {
    return false;
  }
}

function rememberDismiss({ permanent = true } = {}) {
  try {
    if (permanent) {
      localStorage.setItem(NEVER_KEY, '1');
      localStorage.setItem(STORAGE_KEY, 'forever');
    } else {
      localStorage.setItem(STORAGE_KEY, String(Date.now()));
    }
  } catch {
    /* private mode */
  }
}

async function isInstalledRelatedApp() {
  try {
    if (!navigator.getInstalledRelatedApps) return false;
    const apps = await navigator.getInstalledRelatedApps();
    return Array.isArray(apps) && apps.length > 0;
  } catch {
    return false;
  }
}

function trapFocus(panel, event) {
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

/**
 * @param {{ toast?: (msg: string) => void }} opts
 */
export function initInstallCta(opts = {}) {
  const toast = opts.toast || (() => {});
  const banner = document.getElementById('a2hsBanner');
  const sheet = document.getElementById('a2hsSheet');
  const panel = sheet?.querySelector('.too-modal__panel');
  const body = document.getElementById('a2hsSheetBody');
  const accountBtn = document.getElementById('a2hsAccountBtn');
  const accountHint = document.getElementById('a2hsAccountHint');

  if (!banner || !sheet || !panel || !body || !accountBtn) {
    console.warn('A2HS markup missing');
    return;
  }

  let deferredPrompt = null;
  let lastFocus = null;
  let relatedInstalled = false;
  const platform = detectPlatform();

  function hideBanner() {
    banner.hidden = true;
  }

  function currentView() {
    return (location.hash || '#map').replace('#', '') || 'map';
  }

  function showBannerIfEligible() {
    if (isStandalone() || isDismissedRecently() || relatedInstalled || isAuthLanding()) {
      hideBanner();
      return;
    }
    // Pin preview owns the bottom chrome on Map — keep A2HS out of the way
    if (document.body.classList.contains('has-map-preview')) {
      hideBanner();
      return;
    }
    const view = currentView();
    // Banner sits above the tab bar on map/list only — not over submit/account chrome
    banner.hidden = !(view === 'map' || view === 'list');
  }

  function syncAccountEntry() {
    if (isStandalone() || relatedInstalled) {
      accountBtn.hidden = true;
      if (accountHint) {
        accountHint.hidden = false;
        accountHint.textContent = 'TreeOneOne is installed on this device.';
      }
      return;
    }
    if (isNeverShow()) {
      accountBtn.hidden = true;
      if (accountHint) {
        accountHint.hidden = false;
        accountHint.textContent = 'Home screen tip hidden. Clear site data to see it again.';
      }
      return;
    }
    accountBtn.hidden = false;
    if (accountHint) accountHint.hidden = true;
  }

  function fillSheetContent() {
    body.replaceChildren();

    const alreadyBtn = `
      <button type="button" class="too-btn too-btn--outline too-btn--block" id="a2hsAlreadyAdded">
        I've already added it
      </button>
      <p class="too-hint">That permanently hides this tip in this browser.</p>
    `;

    function wireAlreadyAdded() {
      body.querySelector('#a2hsAlreadyAdded')?.addEventListener('click', () => {
        rememberDismiss({ permanent: true });
        hideBanner();
        closeSheet();
        syncAccountEntry();
        toast('Got it — tip won’t show again');
      });
    }

    if (platform.isIos && !platform.isSafari) {
      body.innerHTML = `
        <img class="too-a2hs__tree" src="/images/tree-one.webp" alt="" width="180" height="243" style="height:auto">
        <p class="too-lede too-lede--tight">On iPhone and iPad, Add to Home Screen works from <strong>Safari</strong>.</p>
        <ol class="too-a2hs__steps">
          <li>Copy the link below.</li>
          <li>Open <strong>Safari</strong> and paste it.</li>
          <li>Tap Share ${IOS_SHARE_SVG}, then <strong>Add to Home Screen</strong>.</li>
        </ol>
        <button type="button" class="too-btn too-btn--primary too-btn--block" id="a2hsCopyLink">Copy treeoneone.org</button>
        <p class="too-hint" id="a2hsCopyStatus" aria-live="polite"></p>
        ${alreadyBtn}
      `;
      body.querySelector('#a2hsCopyLink')?.addEventListener('click', async () => {
        const status = body.querySelector('#a2hsCopyStatus');
        try {
          await navigator.clipboard.writeText('https://treeoneone.org/');
          if (status) status.textContent = 'Link copied — open Safari and paste.';
          toast('Link copied');
        } catch {
          if (status) status.textContent = 'Could not copy — type treeoneone.org in Safari.';
        }
      });
      wireAlreadyAdded();
      return;
    }

    if (platform.isIos && platform.isSafari) {
      body.innerHTML = `
        <img class="too-a2hs__tree" src="/images/tree-one.webp" alt="" width="180" height="243" style="height:auto">
        <p class="too-lede too-lede--tight">Keep TreeOneOne one tap away. The home screen name will be <strong>TreeOneOne</strong>.</p>
        <ol class="too-a2hs__steps">
          <li>
            Tap the <strong>Share</strong> button
            <span class="too-a2hs__inline-icon" aria-hidden="true">${IOS_SHARE_SVG}</span>
            in Safari’s toolbar.
          </li>
          <li>Scroll the sheet and tap <strong>Add to Home Screen</strong>.</li>
          <li>Confirm the name is <strong>TreeOneOne</strong>, then tap <strong>Add</strong>.</li>
        </ol>
        <p class="too-hint">Tip: Share lives at the bottom of Safari on iPhone (top on some iPads).</p>
        <p class="too-hint"><strong>Notifications:</strong> on iOS they only work after install — open the home-screen app, then turn them on under Account.</p>
        ${alreadyBtn}
      `;
      wireAlreadyAdded();
      return;
    }

    if (deferredPrompt) {
      body.innerHTML = `
        <img class="too-a2hs__tree" src="/images/tree-two.webp" alt="" width="180" height="258" style="height:auto">
        <p class="too-lede too-lede--tight">Install TreeOneOne for a full-screen app icon and faster launches.</p>
        <button type="button" class="too-btn too-btn--primary too-btn--block" id="a2hsInstallBtn">Install TreeOneOne</button>
        <p class="too-hint">Or use your browser menu → <strong>Install app</strong> / <strong>Add to Home screen</strong>.</p>
        ${alreadyBtn}
      `;
      body.querySelector('#a2hsInstallBtn')?.addEventListener('click', async () => {
        const promptEvent = deferredPrompt;
        if (!promptEvent) return;
        deferredPrompt = null;
        promptEvent.prompt();
        try {
          const choice = await promptEvent.userChoice;
          if (choice?.outcome === 'accepted') {
            toast('Installing…');
            hideBanner();
            closeSheet();
          }
        } catch {
          /* user dismissed */
        }
      });
      wireAlreadyAdded();
      return;
    }

    // Android / desktop Chromium fallback (no beforeinstallprompt yet)
    const menuHint = platform.isAndroid
      ? 'Tap the browser menu <strong>⋮</strong>, then <strong>Install app</strong> or <strong>Add to Home screen</strong>.'
      : 'Open your browser menu, then choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.';

    body.innerHTML = `
      <img class="too-a2hs__tree" src="/images/tree-two.webp" alt="" width="180" height="258" style="height:auto">
      <p class="too-lede too-lede--tight">Add TreeOneOne to your home screen for quick access.</p>
      <ol class="too-a2hs__steps">
        <li>${menuHint}</li>
        <li>Confirm — the name will be <strong>TreeOneOne</strong>.</li>
      </ol>
      <p class="too-hint">If you don’t see Install yet, keep browsing a bit and try again from Account.</p>
      ${alreadyBtn}
    `;
    wireAlreadyAdded();
  }

  function openSheet() {
    if (isStandalone() || relatedInstalled) {
      toast('Already installed');
      return;
    }
    lastFocus = document.activeElement;
    fillSheetContent();
    sheet.hidden = false;
    const closeBtn = panel.querySelector('[data-close-a2hs]');
    (closeBtn || panel).focus();
  }

  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    if (lastFocus && typeof lastFocus.focus === 'function') {
      lastFocus.focus();
    }
  }

  banner.querySelector('[data-a2hs-open]')?.addEventListener('click', () => openSheet());
  banner.querySelector('[data-a2hs-dismiss]')?.addEventListener('click', () => {
    rememberDismiss({ permanent: true });
    hideBanner();
    syncAccountEntry();
  });
  accountBtn.addEventListener('click', () => openSheet());

  sheet.querySelectorAll('[data-close-a2hs]').forEach((el) => {
    el.addEventListener('click', () => closeSheet());
  });

  sheet.addEventListener('keydown', (e) => {
    if (sheet.hidden) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheet();
      return;
    }
    trapFocus(panel, e);
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    showBannerIfEligible();
    // Refresh open sheet if visible so Install button appears
    if (!sheet.hidden) fillSheetContent();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    relatedInstalled = true;
    rememberDismiss({ permanent: true });
    hideBanner();
    closeSheet();
    syncAccountEntry();
    toast('TreeOneOne installed');
  });

  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', () => {
    if (isStandalone()) {
      hideBanner();
      closeSheet();
    }
    syncAccountEntry();
    showBannerIfEligible();
  });

  window.addEventListener('hashchange', () => showBannerIfEligible());
  window.addEventListener('too:auth-landing', () => showBannerIfEligible());
  window.addEventListener('too:map-preview', () => showBannerIfEligible());

  isInstalledRelatedApp().then((installed) => {
    relatedInstalled = installed;
    if (installed) rememberDismiss({ permanent: true });
    showBannerIfEligible();
    syncAccountEntry();
  });

  showBannerIfEligible();
  syncAccountEntry();
}
