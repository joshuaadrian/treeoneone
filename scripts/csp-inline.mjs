/**
 * CSP helpers for inline <script> hashes (no 'unsafe-inline' for script-src).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const INLINE_SCRIPT_RE = /<script(?![^>]*\bsrc\s*=)([^>]*)>([\s\S]*?)<\/script>/gi;
const INLINE_HANDLER_RE =
  /\s+on(?:click|load|error|submit|change|input|focus|blur|keyup|keydown|keypress|touchstart|touchend|pointerdown|pointerup)\s*=\s*(['"])[\s\S]*?\1/gi;

export function sha256Base64(text) {
  return createHash('sha256').update(text, 'utf8').digest('base64');
}

export function hashToken(body) {
  return `'sha256-${sha256Base64(body)}'`;
}

/** Extract inline script bodies from HTML (excludes src= scripts). */
export function extractInlineScripts(html) {
  const bodies = [];
  INLINE_SCRIPT_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_SCRIPT_RE.exec(html))) {
    bodies.push(m[2]);
  }
  return bodies;
}

export function findInlineEventHandlers(html) {
  const hits = [];
  INLINE_HANDLER_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_HANDLER_RE.exec(html))) {
    hits.push(m[0].trim().slice(0, 80));
  }
  return hits;
}

export function listHtmlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.html'))
    .map((d) => join(dir, d.name));
}

/**
 * Collect unique sha256 CSP tokens for every inline script under htmlDir.
 * Returns { tokens: string[], byFile: Map<rel, string[]> }.
 */
export function collectInlineScriptHashes(htmlDir, root = process.cwd()) {
  const byFile = new Map();
  const tokenSet = new Set();
  for (const file of listHtmlFiles(htmlDir)) {
    const html = readFileSync(file, 'utf8');
    const tokens = extractInlineScripts(html).map(hashToken);
    byFile.set(relative(root, file), tokens);
    for (const t of tokens) tokenSet.add(t);
  }
  return { tokens: [...tokenSet].sort(), byFile };
}

/**
 * Inject (or replace) sha256 tokens into every script-src directive on CSP header lines.
 * Does not add 'unsafe-inline'.
 */
export function injectScriptHashesIntoHeaders(headersText, tokens) {
  if (!tokens.length) return headersText;
  const hashList = tokens.join(' ');
  return headersText.replace(
    /^([ \t]*(?:Content-Security-Policy(?:-Report-Only)?):[ \t]*.*?\bscript-src\b)([^;]*?)(;|$)/gim,
    (_, prefix, scriptSrc, end) => {
      const cleaned = scriptSrc
        .replace(/(?:^|\s)'sha256-[A-Za-z0-9+/=]+'/g, '')
        .replace(/\s+/g, ' ')
        .trimEnd();
      const spacer = cleaned.endsWith(' ') || cleaned.length === 0 ? '' : ' ';
      return `${prefix}${cleaned}${spacer}${hashList}${end}`;
    }
  );
}

/** Parse all script-src sha256 tokens present in a _headers file body. */
export function extractHeaderScriptHashes(headersText) {
  const found = new Set();
  const re =
    /^[ \t]*Content-Security-Policy(?:-Report-Only)?:[ \t]*.*?\bscript-src\b([^;]*)/gim;
  let m;
  while ((m = re.exec(headersText))) {
    const part = m[1];
    for (const h of part.matchAll(/'sha256-[A-Za-z0-9+/=]+'/g)) {
      found.add(h[0]);
    }
  }
  return found;
}

export function assertCspHeadersHaveHashes(headersText, requiredTokens) {
  const lines = headersText.split(/\r?\n/);
  const cspLines = lines.filter((l) =>
    /^\s*Content-Security-Policy(?:-Report-Only)?\s*:/i.test(l)
  );
  if (cspLines.length < 2) {
    throw new Error(
      `Expected both Content-Security-Policy and Content-Security-Policy-Report-Only in _headers (found ${cspLines.length})`
    );
  }
  const kinds = new Set();
  for (const line of cspLines) {
    if (/Content-Security-Policy-Report-Only/i.test(line)) kinds.add('report-only');
    else kinds.add('enforced');
    for (const token of requiredTokens) {
      if (!line.includes(token)) {
        throw new Error(`CSP line missing ${token}:\n  ${line.slice(0, 160)}…`);
      }
    }
    if (/\bscript-src\b[^;]*'unsafe-inline'/.test(line)) {
      throw new Error("script-src must not include 'unsafe-inline'");
    }
  }
  if (!kinds.has('enforced') || !kinds.has('report-only')) {
    throw new Error(
      `Missing CSP variant(s): need enforced + report-only, have ${[...kinds].join(', ')}`
    );
  }
}
