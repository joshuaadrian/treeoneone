/** Shared GPS helpers for submit + notification home pin. */

export const GEO_DENIED_HINT =
  'Location permission is off. On iPhone: Settings → Privacy & Security → Location Services → Safari Websites → While Using; then in Safari aA → Website Settings → Location → Allow. For the Home Screen app: Settings → Privacy & Security → Location Services (allow for the app). Then try again.';

export const GEO_UNAVAILABLE_HINT =
  'Couldn’t find your location. You can type the street address — map stays on Austin, TX.';

const PRIMER_STORAGE_KEY = 'too_location_primer_seen';

/**
 * @returns {'granted'|'denied'|'prompt'|'unknown'}
 */
export async function queryGeolocationPermission() {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state || 'unknown';
  } catch {
    return 'unknown';
  }
}

function hasSeenLocationPrimer() {
  try {
    return localStorage.getItem(PRIMER_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markLocationPrimerSeen() {
  try {
    localStorage.setItem(PRIMER_STORAGE_KEY, '1');
  } catch {
    /* private mode */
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
 * Friendly first-time primer before the real browser/iOS location prompt.
 * Resolves 'allow' | 'skip'. Never calls getCurrentPosition itself.
 * @param {{ context?: 'submit'|'nearby' }} [opts]
 * @returns {Promise<'allow'|'skip'>}
 */
export function showLocationPrimer(opts = {}) {
  const sheet = document.getElementById('locationPrimerSheet');
  const panel = sheet?.querySelector('.too-modal__panel');
  const tip = document.getElementById('locationPrimerTip');
  if (!sheet || !panel) return Promise.resolve('allow');

  const nearby = opts.context === 'nearby';
  const body = document.getElementById('locationPrimerBody');
  if (body) {
    body.textContent = nearby
      ? 'TreeOneOne only uses your location while you have the site open, to set a home pin for nearby-spot alerts. It never tracks you in the background.'
      : 'TreeOneOne only uses your location while you have the site open, to fill in the address of the branch you’re reporting. It never tracks you in the background.';
  }
  if (tip) {
    tip.textContent =
      'Tip: on iPhone choose “Allow While Using App” or “Allow Once”.';
  }

  return new Promise((resolve) => {
    const lastFocus = document.activeElement;
    let settled = false;

    function finish(choice) {
      if (settled) return;
      settled = true;
      markLocationPrimerSeen();
      sheet.hidden = true;
      document.removeEventListener('keydown', onKey);
      if (lastFocus && typeof lastFocus.focus === 'function') {
        try {
          lastFocus.focus();
        } catch {
          /* ignore */
        }
      }
      resolve(choice);
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish('skip');
        return;
      }
      trapFocus(panel, event);
    }

    sheet.hidden = false;
    document.addEventListener('keydown', onKey);
    const allowBtn = document.getElementById('locationPrimerAllow');
    const skipBtn = document.getElementById('locationPrimerSkip');
    allowBtn?.addEventListener('click', () => finish('allow'), { once: true });
    skipBtn?.addEventListener('click', () => finish('skip'), { once: true });
    sheet.querySelector('[data-close-location-primer]')?.addEventListener(
      'click',
      () => finish('skip'),
      { once: true }
    );
    (allowBtn || panel).focus();
  });
}

/**
 * Gate: denied → 'denied'; first-time prompt/unknown → primer;
 * granted or primer already seen → proceed to GPS.
 * Does not request location on its own (no page-load prompt).
 * @param {{ context?: 'submit'|'nearby' }} [opts]
 * @returns {Promise<'proceed'|'denied'|'skip'>}
 */
export async function ensureLocationConsent(opts = {}) {
  const permission = await queryGeolocationPermission();
  if (permission === 'denied') return 'denied';
  if (permission === 'granted') return 'proceed';
  // prompt | unknown — show primer once
  if (!hasSeenLocationPrimer()) {
    const choice = await showLocationPrimer(opts);
    if (choice === 'skip') return 'skip';
  }
  return 'proceed';
}

function getPosition(options) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      const err = new Error('Geolocation is not supported');
      err.code = 0;
      reject(err);
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

/**
 * High-accuracy first (~10s), then one low-accuracy retry on timeout /
 * unavailable. Does not swallow permission-denied.
 * @returns {Promise<GeolocationPosition>}
 */
export async function getCurrentPositionWithRetry() {
  if (!navigator.geolocation) {
    const err = new Error('Geolocation is not supported');
    err.code = 0;
    throw err;
  }

  try {
    return await getPosition({
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 0,
    });
  } catch (first) {
    const code = first?.code;
    if (code === 1) throw first; // PERMISSION_DENIED — do not retry
    if (code !== 2 && code !== 3 && code !== undefined) throw first;

    return getPosition({
      enableHighAccuracy: false,
      timeout: 20_000,
      maximumAge: 60_000,
    });
  }
}

export function formatAccuracy(meters) {
  if (!Number.isFinite(meters) || meters < 0) return null;
  const rounded = meters < 10 ? Math.round(meters) : Math.round(meters / 5) * 5;
  return `±${rounded} m`;
}

export function accuracyLabel(coords) {
  const acc = formatAccuracy(coords?.accuracy);
  return acc ? ` (${acc})` : '';
}
