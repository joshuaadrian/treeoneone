#!/usr/bin/env node
/**
 * Self-check: near-query parsing + equirectangular vs haversine (Austin scale).
 */
import assert from 'node:assert/strict';
import {
  distanceMeters,
  nearDistanceBinds,
  parseNearQuery,
  spotDistanceExprSql,
  spotDistanceSelectSql,
} from '../functions/lib/spots.js';

function check(name, fn) {
  fn();
  console.log(`  ok  ${name}`);
}

console.log('spots distance helpers');

check('parseNearQuery accepts pair', () => {
  const p = new URLSearchParams({ nearLat: '30.27', nearLng: '-97.74' });
  const r = parseNearQuery(p);
  assert.equal(r.nearLat, 30.27);
  assert.equal(r.nearLng, -97.74);
});

check('parseNearQuery rejects lone param', () => {
  const r = parseNearQuery(new URLSearchParams({ nearLat: '30' }));
  assert.ok(r.error);
});

check('parseNearQuery rejects non-numeric', () => {
  const r = parseNearQuery(new URLSearchParams({ nearLat: 'x', nearLng: '1' }));
  assert.ok(r.error);
});

check('nearDistanceBinds triples lat for SQL', () => {
  assert.deepEqual(nearDistanceBinds(30, -97), [30, 30, -97]);
});

check('SQL fragments use three placeholders each', () => {
  const expr = spotDistanceExprSql();
  assert.equal((expr.match(/\?/g) || []).length, 3);
  const sel = spotDistanceSelectSql();
  assert.equal((sel.match(/\?/g) || []).length, 3);
});

check('equirectangular within ~2% of haversine at ~5 km', () => {
  const austin = { lat: 30.2672, lng: -97.7431 };
  const spot = { lat: 30.31, lng: -97.71 };
  const hav = distanceMeters(austin.lat, austin.lng, spot.lat, spot.lng);
  const k = 0.017453292519943295;
  const dLat = (spot.lat - austin.lat) * k;
  const dLng = Math.cos(austin.lat * k) * (spot.lng - austin.lng) * k;
  const eq = Math.round(6371000 * Math.sqrt(dLat * dLat + dLng * dLng));
  const rel = Math.abs(eq - hav) / hav;
  assert.ok(rel < 0.02, `expected eq≈hav, got ${eq} vs ${hav} (${rel})`);
});

console.log('ALL_SPOTS_DISTANCE_CHECKS_PASSED');