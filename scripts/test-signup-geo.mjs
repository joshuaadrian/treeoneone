#!/usr/bin/env node
/**
 * Unit tests for NEW-signup geo gate (simulated request.cf).
 * Run: node scripts/test-signup-geo.mjs
 */
import assert from 'node:assert/strict';
import {
  SIGNUP_GEO_RULE,
  evaluateSignupGeo,
  isGeoBypassEmail,
  parseGeoBypassEmails,
} from '../functions/lib/signup-geo.js';

function check(label, fn) {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.error(`  FAIL ${label}`);
    throw err;
  }
}

console.log('SIGNUP_GEO_RULE + evaluateSignupGeo');

check('rule is US + TX region mode with Austin coords reserved', () => {
  assert.equal(SIGNUP_GEO_RULE.mode, 'region');
  assert.equal(SIGNUP_GEO_RULE.country, 'US');
  assert.equal(SIGNUP_GEO_RULE.regionCode, 'TX');
  assert.equal(SIGNUP_GEO_RULE.austin.lat, 30.2672);
  assert.equal(SIGNUP_GEO_RULE.austin.lng, -97.7431);
  assert.match(SIGNUP_GEO_RULE.message, /Austin area/);
  assert.match(SIGNUP_GEO_RULE.message, /Texas/);
});

check('allows Austin-ish US/TX cf (city may be Dallas/Houston/SA)', () => {
  for (const city of ['Austin', 'Dallas', 'Houston', 'San Antonio']) {
    const r = evaluateSignupGeo({ country: 'US', regionCode: 'TX', city });
    assert.equal(r.allowed, true, city);
  }
});

check('blocks non-TX US (e.g. CA)', () => {
  const r = evaluateSignupGeo({ country: 'US', regionCode: 'CA', city: 'Los Angeles' });
  assert.equal(r.allowed, false);
  assert.equal(r.reason, 'region_mismatch');
});

check('blocks non-US', () => {
  const r = evaluateSignupGeo({ country: 'MX', regionCode: 'CMX' });
  assert.equal(r.allowed, false);
});

check('blocks missing cf', () => {
  assert.equal(evaluateSignupGeo(null).allowed, false);
  assert.equal(evaluateSignupGeo({}).allowed, false);
});

check('never trusts client-only lat/lng while in region mode', () => {
  // Even with Austin coords, region mode ignores them — only country+regionCode matter.
  const r = evaluateSignupGeo({
    country: 'US',
    regionCode: 'CA',
    latitude: '30.2672',
    longitude: '-97.7431',
  });
  assert.equal(r.allowed, false);
});

check('radius mode (future) uses haversine vs Austin', () => {
  const rule = { ...SIGNUP_GEO_RULE, mode: 'radius' };
  const inside = evaluateSignupGeo(
    { country: 'US', regionCode: 'TX', latitude: '30.27', longitude: '-97.74' },
    rule
  );
  assert.equal(inside.allowed, true);
  const far = evaluateSignupGeo(
    { country: 'US', regionCode: 'TX', latitude: '29.76', longitude: '-95.36' }, // Houston
    rule
  );
  assert.equal(far.allowed, false);
  assert.equal(far.reason, 'outside_radius');
});

check('SUPER_ADMIN_EMAILS + GEO_BYPASS_EMAILS bypass list', () => {
  const env = {
    SUPER_ADMIN_EMAILS: 'joshua@joshuaadrian.com',
    GEO_BYPASS_EMAILS: 'friend@example.com, Other@Example.COM',
  };
  const list = parseGeoBypassEmails(env);
  assert.ok(list.includes('joshua@joshuaadrian.com'));
  assert.ok(list.includes('friend@example.com'));
  assert.ok(list.includes('other@example.com'));
  assert.equal(isGeoBypassEmail(env, 'Joshua@JoshuaAdrian.com'), true);
  assert.equal(isGeoBypassEmail(env, 'stranger@example.com'), false);
});

console.log('All signup-geo checks passed.');
