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

const OTHER_GUIDES = [
  { id: 'ios-safari', label: 'Safari on iPhone / iPad' },
  { id: 'ios-chrome', label: 'Chrome on iPhone / iPad' },
  { id: 'ios-other', label: 'Other browsers on iPhone / iPad' },
  { id: 'ios-inapp', label: 'In-app browser (Instagram, etc.)' },
  { id: 'android-chrome', label: 'Chrome on Android' },
  { id: 'android-samsung', label: 'Samsung Internet' },
  { id: 'android-firefox', label: 'Firefox on Android' },
  { id: 'android-edge', label: 'Edge on Android' },
  { id: 'android-opera', label: 'Opera on Android' },
  { id: 'desktop-chromium', label: 'Chrome / Edge on desktop' },
  { id: 'desktop-safari', label: 'Safari on Mac' },
  { id: 'desktop-firefox', label: 'Firefox on desktop' },
];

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

function parseVersion(raw) {
  if (!raw) return { major: 0, minor: 0, text: '' };
  const parts = String(raw)
    .replace(/_/g, '.')
    .split('.')
    .map((n) => Number.parseInt(n, 10))
    .filter((n) => Number.isFinite(n));
  return {
    major: parts[0] || 0,
    minor: parts[1] || 0,
    text: parts.length ? parts.join('.') : String(raw),
  };
}

/**
 * Detect OS + browser for A2HS how-to copy.
 * Prefer userAgentData when present; handle iPadOS desktop-UA via maxTouchPoints.
 */
export function detectClient(uaString = navigator.userAgent || '') {
  const ua = uaString;
  const uad = navigator.userAgentData;

  const isIpadDesktopUa =
    /Macintosh|Mac OS X/i.test(ua) &&
    navigator.maxTouchPoints > 1 &&
    !/Android/i.test(ua);

  let os = 'desktop';
  let osVersionRaw = '';
  let browser = 'other';
  let browserVersionRaw = '';
  let isInApp = false;

  if (/Android/i.test(ua)) {
    os = 'android';
    osVersionRaw = (ua.match(/Android\s+([\d._]+)/i) || [])[1] || '';
  } else if (/iPhone|iPad|iPod/i.test(ua) || isIpadDesktopUa) {
    os = 'ios';
    osVersionRaw =
      (ua.match(/OS\s+([\d_]+)/i) || ua.match(/Version\/([\d.]+)/i) || [])[1] || '';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'mac';
    osVersionRaw = (ua.match(/Mac OS X\s+([\d_]+)/i) || [])[1] || '';
  } else if (/Windows/i.test(ua)) {
    os = 'windows';
  } else if (/Linux/i.test(ua)) {
    os = 'linux';
  }

  // In-app browsers first (they often spoof Safari/Chrome bits)
  if (
    /FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|X\/|LinkedInApp|GSA\/|Gmail|Snapchat|TikTok|Bytedance|MicroMessenger|WeChat|Pinterest|Discord/i.test(
      ua
    )
  ) {
    isInApp = true;
    if (/Instagram/i.test(ua)) browser = 'instagram';
    else if (/FBAN|FBAV|FB_IAB/i.test(ua)) browser = 'facebook';
    else if (/Twitter|X\//i.test(ua)) browser = 'x';
    else if (/GSA\/|Gmail/i.test(ua)) browser = 'gmail';
    else browser = 'inapp';
  } else if (/CriOS\/([\d.]+)/i.test(ua)) {
    browser = 'chrome';
    browserVersionRaw = (ua.match(/CriOS\/([\d.]+)/i) || [])[1];
  } else if (/FxiOS\/([\d.]+)/i.test(ua)) {
    browser = 'firefox';
    browserVersionRaw = (ua.match(/FxiOS\/([\d.]+)/i) || [])[1];
  } else if (/EdgiOS\/([\d.]+)/i.test(ua)) {
    browser = 'edge';
    browserVersionRaw = (ua.match(/EdgiOS\/([\d.]+)/i) || [])[1];
  } else if (/OPiOS\/([\d.]+)/i.test(ua)) {
    browser = 'opera';
    browserVersionRaw = (ua.match(/OPiOS\/([\d.]+)/i) || [])[1];
  } else if (/SamsungBrowser\/([\d.]+)/i.test(ua)) {
    browser = 'samsung';
    browserVersionRaw = (ua.match(/SamsungBrowser\/([\d.]+)/i) || [])[1];
  } else if (/EdgA\/([\d.]+)/i.test(ua) || (/Edg\/([\d.]+)/i.test(ua) && os !== 'ios')) {
    browser = 'edge';
    browserVersionRaw = (ua.match(/EdgA?\/([\d.]+)/i) || [])[1];
  } else if (/OPR\/([\d.]+)|OPT\/([\d.]+)/i.test(ua)) {
    browser = 'opera';
    browserVersionRaw = (ua.match(/OPR\/([\d.]+)/i) || ua.match(/OPT\/([\d.]+)/i) || [])[1];
  } else if (/Firefox\/([\d.]+)/i.test(ua) && !/Seamonkey/i.test(ua)) {
    browser = 'firefox';
    browserVersionRaw = (ua.match(/Firefox\/([\d.]+)/i) || [])[1];
  } else if (/Chrome\/([\d.]+)/i.test(ua) && !/Edg|OPR|SamsungBrowser/i.test(ua)) {
    browser = 'chrome';
    browserVersionRaw = (ua.match(/Chrome\/([\d.]+)/i) || [])[1];
  } else if (
    /Safari/i.test(ua) &&
    !/Chrome|CriOS|Chromium|Edg|OPR|FxiOS|Android/i.test(ua)
  ) {
    browser = 'safari';
    browserVersionRaw = (ua.match(/Version\/([\d.]+)/i) || [])[1];
  }

  // userAgentData can refine Chromium brands / platform (not always on iOS)
  try {
    if (uad?.brands?.length && browser === 'other') {
      const brands = uad.brands.map((b) => `${b.brand} ${b.version}`).join(' ');
      if (/Google Chrome/i.test(brands)) browser = 'chrome';
      else if (/Microsoft Edge/i.test(brands)) browser = 'edge';
      else if (/Opera/i.test(brands)) browser = 'opera';
    }
    if (uad?.platform) {
      const p = String(uad.platform).toLowerCase();
      if (p.includes('android') && os === 'desktop') os = 'android';
      if ((p.includes('ios') || p.includes('ipados')) && os === 'desktop') os = 'ios';
      if (p.includes('mac') && os === 'desktop') os = 'mac';
      if (p.includes('win') && os === 'desktop') os = 'windows';
    }
  } catch {
    /* ignore */
  }

  const osVersion = parseVersion(osVersionRaw);
  const browserVersion = parseVersion(browserVersionRaw);

  const browserLabel =
    {
      safari: 'Safari',
      chrome: 'Chrome',
      firefox: 'Firefox',
      edge: 'Edge',
      opera: 'Opera',
      samsung: 'Samsung Internet',
      instagram: 'Instagram',
      facebook: 'Facebook',
      x: 'X',
      gmail: 'Gmail',
      inapp: 'an in-app browser',
      other: 'your browser',
    }[browser] || 'your browser';

  const osLabel =
    {
      ios: isIpadDesktopUa || /iPad/i.test(ua) ? 'iPadOS' : 'iOS',
      android: 'Android',
      mac: 'macOS',
      windows: 'Windows',
      linux: 'Linux',
      desktop: 'desktop',
    }[os] || 'your device';

  const versionBit =
    os === 'ios' || os === 'android' || os === 'mac'
      ? osVersion.text
        ? ` ${osVersion.text}`
        : ''
      : browserVersion.text
        ? ` ${browserVersion.text}`
        : '';

  const label = `Looks like ${browserLabel} on ${osLabel}${versionBit}`;

  let guideId = 'desktop-chromium';
  if (isStandalone()) guideId = 'installed';
  else if (os === 'ios' && isInApp) guideId = 'ios-inapp';
  else if (os === 'ios' && browser === 'safari') guideId = 'ios-safari';
  else if (os === 'ios' && browser === 'chrome') guideId = 'ios-chrome';
  else if (os === 'ios') guideId = 'ios-other';
  else if (os === 'android' && browser === 'chrome') guideId = 'android-chrome';
  else if (os === 'android' && browser === 'samsung') guideId = 'android-samsung';
  else if (os === 'android' && browser === 'firefox') guideId = 'android-firefox';
  else if (os === 'android' && browser === 'edge') guideId = 'android-edge';
  else if (os === 'android' && browser === 'opera') guideId = 'android-opera';
  else if (os === 'android') guideId = 'android-chrome';
  else if (browser === 'safari' && os === 'mac') guideId = 'desktop-safari';
  else if (browser === 'firefox') guideId = 'desktop-firefox';
  else guideId = 'desktop-chromium';

  return {
    os,
    osVersion,
    browser,
    browserVersion,
    isInApp,
    isIpadDesktopUa,
    isStandalone: isStandalone(),
    label,
    guideId,
    browserLabel,
    osLabel,
  };
}

function stepsHtml(items) {
  return `<ol class="too-a2hs__steps">${items
    .map((li) => `<li>${li}</li>`)
    .join('')}</ol>`;
}

function guideContent(guideId, client, { deferredPrompt } = {}) {
  const iosMajor = client.osVersion.major || 0;
  const tree = (src) =>
    `<img class="too-a2hs__tree" src="${src}" alt="" width="180" height="243" style="height:auto">`;

  if (guideId === 'installed' || client.isStandalone) {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">TreeOneOne is already installed on this device.</p>
        <p class="too-hint">You’re running it as an app — nothing else to add.</p>
      `,
    };
  }

  if (guideId === 'ios-safari') {
    const shareUnderMore = iosMajor >= 26;
    const shareStep = shareUnderMore
      ? `Tap <strong>•••</strong> in Safari’s compact tab bar, then tap <strong>Share</strong> ${IOS_SHARE_SVG}.`
      : `Tap the <strong>Share</strong> button ${IOS_SHARE_SVG} in Safari’s toolbar (bottom on iPhone, often top on iPad).`;
    return {
      html: `
        ${tree('/images/tree-one.webp')}
        <p class="too-lede too-lede--tight">Keep TreeOneOne one tap away. The home screen name will be <strong>TreeOneOne</strong>.</p>
        ${stepsHtml([
          shareStep,
          'Scroll the sheet and tap <strong>Add to Home Screen</strong>.',
          'Confirm the name is <strong>TreeOneOne</strong>, then tap <strong>Add</strong>.',
        ])}
        <p class="too-hint"><strong>Notifications:</strong> on iOS they only work after install — open the home-screen app, then turn them on under You.</p>
      `,
    };
  }

  if (guideId === 'ios-chrome' || guideId === 'ios-other') {
    const name =
      guideId === 'ios-chrome'
        ? 'Chrome'
        : client.browserLabel !== 'your browser'
          ? client.browserLabel
          : 'this browser';
    // iOS 16.4+ non-Safari can add via Share; older must use Safari
    const canNative = iosMajor > 16 || (iosMajor === 16 && client.osVersion.minor >= 4);
    if (!canNative && iosMajor > 0) {
      return {
        html: `
          ${tree('/images/tree-one.webp')}
          <p class="too-lede too-lede--tight">On this iOS version, Add to Home Screen works best from <strong>Safari</strong>.</p>
          ${stepsHtml([
            'Copy the link below.',
            'Open <strong>Safari</strong> and paste it.',
            `Tap Share ${IOS_SHARE_SVG}, then <strong>Add to Home Screen</strong>.`,
          ])}
          <button type="button" class="too-btn too-btn--primary too-btn--block" data-a2hs-copy>Copy treeoneone.org</button>
          <p class="too-hint" data-a2hs-copy-status aria-live="polite"></p>
        `,
        needsCopy: true,
      };
    }
    return {
      html: `
        ${tree('/images/tree-one.webp')}
        <p class="too-lede too-lede--tight">In ${name} on iPhone/iPad (iOS 16.4+), use Share to add TreeOneOne.</p>
        ${stepsHtml([
          `Tap <strong>Share</strong> ${IOS_SHARE_SVG} in ${name}’s menu or toolbar.`,
          'Tap <strong>Add to Home Screen</strong> (or <strong>Add to Dock</strong> on some iPads).',
          'Confirm the name is <strong>TreeOneOne</strong>, then tap <strong>Add</strong>.',
        ])}
        <p class="too-hint">If you don’t see Add to Home Screen, open this page in <strong>Safari</strong> instead.</p>
        <button type="button" class="too-btn too-btn--outline too-btn--block" data-a2hs-copy>Copy link for Safari</button>
        <p class="too-hint" data-a2hs-copy-status aria-live="polite"></p>
      `,
      needsCopy: true,
    };
  }

  if (guideId === 'ios-inapp') {
    return {
      html: `
        ${tree('/images/tree-one.webp')}
        <p class="too-lede too-lede--tight">You’re in an in-app browser. Open TreeOneOne in <strong>Safari</strong> first, then add it to your home screen.</p>
        ${stepsHtml([
          'Tap the menu (⋯ or Share) and choose <strong>Open in Safari</strong> / <strong>Open in browser</strong>.',
          'Or copy the link below and paste it into Safari.',
          `In Safari, tap Share ${IOS_SHARE_SVG}, then <strong>Add to Home Screen</strong>.`,
        ])}
        <button type="button" class="too-btn too-btn--primary too-btn--block" data-a2hs-copy>Copy treeoneone.org</button>
        <p class="too-hint" data-a2hs-copy-status aria-live="polite"></p>
      `,
      needsCopy: true,
    };
  }

  if (guideId === 'android-chrome') {
    if (deferredPrompt) {
      return {
        html: `
          ${tree('/images/tree-two.webp')}
          <p class="too-lede too-lede--tight">Install TreeOneOne for a full-screen app icon and faster launches.</p>
          <button type="button" class="too-btn too-btn--primary too-btn--block" data-a2hs-bip>Install TreeOneOne</button>
          <p class="too-hint">Or open Chrome’s menu <strong>⋮</strong> → <strong>Install app</strong> / <strong>Add to Home screen</strong>.</p>
        `,
        needsBip: true,
      };
    }
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Add TreeOneOne from Chrome’s menu.</p>
        ${stepsHtml([
          'Tap the browser menu <strong>⋮</strong> (top right).',
          'Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.',
          'Confirm — the name will be <strong>TreeOneOne</strong>.',
        ])}
        <p class="too-hint">If Install isn’t listed yet, keep browsing a bit and open this tip again.</p>
      `,
    };
  }

  if (guideId === 'android-samsung') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Add TreeOneOne from Samsung Internet.</p>
        ${stepsHtml([
          'Tap the menu button <strong>≡</strong> / <strong>⋮</strong>.',
          'Tap <strong>Add page to</strong> → <strong>Home screen</strong> (or <strong>Install website as app</strong>).',
          'Confirm — the name will be <strong>TreeOneOne</strong>.',
        ])}
      `,
    };
  }

  if (guideId === 'android-firefox') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Add TreeOneOne from Firefox on Android.</p>
        ${stepsHtml([
          'Tap the menu <strong>⋮</strong>.',
          'Tap <strong>Install</strong> or <strong>Add to Home screen</strong>.',
          'Confirm — the name will be <strong>TreeOneOne</strong>.',
        ])}
      `,
    };
  }

  if (guideId === 'android-edge') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Add TreeOneOne from Edge on Android.</p>
        ${stepsHtml([
          'Tap the menu <strong>⋯</strong> at the bottom.',
          'Tap <strong>Add to phone</strong> / <strong>Install app</strong>.',
          'Confirm — the name will be <strong>TreeOneOne</strong>.',
        ])}
      `,
    };
  }

  if (guideId === 'android-opera') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Add TreeOneOne from Opera on Android.</p>
        ${stepsHtml([
          'Tap the Opera icon / menu at the bottom right.',
          'Tap <strong>Home screen</strong> or <strong>Add to</strong> → <strong>Home screen</strong>.',
          'Confirm — the name will be <strong>TreeOneOne</strong>.',
        ])}
      `,
    };
  }

  if (guideId === 'desktop-safari') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">On Mac (Sonoma or later), add TreeOneOne to the Dock from Safari.</p>
        ${stepsHtml([
          'In Safari’s menu bar, open <strong>File</strong>.',
          'Choose <strong>Add to Dock…</strong>.',
          'Confirm the name is <strong>TreeOneOne</strong>.',
        ])}
        <p class="too-hint">Older macOS versions don’t support Add to Dock for websites — use Chrome or Edge instead.</p>
      `,
    };
  }

  if (guideId === 'desktop-firefox') {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Desktop Firefox doesn’t install websites as apps.</p>
        <p class="too-hint">Open <strong>treeoneone.org</strong> in <strong>Chrome</strong>, <strong>Edge</strong>, or <strong>Safari</strong> (Mac) to install.</p>
        <button type="button" class="too-btn too-btn--outline too-btn--block" data-a2hs-copy>Copy treeoneone.org</button>
        <p class="too-hint" data-a2hs-copy-status aria-live="polite"></p>
      `,
      needsCopy: true,
    };
  }

  // desktop-chromium default
  if (deferredPrompt) {
    return {
      html: `
        ${tree('/images/tree-two.webp')}
        <p class="too-lede too-lede--tight">Install TreeOneOne for a full-screen app window.</p>
        <button type="button" class="too-btn too-btn--primary too-btn--block" data-a2hs-bip>Install TreeOneOne</button>
        <p class="too-hint">Or click the install icon in the address bar, or the browser menu → <strong>Install TreeOneOne</strong>.</p>
      `,
      needsBip: true,
    };
  }
  return {
    html: `
      ${tree('/images/tree-two.webp')}
      <p class="too-lede too-lede--tight">Install TreeOneOne from Chrome or Edge.</p>
      ${stepsHtml([
        'Look for the <strong>install</strong> icon in the address bar (a monitor with a down arrow).',
        'Or open the browser menu → <strong>Install app</strong> / <strong>Install TreeOneOne</strong>.',
        'Confirm — the name will be <strong>TreeOneOne</strong>.',
      ])}
      <p class="too-hint">If Install isn’t listed yet, keep this tab open a moment and try again.</p>
    `,
  };
}

function isLocalNeverShow() {
  try {
    return localStorage.getItem(NEVER_KEY) === '1';
  } catch {
    return false;
  }
}

function isLocalDismissed() {
  if (isLocalNeverShow()) return true;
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

function rememberLocalDismiss({ permanent = true } = {}) {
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
 * @param {{
 *   toast?: (msg: string) => void,
 *   api?: (path: string, options?: object) => Promise<any>,
 *   getUser?: () => object | null | undefined,
 * }} opts
 */
export function initInstallCta(opts = {}) {
  const toast = opts.toast || (() => {});
  const api = typeof opts.api === 'function' ? opts.api : null;
  const getUser = typeof opts.getUser === 'function' ? opts.getUser : () => null;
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
  let overrideGuideId = null;
  let accountDismissed = Boolean(getUser()?.a2hsDismissed);
  let syncInFlight = null;
  const client = detectClient();

  function hideBanner() {
    banner.hidden = true;
  }

  function currentView() {
    return (location.hash || '#map').replace('#', '') || 'map';
  }

  /** Auto tip/banner should never show when dismissed (local or account) or standalone. */
  function isAutoTipSuppressed() {
    if (isStandalone() || relatedInstalled) return true;
    if (accountDismissed) return true;
    if (getUser()?.a2hsDismissed) return true;
    if (isLocalDismissed()) return true;
    if (isAuthLanding()) return true;
    return false;
  }

  function showBannerIfEligible() {
    if (isAutoTipSuppressed()) {
      hideBanner();
      return;
    }
    if (document.body.classList.contains('has-map-preview')) {
      hideBanner();
      return;
    }
    const view = currentView();
    banner.hidden = !(view === 'map' || view === 'list');
  }

  /**
   * You-tab row stays available for a manual how-to open even after dismiss.
   * Only hide when the app is already installed / standalone.
   */
  function syncAccountEntry() {
    if (isStandalone() || relatedInstalled) {
      accountBtn.hidden = false;
      if (accountHint) {
        accountHint.hidden = false;
        accountHint.textContent = 'TreeOneOne is installed on this device.';
      }
      return;
    }
    accountBtn.hidden = false;
    if (accountHint) {
      accountHint.hidden = false;
      accountHint.textContent =
        accountDismissed || getUser()?.a2hsDismissed || isLocalDismissed()
          ? 'How to install (tip hidden)'
          : 'Install the app';
    }
  }

  async function persistDismissToAccount() {
    if (!api) return null;
    const user = getUser();
    if (!user) return null;
    if (user.a2hsDismissed && accountDismissed) return user;
    if (syncInFlight) return syncInFlight;
    syncInFlight = (async () => {
      try {
        const data = await api('/api/account/a2hs', {
          method: 'PUT',
          body: { dismissed: true },
        });
        if (data?.user) {
          accountDismissed = Boolean(data.user.a2hsDismissed);
          window.dispatchEvent(
            new CustomEvent('too:user-patch', { detail: { user: data.user } })
          );
          return data.user;
        }
        accountDismissed = true;
        return null;
      } catch {
        /* keep local dismiss; retry on next auth sync */
        return null;
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  }

  async function dismissAutoTip({ permanent = true } = {}) {
    rememberLocalDismiss({ permanent });
    accountDismissed = true;
    hideBanner();
    syncAccountEntry();
    await persistDismissToAccount();
  }

  /**
   * After sign-in: honor account flag; push any local-only dismiss up to the account.
   */
  async function syncAuthDismissState() {
    const user = getUser();
    accountDismissed = Boolean(user?.a2hsDismissed);
    if (user?.a2hsDismissed) {
      rememberLocalDismiss({ permanent: true });
    } else if (user && isLocalDismissed()) {
      await persistDismissToAccount();
    }
    showBannerIfEligible();
    syncAccountEntry();
  }

  function wireCopyButtons(root) {
    root.querySelectorAll('[data-a2hs-copy]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const status = root.querySelector('[data-a2hs-copy-status]');
        try {
          await navigator.clipboard.writeText('https://treeoneone.org/');
          if (status) status.textContent = 'Link copied.';
          toast('Link copied');
        } catch {
          if (status) status.textContent = 'Could not copy — type treeoneone.org instead.';
        }
      });
    });
  }

  function wireBipButton(root) {
    root.querySelectorAll('[data-a2hs-bip]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const promptEvent = deferredPrompt;
        if (!promptEvent) {
          toast('Install isn’t ready yet — try the browser menu');
          return;
        }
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
          /* dismissed */
        }
        if (!sheet.hidden) fillSheetContent();
      });
    });
  }

  function fillSheetContent() {
    body.replaceChildren();
    const activeId = overrideGuideId || client.guideId;
    const guide = guideContent(activeId, client, { deferredPrompt });

    const alreadyBtn = `
      <button type="button" class="too-btn too-btn--outline too-btn--block" id="a2hsAlreadyAdded">
        I've already added it
      </button>
      <p class="too-hint">That permanently hides this tip for your account.</p>
    `;

    const detectLine =
      activeId === 'installed' || client.isStandalone
        ? ''
        : `<p class="too-a2hs__detect">${escapeHtml(client.label)}</p>`;

    const others = `
      <details class="too-a2hs__others">
        <summary>Steps for other browsers</summary>
        <div class="too-a2hs__other-list" role="list">
          ${OTHER_GUIDES.map(
            (g) =>
              `<button type="button" class="too-a2hs__other-btn${
                g.id === activeId ? ' is-active' : ''
              }" data-a2hs-guide="${g.id}" role="listitem">${escapeHtml(g.label)}</button>`
          ).join('')}
        </div>
        ${
          overrideGuideId
            ? `<button type="button" class="too-linkish too-a2hs__reset" data-a2hs-reset>Back to detected browser</button>`
            : ''
        }
      </details>
    `;

    body.innerHTML = `
      ${detectLine}
      ${guide.html}
      ${client.isStandalone ? '' : alreadyBtn}
      ${client.isStandalone ? '' : others}
    `;

    body.querySelector('#a2hsAlreadyAdded')?.addEventListener('click', async () => {
      await dismissAutoTip({ permanent: true });
      closeSheet();
      toast('Got it — tip won’t show again');
    });

    wireCopyButtons(body);
    wireBipButton(body);

    body.querySelectorAll('[data-a2hs-guide]').forEach((btn) => {
      btn.addEventListener('click', () => {
        overrideGuideId = btn.getAttribute('data-a2hs-guide');
        fillSheetContent();
      });
    });
    body.querySelector('[data-a2hs-reset]')?.addEventListener('click', () => {
      overrideGuideId = null;
      fillSheetContent();
    });
  }

  function openSheet() {
    if (isStandalone() || relatedInstalled) {
      toast('Already installed');
      overrideGuideId = null;
      lastFocus = document.activeElement;
      fillSheetContent();
      sheet.hidden = false;
      const closeBtn = panel.querySelector('[data-close-a2hs]');
      (closeBtn || panel).focus();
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
    dismissAutoTip({ permanent: true });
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
    if (!sheet.hidden) fillSheetContent();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    relatedInstalled = true;
    dismissAutoTip({ permanent: true });
    closeSheet();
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
  window.addEventListener('too:auth-changed', () => {
    syncAuthDismissState();
  });

  isInstalledRelatedApp().then((installed) => {
    relatedInstalled = installed;
    if (installed) dismissAutoTip({ permanent: true });
    else {
      showBannerIfEligible();
      syncAccountEntry();
    }
  });

  showBannerIfEligible();
  syncAccountEntry();
  // In case auth finished before this listener attached
  syncAuthDismissState();
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
