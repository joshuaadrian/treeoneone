#!/usr/bin/env node
import {
  cpSync,
  mkdirSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { execSync } from 'node:child_process';
import {
  collectInlineScriptHashes,
  injectScriptHashesIntoHeaders,
  assertCspHeadersHaveHashes,
  findInlineEventHandlers,
  listHtmlFiles,
} from './csp-inline.mjs';

const root = process.cwd();
const src = join(root, 'public');
const dest = join(root, 'dist');

if (!existsSync(src)) {
  console.error('public/ missing — nothing to build');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
let gitSha = 'local';
try {
  gitSha = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
} catch {
  /* offline / non-git */
}
const buildId = `${pkg.version}-${gitSha}`;
const cacheName = `treeoneone-shell-${buildId}`;
/** Query param for static asset / icon / ES module cache-busting. */
const assetV = buildId;

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });

function rewrite(filePath, transform) {
  const full = join(dest, filePath);
  if (!existsSync(full)) return;
  writeFileSync(full, transform(readFileSync(full, 'utf8')));
}

/** Append ?v= (or &v=) to a relative module specifier. */
function withAssetVersion(spec, v) {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return spec;
  if (/[?&]v=/.test(spec)) {
    return spec.replace(/([?&])v=[^&'"]*/, `$1v=${v}`);
  }
  return spec.includes('?') ? `${spec}&v=${v}` : `${spec}?v=${v}`;
}

/**
 * Rewrite static/dynamic relative import/export specifiers to include ?v=.
 * Covers: import … from './x', export … from './x', import('./x'), import './x'
 */
function rewriteModuleSpecifiers(text, v) {
  // from './path' | from "./path"  (import and export)
  text = text.replace(
    /(\b(?:from|import)\s*\(\s*)(['"])(\.?\.\/[^'"]+)\2(\s*\))/g,
    (_, pre, q, spec, post) => `${pre}${q}${withAssetVersion(spec, v)}${q}${post}`
  );
  text = text.replace(
    /(\bfrom\s+)(['"])(\.?\.\/[^'"]+)\2/g,
    (_, pre, q, spec) => `${pre}${q}${withAssetVersion(spec, v)}${q}`
  );
  // Side-effect: import './path'
  text = text.replace(
    /(\bimport\s+)(['"])(\.?\.\/[^'"]+)\2/g,
    (_, pre, q, spec) => `${pre}${q}${withAssetVersion(spec, v)}${q}`
  );
  return text;
}

/** Find relative module specifiers missing ?v= / &v= */
function findUnversionedRelativeImports(text) {
  const found = [];
  const patterns = [
    /\b(?:from|import)\s*\(\s*(['"])(\.?\.\/[^'"]+)\1/g,
    /\bfrom\s+(['"])(\.?\.\/[^'"]+)\1/g,
    /\bimport\s+(['"])(\.?\.\/[^'"]+)\1/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text))) {
      const spec = m[2];
      if (!/[?&]v=/.test(spec)) {
        found.push(spec);
      }
    }
  }
  return found;
}

function listJsFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, name.name);
    if (name.isDirectory()) out.push(...listJsFiles(full));
    else if (name.isFile() && name.name.endsWith('.js')) out.push(full);
  }
  return out;
}

// 1) Stamp SW cache name + asset version placeholders in SHELL URLs
rewrite('sw.js', (text) =>
  text.replaceAll('__BUILD_CACHE__', cacheName).replaceAll('__ASSET_V__', assetV)
);

// 1b) Tiny uncached version probe for client update checks
writeFileSync(
  join(dest, 'version.json'),
  `${JSON.stringify({ version: buildId }, null, 0)}\n`
);

// 2) Version every relative ES module import/export under dist/scripts
const scriptsDir = join(dest, 'scripts');
if (existsSync(scriptsDir)) {
  for (const file of listJsFiles(scriptsDir)) {
    const before = readFileSync(file, 'utf8');
    let next = rewriteModuleSpecifiers(before, assetV);
    // Also stamp SW register query + APP_BUILD on app.js
    if (file.replace(/\\/g, '/').endsWith('/scripts/app.js')) {
      next = next
        .replaceAll('__ASSET_V__', assetV)
        .replace(
          /navigator\.serviceWorker\.register\(['"]\/sw\.js(?:\?[^'"]*)?['"]\)/,
          `navigator.serviceWorker.register('/sw.js?v=${assetV}')`
        );
    }
    writeFileSync(file, next);
  }
}

// 3) Build-time guard: fail if any relative import still lacks ?v=
{
  const offenders = [];
  if (existsSync(scriptsDir)) {
    for (const file of listJsFiles(scriptsDir)) {
      const text = readFileSync(file, 'utf8');
      const missing = findUnversionedRelativeImports(text);
      for (const spec of missing) {
        offenders.push(`${relative(dest, file)}: ${spec}`);
      }
    }
  }
  if (offenders.length) {
    console.error('Build check failed: relative ES imports missing ?v= cache buster:');
    for (const line of offenders) console.error('  -', line);
    process.exit(1);
  }
}

rewrite('index.html', (text) =>
  text
    .replaceAll('__ASSET_V__', assetV)
    .replace(
      /(<link rel="manifest" href="\/manifest\.webmanifest)(?:\?[^"]*)?(")/,
      `$1?v=${assetV}$2`
    )
);

rewrite('manifest.webmanifest', (text) => text.replaceAll('__ASSET_V__', assetV));

// 4) CSP: hash every inline <script> in public HTML into enforced + report-only
{
  for (const file of listHtmlFiles(src)) {
    const handlers = findInlineEventHandlers(readFileSync(file, 'utf8'));
    if (handlers.length) {
      console.error(
        `Build check failed: inline event handlers in ${relative(root, file)}:`
      );
      for (const h of handlers) console.error(`  - ${h}`);
      process.exit(1);
    }
  }

  const { tokens, byFile } = collectInlineScriptHashes(src, root);
  const headersPath = join(dest, '_headers');
  if (!existsSync(headersPath)) {
    console.error('Build check failed: dist/_headers missing');
    process.exit(1);
  }
  let headers = readFileSync(headersPath, 'utf8');
  headers = injectScriptHashesIntoHeaders(headers, tokens);
  writeFileSync(headersPath, headers);
  try {
    assertCspHeadersHaveHashes(headers, tokens);
  } catch (err) {
    console.error(`Build check failed: CSP inline script hashes — ${err.message}`);
    process.exit(1);
  }
  if (tokens.length) {
    console.log(`CSP script-src hashes (${tokens.length}): ${tokens.join(' ')}`);
    for (const [file, fileTokens] of byFile) {
      if (fileTokens.length) console.log(`  ${file}: ${fileTokens.join(' ')}`);
    }
  }
}

console.log(`Built public/ → dist/ (cache ${cacheName}, assets v=${assetV})`);
