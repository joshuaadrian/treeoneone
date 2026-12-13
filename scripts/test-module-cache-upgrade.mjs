#!/usr/bin/env node
/**
 * TOO-12: simulate a returning user with a stale SW-cached austin.js,
 * then confirm the new deploy recovers (versioned imports + new SW +
 * controllerchange reload) with no module export errors.
 *
 * Also smoke-tests the live production site in Chromium + WebKit
 * (iPhone emulation).
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium, webkit, devices } from 'playwright-core';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const LIVE = process.env.TOO_LIVE_URL || 'https://treeoneone.org';
const PREV = process.env.TOO_PREV_URL || 'https://ed2510ff.treeoneone.pages.dev';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Minimal "previous" app that imports withAustinDefault from unversioned austin.js */
const OLD_AUSTIN = `export const AUSTIN = { lat: 30.2672, lng: -97.7431 };
export function distanceKm() { return 0; }
export function isFarFromAustin() { return false; }
// intentionally missing withAustinDefault — mimics pre-TOO-9/10 stale cache
`;

const OLD_APP = `import { withAustinDefault } from './austin.js';
console.log('old-app-boot', typeof withAustinDefault);
document.getElementById('status').textContent = 'booted:' + typeof withAustinDefault;
`;

const OLD_SW = `const CACHE = 'treeoneone-shell-OLD-POISON';
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.put('/scripts/austin.js', new Response(${JSON.stringify(OLD_AUSTIN)}, {
      headers: { 'Content-Type': 'application/javascript' },
    }));
    await cache.put('/scripts/app.js', new Response(${JSON.stringify(OLD_APP)}, {
      headers: { 'Content-Type': 'application/javascript' },
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/scripts/')) {
    event.respondWith(
      caches.match(event.request).then((c) => c || fetch(event.request))
    );
  }
});
`;

const OLD_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>poison</title></head>
<body>
  <div id="status">loading</div>
  <script type="module" src="/scripts/app.js"></script>
  <script>
    navigator.serviceWorker.register('/sw.js');
  </script>
</body></html>`;

function serveDist(modeRef) {
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let path = url.pathname === '/' ? '/index.html' : url.pathname;

    if (modeRef.mode === 'poison') {
      if (path === '/index.html' || path === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' });
        res.end(OLD_HTML);
        return;
      }
      if (path === '/sw.js') {
        res.writeHead(200, {
          'Content-Type': 'application/javascript',
          'Cache-Control': 'no-cache',
          'Service-Worker-Allowed': '/',
        });
        res.end(OLD_SW);
        return;
      }
      if (path === '/scripts/austin.js') {
        res.writeHead(200, {
          'Content-Type': 'application/javascript',
          'Cache-Control': 'no-cache',
        });
        res.end(OLD_AUSTIN);
        return;
      }
      if (path === '/scripts/app.js') {
        res.writeHead(200, {
          'Content-Type': 'application/javascript',
          'Cache-Control': 'no-cache',
        });
        res.end(OLD_APP);
        return;
      }
    }

    // New deploy from dist/
    const file = join(DIST, path.replace(/^\//, ''));
    if (!existsSync(file) || !file.startsWith(DIST)) {
      // SPA fallback
      const index = join(DIST, 'index.html');
      if (existsSync(index) && !path.includes('.')) {
        res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' });
        res.end(readFileSync(index));
        return;
      }
      res.writeHead(404);
      res.end('missing');
      return;
    }
    const ext = extname(file);
    const headers = {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control':
        path === '/sw.js' || path === '/index.html' || !url.searchParams.has('v')
          ? 'no-cache'
          : 'public, max-age=31536000, immutable',
    };
    if (path === '/sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    res.end(readFileSync(file));
  });
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

async function runUpgradeSimulation(browserType, label) {
  assert(existsSync(join(DIST, 'scripts/app.js')), 'dist/ missing — run npm run build first');
  const appJs = readFileSync(join(DIST, 'scripts/app.js'), 'utf8');
  assert(
    /from ['"]\.\/austin\.js\?v=/.test(appJs),
    'dist app.js must import austin.js with ?v='
  );

  const modeRef = { mode: 'poison' };
  const server = serveDist(modeRef);
  const origin = await listen(server);
  const browser = await browserType.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  // Phase 1: install poison SW + confirm the classic failure
  await page.goto(origin + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const poisoned = errors.some((e) => /withAustinDefault|does not provide an export/i.test(e));
  assert(poisoned, `${label}: expected poison phase SyntaxError for withAustinDefault`);
  console.log(`  [${label}] poison phase reproduced export error`);

  // Phase 2: flip origin to new dist; reload so new SW installs + controllerchange
  modeRef.mode = 'fixed';
  errors.length = 0;
  let reloaded = false;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) reloaded = true;
  });

  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  // Wait for SW update + controllerchange reload
  await page.waitForTimeout(2500);
  try {
    await page.waitForFunction(
      () => {
        const el = document.querySelector('#app, #map, body.too-ready, [data-too-boot]');
        return Boolean(el) || document.body?.innerText?.length > 20;
      },
      { timeout: 12000 }
    );
  } catch {
    /* body may still render without those hooks */
  }

  const stillBroken = errors.some((e) =>
    /withAustinDefault|does not provide an export|Failed to fetch dynamically imported module/i.test(
      e
    )
  );
  assert(!stillBroken, `${label}: still seeing module errors after upgrade: ${errors.join(' | ')}`);

  // Confirm versioned module graph requested
  const versionedHit = await page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    return {
      controller: Boolean(navigator.serviceWorker.controller),
      regs: regs.length,
      cacheNames: await caches.keys(),
    };
  });
  console.log(`  [${label}] recovered controller=${versionedHit.controller} caches=${versionedHit.cacheNames.join(',')}`);
  assert(
    versionedHit.cacheNames.some((n) => /treeoneone-shell-2\.0\.0-/.test(n)),
    `${label}: expected new shell cache after upgrade`
  );

  await browser.close();
  server.close();
  console.log(`  [${label}] upgrade path OK (reloadObserved=${reloaded})`);
}

async function runLiveSmoke(browserType, label, opts = {}) {
  const browser = await browserType.launch({ headless: true });
  const context = opts.device
    ? await browser.newContext({ ...devices[opts.device] })
    : await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto(LIVE + '/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(2000);

  const moduleErr = errors.filter((e) =>
    /withAustinDefault|does not provide an export|Failed to fetch dynamically imported module|SyntaxError/i.test(
      e
    )
  );
  assert(moduleErr.length === 0, `${label} live module errors: ${moduleErr.join(' | ')}`);

  const boot = await page.evaluate(() => ({
    hasAppScript: Boolean(document.querySelector('script[type="module"][src*="app.js"]')),
    src: document.querySelector('script[type="module"][src*="app.js"]')?.src || '',
    bodyText: (document.body?.innerText || '').slice(0, 200),
  }));
  assert(/[?&]v=2\.0\.0-7e2927d/.test(boot.src), `${label}: live app.js not versioned: ${boot.src}`);
  console.log(`  [${label}] live OK src=${boot.src.split('/').pop()}`);

  // Confirm previous deploy still has unversioned imports (documents the bug class)
  if (opts.checkPrev) {
    const prev = await context.newPage();
    const prevSrc = await prev.goto(PREV + '/scripts/app.js', { waitUntil: 'networkidle' });
    const text = await prevSrc.text();
    assert(
      text.includes("from './austin.js'") && !text.includes("from './austin.js?v="),
      'previous deploy should still show unversioned imports'
    );
    console.log(`  [${label}] previous deploy still unversioned (as expected)`);
    await prev.close();
  }

  await browser.close();
}

async function main() {
  console.log('TOO-12 module cache upgrade verification');
  console.log(`  live=${LIVE}`);

  console.log('\n1) Local upgrade simulation (Chromium)');
  await runUpgradeSimulation(chromium, 'chromium');

  console.log('\n2) Local upgrade simulation (WebKit)');
  await runUpgradeSimulation(webkit, 'webkit');

  console.log('\n3) Live production smoke (Chromium)');
  await runLiveSmoke(chromium, 'chromium-live', { checkPrev: true });

  console.log('\n4) Live production smoke (WebKit iPhone 13)');
  await runLiveSmoke(webkit, 'webkit-iphone', { device: 'iPhone 13' });

  console.log('\nAll TOO-12 checks passed.');
}

main().catch((err) => {
  console.error('\nFAILED:', err.message || err);
  process.exit(1);
});
