/* Build stamps CACHE + ASSET_V below (see scripts/build.mjs). */
const CACHE = '__BUILD_CACHE__';
const ASSET_V = '__ASSET_V__';
const SHELL = [
  '/',
  '/index.html',
  `/styles/app.css?v=${ASSET_V}`,
  `/scripts/app.js?v=${ASSET_V}`,
  `/scripts/austin.js?v=${ASSET_V}`,
  `/scripts/avatar.js?v=${ASSET_V}`,
  `/scripts/image.js?v=${ASSET_V}`,
  `/scripts/geolocation.js?v=${ASSET_V}`,
  `/scripts/install.js?v=${ASSET_V}`,
  `/scripts/notifications.js?v=${ASSET_V}`,
  `/scripts/time.js?v=${ASSET_V}`,
  `/scripts/leaderboard.js?v=${ASSET_V}`,
  `/scripts/badges.js?v=${ASSET_V}`,
  `/manifest.webmanifest?v=${ASSET_V}`,
  '/images/logo.svg',
  '/images/tree-one.webp',
  '/images/tree-two.webp',
  `/vendor/leaflet/leaflet.css?v=${ASSET_V}`,
  `/vendor/leaflet/leaflet.js?v=${ASSET_V}`,
  `/vendor/leaflet.markercluster/MarkerCluster.css?v=${ASSET_V}`,
  `/vendor/leaflet.markercluster/leaflet.markercluster.js?v=${ASSET_V}`,
];

self.addEventListener('install', (event) => {
  // Do not skipWaiting here — wait for the user to tap "Update ready".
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
    self.registration.showNotification(data.title || 'TreeOneOne', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/favicon-32x32.png',
      data: {
        url:
          data.url ||
          (data.spotId ? `/spot/${encodeURIComponent(data.spotId)}` : '/#map'),
        spotId: data.spotId || null,
        type: data.type || null,
      },
    })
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
