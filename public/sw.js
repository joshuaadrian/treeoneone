/* Build stamps CACHE + ASSET_V below (see scripts/build.mjs). */
const CACHE = '__BUILD_CACHE__';
const ASSET_V = '__ASSET_V__';
const SHELL = [
  '/',
  '/index.html',
  `/styles/fonts.css?v=${ASSET_V}`,
  `/styles/app.css?v=${ASSET_V}`,
  `/styles/direction-m3.css?v=${ASSET_V}`,
  `/vendor/material/material-web.js?v=${ASSET_V}`,
  `/scripts/app.js?v=${ASSET_V}`,
  `/scripts/theme.js?v=${ASSET_V}`,
  `/scripts/austin.js?v=${ASSET_V}`,
  `/scripts/avatar.js?v=${ASSET_V}`,
  `/scripts/image.js?v=${ASSET_V}`,
  `/scripts/geolocation.js?v=${ASSET_V}`,
  `/scripts/install.js?v=${ASSET_V}`,
  `/scripts/notifications.js?v=${ASSET_V}`,
  `/scripts/time.js?v=${ASSET_V}`,
  `/scripts/leaderboard.js?v=${ASSET_V}`,
  `/scripts/badges.js?v=${ASSET_V}`,
  `/scripts/ranks.js?v=${ASSET_V}`,
  `/scripts/app-badge.js?v=${ASSET_V}`,
  `/manifest.webmanifest?v=${ASSET_V}`,
  '/images/logo.svg',
  '/images/tree-one.webp',
  '/images/tree-two.webp',
  '/fonts/ag-snax-display.woff2',
  '/fonts/barlow-condensed-700.woff2',
  '/fonts/roboto-400.woff2',
  '/fonts/roboto-500.woff2',
  '/fonts/roboto-700.woff2',
  `/vendor/leaflet/leaflet.css?v=${ASSET_V}`,
  `/vendor/leaflet/leaflet.js?v=${ASSET_V}`,
  `/vendor/leaflet.markercluster/MarkerCluster.css?v=${ASSET_V}`,
  `/vendor/leaflet.markercluster/leaflet.markercluster.js?v=${ASSET_V}`,
];

self.addEventListener('install', (event) => {
  // Do not skipWaiting here — wait for the user to tap Refresh on the update snackbar.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'too:skipWaiting') {
    self.skipWaiting();
  }
});

function isNavigationOrHtml(request, url) {
  if (request.mode === 'navigate') return true;
  if (request.destination === 'document') return true;
  const path = url.pathname;
  if (path === '/' || path === '/index.html') return true;
  // Shareable spot + leaderboard deep links — treat as SPA shell
  if (path === '/spot' || path.startsWith('/spot/')) return true;
  if (path === '/leaderboard' || path.startsWith('/leaderboard/')) return true;
  const accept = request.headers.get('Accept') || '';
  if (accept.includes('text/html')) return true;
  return false;
}

function isManifest(url) {
  return url.pathname === '/manifest.webmanifest' || url.pathname.endsWith('.webmanifest');
}

function isScriptOrStyle(url) {
  return url.pathname.startsWith('/scripts/') || url.pathname.startsWith('/styles/');
}

function isVersionedAsset(url) {
  return url.searchParams.has('v');
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    // Offline fallback for navigations + /spot/* deep links
    if (request.mode === 'navigate' || isNavigationOrHtml(request, new URL(request.url))) {
      return (await cache.match('/index.html')) || (await cache.match('/'));
    }
    throw new Error('offline');
  }
}

/** Prefer network; if offline, fall back to cache. Never return stale over fresh network. */
async function networkFirstNoStoreUnversioned(request, url) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok && isVersionedAsset(url)) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

/**
 * Versioned JS/CSS are immutable — cache first, refresh in background.
 * Unversioned must never be served cache-first (caused production import mismatches).
 */
async function staleWhileRevalidateVersioned(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const fetching = fetch(request)
    .then((response) => {
      if (response && response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => cached);
  return cached || fetching;
}

async function cacheFirstImages(request, url) {
  const cached = await caches.match(request);
  const fetched = fetch(request)
    .then((response) => {
      if (
        response.ok &&
        (url.pathname.startsWith('/images') ||
          url.pathname.startsWith('/icons') ||
          url.pathname === '/apple-touch-icon.png' ||
          url.pathname === '/apple-touch-icon-precomposed.png' ||
          url.pathname === '/favicon.ico')
      ) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(request, copy));
      }
      return response;
    })
    .catch(() => cached);
  return cached || fetched;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Same-origin only. Map tiles (*.basemaps.cartocdn.com / OSM) are cross-origin and
  // intentionally not SW-cached — avoids filling the cache with tile pyramids;
  // the browser HTTP cache still applies.
  if (url.origin !== self.location.origin) return;

  // Always hit the network for the deploy probe — never serve from SW cache.
  if (url.pathname === '/version.json') {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // API: network-first; cache last /api/spots list for offline
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (
            response.ok &&
            url.pathname === '/api/spots' &&
            request.method === 'GET'
          ) {
            const cache = await caches.open(CACHE);
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(request);
          if (cached) return cached;
          throw new Error('offline');
        }
      })()
    );
    return;
  }

  // HTML navigations + web manifest + SW: network-first so deploys update on phones
  if (isNavigationOrHtml(request, url) || isManifest(url) || url.pathname === '/sw.js') {
    event.respondWith(networkFirst(request));
    return;
  }

  // JS/CSS: never cache-first for unversioned modules (import graph mismatches)
  if (isScriptOrStyle(url)) {
    if (isVersionedAsset(url)) {
      event.respondWith(staleWhileRevalidateVersioned(request));
    } else {
      event.respondWith(networkFirstNoStoreUnversioned(request, url));
    }
    return;
  }

  event.respondWith(cacheFirstImages(request, url));
});

const BADGE_DB = 'too-badge';
const BADGE_STORE = 'meta';
const BADGE_KEY = 'unread';

function openBadgeDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BADGE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BADGE_STORE)) db.createObjectStore(BADGE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('badge db open failed'));
  });
}

async function readUnreadCount() {
  try {
    const db = await openBadgeDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(BADGE_STORE, 'readonly');
      const req = tx.objectStore(BADGE_STORE).get(BADGE_KEY);
      req.onsuccess = () => resolve(Math.max(0, Number(req.result) || 0));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

async function writeUnreadCount(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  try {
    const db = await openBadgeDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(BADGE_STORE, 'readwrite');
      tx.objectStore(BADGE_STORE).put(n, BADGE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
  return n;
}

async function applyAppBadge(count) {
  const n = await writeUnreadCount(count);
  try {
    if (n > 0 && self.navigator?.setAppBadge) await self.navigator.setAppBadge(n);
    else if (n <= 0 && self.navigator?.clearAppBadge) await self.navigator.clearAppBadge();
  } catch {
    /* Badging API missing or denied */
  }
  return n;
}

async function bumpUnreadBadge(delta = 1, absolute = null) {
  if (absolute != null && Number.isFinite(Number(absolute))) {
    return applyAppBadge(Number(absolute));
  }
  const current = await readUnreadCount();
  return applyAppBadge(current + Math.max(0, Number(delta) || 0));
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'too:badge-set') {
    event.waitUntil(applyAppBadge(data.count));
  } else if (data.type === 'too:badge-clear') {
    event.waitUntil(applyAppBadge(0));
  }
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'TreeOneOne',
    body: 'Something happened on TreeOneOne.',
    url: '/#map',
  };
  try {
    if (event.data) {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    }
  } catch {
    try {
      data.body = event.data?.text() || data.body;
    } catch {
      /* ignore */
    }
  }

  event.waitUntil(
    (async () => {
      // iOS requires a visible notification for Web Push; badge is additive.
      const isNewSpot = data.type === 'new_spot' || data.type === 'test_push';
      if (isNewSpot) {
        if (data.unreadCount != null) await applyAppBadge(data.unreadCount);
        else await bumpUnreadBadge(data.badgeDelta != null ? data.badgeDelta : 1);
      }
      const unread = await readUnreadCount();
      await self.registration.showNotification(data.title || 'TreeOneOne', {
        body: data.body || '',
        icon: '/icons/icon-192.png',
        badge: '/icons/favicon-32x32.png',
        tag: data.spotId ? `spot-${data.spotId}` : data.type || 'treeoneone',
        renotify: true,
        data: {
          url:
            data.url ||
            (data.spotId ? `/spot/${encodeURIComponent(data.spotId)}` : '/#map'),
          spotId: data.spotId || null,
          type: data.type || null,
          unreadCount: unread,
        },
      });
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target =
    event.notification?.data?.url ||
    (event.notification?.data?.spotId
      ? `/spot/${encodeURIComponent(event.notification.data.spotId)}`
      : '/#map');
  const abs = new URL(target, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of clientsList) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(abs);
              return;
            } catch {
              /* fall through */
            }
          }
          client.postMessage({ type: 'too:open', url: abs });
          return;
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(abs);
      }
    })()
  );
});
