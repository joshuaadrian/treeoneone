#!/usr/bin/env node
/**
 * TOO-13: parser + Central formatter (CST and CDT), shared server helpers.
 */
import assert from 'node:assert/strict';
import {
  centralDayKey,
  centralDayUtcBounds,
  formatCentral as formatCentralServer,
  parseUtc as parseUtcServer,
  toD1UtcDatetime,
  toUtcIso,
  zonedTimeToUtc,
} from '../functions/lib/time.js';
import {
  formatCentral,
  formatRelativeCentral,
  parseUtc,
} from '../public/scripts/time.js';

function check(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    console.error(`  FAIL ${name}`);
    throw err;
  }
}

console.log('TOO-13 time helpers');

check('legacy D1 datetime without Z is UTC (client)', () => {
  const d = parseUtc('2026-12-13 02:53:00');
  assert.ok(d);
  assert.equal(d.toISOString(), '2026-12-13T02:53:00.000Z');
});

check('legacy D1 datetime without Z is UTC (server)', () => {
  const d = parseUtcServer('2026-12-13 02:53:00');
  assert.equal(toUtcIso(d), '2026-12-13T02:53:00.000Z');
});

check('ISO with Z parses unchanged', () => {
  assert.equal(
    parseUtc('2026-12-13T02:53:00Z')?.toISOString(),
    '2026-12-13T02:53:00.000Z'
  );
});

check('CST: Dec evening Central from UTC morning Dec 13', () => {
  // 2026-12-13 is CST (UTC-6)
  const label = formatCentral('2026-12-13 02:53:00');
  assert.equal(label, 'Dec 12, 2026, 8:53 PM CT');
  assert.equal(formatCentralServer('2026-12-13T02:53:00Z'), label);
});

check('CDT: summer evening Central', () => {
  // 2026-07-15 03:00 UTC = Jul 14, 10:00 PM CDT (UTC-5)
  const label = formatCentral('2026-07-15T03:00:00Z');
  assert.equal(label, 'Jul 14, 2026, 10:00 PM CT');
  assert.equal(formatCentralServer('2026-07-15 03:00:00'), label);
});

check('toUtcIso normalizes legacy strings', () => {
  assert.equal(toUtcIso('2026-12-13 03:07:12'), '2026-12-13T03:07:12.000Z');
  assert.equal(toUtcIso(null), null);
});

check('centralDayKey respects CST/CDT', () => {
  // 02:53 UTC on Dec 13 = still Dec 12 in Chicago
  assert.equal(centralDayKey(new Date('2026-12-13T02:53:00Z')), '2026-12-12');
  // 06:00 UTC on Dec 13 = midnight CST = Dec 13
  assert.equal(centralDayKey(new Date('2026-12-13T06:00:00Z')), '2026-12-13');
  // CDT: 04:59 UTC Jul 15 = still Jul 14
  assert.equal(centralDayKey(new Date('2026-07-15T04:59:00Z')), '2026-07-14');
  assert.equal(centralDayKey(new Date('2026-07-15T05:00:00Z')), '2026-07-15');
});

check('centralDayUtcBounds midnight Central', () => {
  const cst = centralDayUtcBounds('2026-12-12');
  assert.equal(cst.startIso, '2026-12-12T06:00:00.000Z');
  assert.equal(cst.endIso, '2026-12-13T06:00:00.000Z');
  assert.equal(cst.startD1, '2026-12-12 06:00:00');

  const cdt = centralDayUtcBounds('2026-07-14');
  assert.equal(cdt.startIso, '2026-07-14T05:00:00.000Z');
  assert.equal(cdt.endIso, '2026-07-15T05:00:00.000Z');
});

check('zonedTimeToUtc DST spring forward', () => {
  // 2026-03-08 02:00 does not exist CDT; 02:30 → after spring forward
  const before = zonedTimeToUtc(2026, 3, 8, 1, 30, 0);
  const after = zonedTimeToUtc(2026, 3, 8, 3, 0, 0);
  assert.ok(before.getTime() < after.getTime());
});

check('formatRelativeCentral recent', () => {
  const now = new Date('2026-12-13T03:00:00Z');
  assert.equal(
    formatRelativeCentral('2026-12-13T02:55:00Z', now),
    '5 min ago'
  );
  assert.equal(
    formatRelativeCentral('2026-12-13T01:00:00Z', now),
    '2 hr ago'
  );
});

check('toD1UtcDatetime', () => {
  assert.equal(toD1UtcDatetime('2026-12-13T02:53:00.000Z'), '2026-12-13 02:53:00');
});

console.log('\nAll TOO-13 time checks passed.');
