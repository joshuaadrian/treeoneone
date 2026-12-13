#!/usr/bin/env node
/**
 * Headless Chromium geolocation scenarios against the built static shell
 * with mocked /api/geocode. Run: node scripts/test-geolocation.mjs
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from 'playwright-core';

const root = join(process.cwd(), 'dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

function startServer() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname === '/api/geocode') {
          const lat = url.searchParams.get('lat');
          const lng = url.searchParams.get('lng');
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Permissions-Policy': 'geolocation=(self)',
          });
          res.end(
            JSON.stringify({
              address: '123 Test St, Austin, TX 78701',
              lat: Number(lat),
              lng: Number(lng),
            })
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ user: null, spots: [], usage: null }));
        return;
      }
      let path = url.pathname === '/' ? '/index.html' : url.pathname;
      const file = join(root, path.replace(/^\//, ''));
      if (!existsSync(file)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const body = readFileSync(file);
      res.writeHead(200, {
        'Content-Type': mime[extname(file)] || 'application/octet-stream',
        'Permissions-Policy': 'geolocation=(self)',
      });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function openSubmit(page, base, { primerSeen = true } = {}) {
  await page.addInitScript((seen) => {
    try {
      if (seen) localStorage.setItem('too_location_primer_seen', '1');
      else localStorage.removeItem('too_location_primer_seen');
    } catch {
      /* ignore */
    }
  }, primerSeen);

  // Keep submit form visible (auth gate otherwise hides it for signed-out users)
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'test-user',
          email: 'test@example.com',
          name: 'Test',
          role: 'user',
          status: 'active',
        },
      }),
    })
  );

  await page.goto(`${base}/#submit`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const form = document.getElementById('submitForm');
    const btn = document.getElementById('useLocationBtn');
    return form && !form.hidden && btn && btn.offsetParent !== null;
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function run() {
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error('dist/ missing — run npm run build first');
  }

  const { server, base } = await startServer();
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/local/bin/google-chrome',
    headless: true,
  });

  const results = [];

  try {
    {
      const context = await browser.newContext({
        geolocation: { latitude: 30.2849, longitude: -97.7341, accuracy: 40 },
        permissions: ['geolocation'],
      });
      const page = await context.newPage();
      await openSubmit(page, base);
      await page.click('#useLocationBtn');
      await page.waitForFunction(
        () =>
          document.querySelector('#lat')?.value &&
          /±40 m/.test(document.querySelector('#geoStatus')?.textContent || '')
      );
      const lat = await page.inputValue('#lat');
      const lng = await page.inputValue('#lng');
      const status = await page.textContent('#geoStatus');
      const address = await page.inputValue('#address');
      assert(Math.abs(Number(lat) - 30.2849) < 1e-6, `expected real lat, got ${lat}`);
      assert(Math.abs(Number(lng) - -97.7341) < 1e-6, `expected real lng, got ${lng}`);
      assert(/±40 m/.test(status), `expected accuracy in status: ${status}`);
      assert(/Test St/.test(address), `expected geocoded address: ${address}`);
      results.push('ok: real coords + geocode');
      await context.close();
    }

    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (_s, error) => {
          setTimeout(() => error({ code: 1, message: 'User denied Geolocation' }), 0);
        };
        navigator.permissions = {
          query: async (desc) =>
            desc.name === 'geolocation'
              ? { state: 'denied', onchange: null }
              : { state: 'prompt', onchange: null },
        };
      });
      await openSubmit(page, base);
      await page.click('#useLocationBtn');
      await page.waitForFunction(() =>
        /Location permission is off|Location Services/i.test(
          document.querySelector('#geoStatus')?.textContent || ''
        )
      );
      const lat = await page.inputValue('#lat');
      const address = await page.inputValue('#address');
      assert(lat === '', `denied must leave lat empty, got ${lat}`);
      assert(address === '' || address !== 'Austin, TX', `denied must not fill Austin: ${address}`);
      results.push('ok: permission denied');
      await context.close();
    }

    {
      const context = await browser.newContext({ permissions: ['geolocation'] });
      const page = await context.newPage();
      await page.addInitScript(() => {
        navigator.geolocation.getCurrentPosition = (success, error, opts) => {
          if (opts?.enableHighAccuracy) {
            setTimeout(() => error({ code: 3, message: 'Timeout expired' }), 5);
            return;
          }
          setTimeout(
            () =>
              success({
                coords: {
                  latitude: 30.25,
                  longitude: -97.75,
                  accuracy: 120,
                  altitude: null,
                  altitudeAccuracy: null,
                  heading: null,
                  speed: null,
                },
                timestamp: Date.now(),
              }),
            5
          );
        };
      });
      await openSubmit(page, base);
      await page.click('#useLocationBtn');
      await page.waitForFunction(() => document.querySelector('#lat')?.value === '30.25');
      const status = await page.textContent('#geoStatus');
      assert(/±120 m/.test(status), `expected retry accuracy: ${status}`);
      results.push('ok: timeout then retry');
      await context.close();
    }

    {
      const context = await browser.newContext({
        geolocation: { latitude: 30.3, longitude: -97.7, accuracy: 25 },
        permissions: ['geolocation'],
      });
      const page = await context.newPage();
      await page.route('**/api/geocode**', (route) =>
        route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Geocoder failed' }),
        })
      );
      await openSubmit(page, base);
      await page.click('#useLocationBtn');
      await page.waitForFunction(() => {
        const s = document.querySelector('#geoStatus')?.textContent || '';
        const lat = document.querySelector('#lat')?.value;
        return lat && (/type the street address/i.test(s) || /Got your location/i.test(s));
      }, { timeout: 20000 });
      const lat = await page.inputValue('#lat');
      const lng = await page.inputValue('#lng');
      const status = await page.textContent('#geoStatus');
      assert(Math.abs(Number(lat) - 30.3) < 1e-6, `kept lat: ${lat}`);
      assert(Math.abs(Number(lng) - -97.7) < 1e-6, `kept lng: ${lng}`);
      assert(/±25 m/.test(status), `accuracy after geocode fail: ${status}`);
      results.push('ok: geocode failure keeps GPS');
      await context.close();
    }

    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.addInitScript(() => {
        try {
          localStorage.removeItem('too_location_primer_seen');
        } catch {}
        Object.defineProperty(navigator, 'permissions', {
          configurable: true,
          value: {
            query: async (desc) =>
              desc.name === 'geolocation'
                ? { state: 'prompt', onchange: null }
                : { state: 'prompt', onchange: null },
          },
        });
        navigator.geolocation.getCurrentPosition = (success) => {
          setTimeout(
            () =>
              success({
                coords: {
                  latitude: 30.27,
                  longitude: -97.74,
                  accuracy: 15,
                  altitude: null,
                  altitudeAccuracy: null,
                  heading: null,
                  speed: null,
                },
                timestamp: Date.now(),
              }),
            5
          );
        };
      });
      await page.route('**/api/auth/me', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user: {
              id: 'test-user',
              email: 'test@example.com',
              name: 'Test',
              role: 'user',
              status: 'active',
            },
          }),
        })
      );
      await page.goto(`${base}/#submit`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const form = document.getElementById('submitForm');
        const btn = document.getElementById('useLocationBtn');
        return form && !form.hidden && btn && btn.offsetParent !== null;
      });
      // Clear again after app boot
      await page.evaluate(() => localStorage.removeItem('too_location_primer_seen'));
      await page.click('#useLocationBtn');
      await page.waitForSelector('#locationPrimerSheet:not([hidden])', { timeout: 10000 });
      await page.click('#locationPrimerAllow');
      await page.waitForFunction(() => document.querySelector('#lat')?.value === '30.27');
      results.push('ok: location primer then GPS');
      await context.close();
    }

    {
      const res = await fetch(`${base}/`);
      const pp = res.headers.get('permissions-policy') || '';
      assert(/geolocation=\(self\)/i.test(pp), `Permissions-Policy missing: ${pp}`);
      results.push('ok: Permissions-Policy header');
    }

    console.log(results.join('\n'));
    console.log('ALL_GEO_TESTS_PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error('GEO_TEST_FAILED', err);
  process.exit(1);
});
