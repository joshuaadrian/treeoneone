#!/usr/bin/env node
/**
 * Fail if any inline <script> in public/*.html lacks a matching sha256 in
 * dist/_headers (enforced + report-only), or if inline event handlers appear.
 * Run: npm run build && node scripts/test-csp-inline.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collectInlineScriptHashes,
  findInlineEventHandlers,
  listHtmlFiles,
  assertCspHeadersHaveHashes,
  extractInlineScripts,
  hashToken,
} from './csp-inline.mjs';

const root = process.cwd();
const publicDir = join(root, 'public');
const headersPath = join(root, 'dist', '_headers');

function check(label, fn) {
  try {
    fn();
    console.log(`  ok  ${label}`);
  } catch (err) {
    console.error(`  FAIL ${label}`);
    throw err;
  }
}

console.log('csp-inline');

check('no inline event handlers in public HTML', () => {
  for (const file of listHtmlFiles(publicDir)) {
    const hits = findInlineEventHandlers(readFileSync(file, 'utf8'));
    assert.equal(hits.length, 0, `${file}: ${hits.join('; ')}`);
  }
});

check('dist/_headers exists (run npm run build first)', () => {
  assert.ok(existsSync(headersPath), 'missing dist/_headers — run npm run build');
});

const { tokens, byFile } = collectInlineScriptHashes(publicDir, root);
const headers = readFileSync(headersPath, 'utf8');

check('at least one inline script is hashed (theme FOUC guard)', () => {
  assert.ok(tokens.length >= 1, 'expected ≥1 inline script hash');
  const indexTokens = byFile.get('public/index.html') || [];
  assert.ok(indexTokens.length >= 1, 'index.html must have an inline theme script');
});

check('enforced + report-only CSP include every inline script hash', () => {
  assertCspHeadersHaveHashes(headers, tokens);
});

check('hash matches current index.html theme script body', () => {
  const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
  const bodies = extractInlineScripts(html);
  assert.ok(bodies.length >= 1);
  const expected = hashToken(bodies[0]);
  assert.ok(
    headers.includes(expected),
    `stale or missing hash — expected ${expected} in dist/_headers`
  );
});

check("script-src has no 'unsafe-inline'", () => {
  const csp = headers.match(/Content-Security-Policy(?:-Report-Only)?:[^\n]+/gi) || [];
  for (const line of csp) {
    assert.ok(
      !/\bscript-src\b[^;]*'unsafe-inline'/.test(line),
      line.slice(0, 120)
    );
  }
});

check('style-src keeps unsafe-inline (MW + a few style= attrs)', () => {
  const csp = headers.match(/Content-Security-Policy:[^\n]+/i);
  assert.ok(csp, 'enforced CSP missing');
  assert.match(csp[0], /style-src[^;]*'unsafe-inline'/);
});

console.log('\nAll csp-inline checks passed.');
