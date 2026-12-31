#!/usr/bin/env node
/**
 * Unit tests for GET /api/map-config (CARTO key → Voyager URL, else OSM).
 * Run: node scripts/test-map-config.mjs
 */
import assert from 'node:assert/strict';
import { onRequestGet } from '../functions/api/map-config.js';

async function check(label, fn) {
  try {
    await fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.error(`  FAIL ${label}`);
    throw err;
  }
}

async function getJson(env) {
  const res = await onRequestGet({
    request: new Request('https://treeoneone.org/api/map-config'),
    env: { ALLOWED_ORIGINS: 'https://treeoneone.org', ...env },
  });
  assert.equal(res.status, 200);
  return res.json();
}

console.log('map-config');

await check('without key returns OSM + fallback', async () => {
  const body = await getJson({});
  assert.equal(body.provider, 'osm');
  assert.match(body.url, /tile\.openstreetmap\.org/);
  assert.match(body.darkUrl, /tile\.openstreetmap\.org/);
  assert.match(body.fallbackUrl, /tile\.openstreetmap\.org/);
  assert.ok(!String(body.url).includes('key='));
});

await check('with key returns keyed Voyager + Dark Matter + OSM fallback', async () => {
  const body = await getJson({ CARTO_API_KEY: 'test-key-value' });
  assert.equal(body.provider, 'carto');
  assert.match(body.url, /basemaps\.cartocdn\.com\/rastertiles\/voyager_labels_under\//);
  assert.match(body.url, /\{r\}\.png/);
  assert.match(body.url, /[?&]key=test-key-value/);
  assert.match(body.darkUrl, /basemaps\.cartocdn\.com\/dark_all\//);
  assert.match(body.darkUrl, /[?&]key=test-key-value/);
  assert.match(body.attribution, /CARTO/);
  assert.match(body.fallbackUrl, /tile\.openstreetmap\.org/);
});

await check('blank key treated as missing', async () => {
  const body = await getJson({ CARTO_API_KEY: '   ' });
  assert.equal(body.provider, 'osm');
});

console.log('\nAll map-config checks passed.');
