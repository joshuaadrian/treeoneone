#!/usr/bin/env node
/**
 * Auth PIN + anti-spam unit checks (no network).
 * Run: node scripts/test-auth-pin.mjs
 */
import assert from 'node:assert/strict';
import { generateLoginPin, loginPinMaxAttempts, loginTokenTtlMinutes } from '../functions/lib/auth.js';
import { timingSafeEqual, sha256 } from '../functions/lib/crypto.js';
import { isDisposableEmail } from '../functions/lib/disposable-emails.js';
import { AUTH_SEND_LIMITS, AUTH_VERIFY_LIMITS } from '../functions/lib/email-budget.js';
import { pinLoginEmail } from '../functions/lib/email.js';
import { SIGNUP_GEO_RULE } from '../functions/lib/signup-geo.js';

function check(label, fn) {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.error(`  FAIL ${label}`);
    throw err;
  }
}

console.log('PIN auth constants');

check('PIN is 4 digits zero-padded', () => {
  for (let i = 0; i < 40; i += 1) {
    const pin = generateLoginPin();
    assert.match(pin, /^\d{4}$/);
  }
});

check('TTL 10 minutes, max 5 attempts', () => {
  assert.equal(loginTokenTtlMinutes(), 10);
  assert.equal(loginPinMaxAttempts(), 5);
});

check('send / verify limits match product rules', () => {
  assert.deepEqual(AUTH_SEND_LIMITS, {
    emailPerHour: 3,
    emailPerDay: 6,
    ipPerHour: 5,
    ipPerDay: 20,
    emailCooldownSec: 60,
  });
  assert.deepEqual(AUTH_VERIFY_LIMITS, {
    failsPerEmailPerHour: 10,
    emailLockoutSec: 3600,
    failsPerIpPerHour: 20,
  });
});

check('timing-safe compare', async () => {
  const a = await sha256('1234');
  const b = await sha256('1234');
  const c = await sha256('9999');
  assert.equal(timingSafeEqual(a, b), true);
  assert.equal(timingSafeEqual(a, c), false);
  assert.equal(timingSafeEqual(a, a.slice(0, 10)), false);
});

check('PIN email has no magic-link URL', () => {
  const mail = pinLoginEmail({ pin: '0421', requestedAt: new Date('2026-12-13T20:00:00Z'), city: 'Austin, TX' });
  assert.match(mail.subject, /0421/);
  assert.match(mail.html, /0421/);
  assert.equal(/https?:\/\//i.test(mail.html), false);
  assert.equal(/https?:\/\//i.test(mail.text), false);
});

check('disposable domains blocked', () => {
  assert.equal(isDisposableEmail('a@mailinator.com'), true);
  assert.equal(isDisposableEmail('person@gmail.com'), false);
});

check('geo rule listed for report', () => {
  assert.equal(SIGNUP_GEO_RULE.mode, 'region');
  assert.equal(SIGNUP_GEO_RULE.country, 'US');
  assert.equal(SIGNUP_GEO_RULE.regionCode, 'TX');
  console.log(
    `  rule: mode=${SIGNUP_GEO_RULE.mode} country=${SIGNUP_GEO_RULE.country} regionCode=${SIGNUP_GEO_RULE.regionCode}`
  );
  console.log(`  message: ${SIGNUP_GEO_RULE.message}`);
  console.log(
    `  future austin: ${SIGNUP_GEO_RULE.austin.lat}, ${SIGNUP_GEO_RULE.austin.lng} r=${SIGNUP_GEO_RULE.austin.radiusKm}km`
  );
});

console.log('All auth-pin checks passed.');
