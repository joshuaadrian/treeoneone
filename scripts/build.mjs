#!/usr/bin/env node
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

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
/** Query param for static asset / icon cache-busting (also stamped into HTML + manifest). */
const assetV = buildId;

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });

function rewrite(filePath, transform) {
  const full = join(dest, filePath);
  if (!existsSync(full)) return;
  writeFileSync(full, transform(readFileSync(full, 'utf8')));
}

rewrite('sw.js', (text) => text.replaceAll('__BUILD_CACHE__', cacheName));

rewrite('index.html', (text) =>
  text
    .replaceAll('__ASSET_V__', assetV)
    .replace(
      /(<link rel="manifest" href="\/manifest\.webmanifest)(?:\?[^"]*)?(")/,
      `$1?v=${assetV}$2`
    )
);

rewrite('manifest.webmanifest', (text) => text.replaceAll('__ASSET_V__', assetV));

rewrite('scripts/app.js', (text) =>
  text.replace(
    /navigator\.serviceWorker\.register\(['"]\/sw\.js(?:\?[^'"]*)?['"]\)/,
    `navigator.serviceWorker.register('/sw.js?v=${assetV}')`
  )
);

console.log(`Built public/ → dist/ (cache ${cacheName}, assets v=${assetV})`);
