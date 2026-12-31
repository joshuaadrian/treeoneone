#!/usr/bin/env node
/**
 * Bundle only the Material Web components TreeOneOne uses into a static ESM file.
 * Run after npm install: node scripts/vendor-material.mjs
 * Output: public/vendor/material/material-web.js (+ .css if any)
 */
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'public/vendor/material/material-web.js');
mkdirSync(dirname(outFile), { recursive: true });

const entry = `
import '@material/web/button/filled-button.js';
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/chips/filter-chip.js';
import '@material/web/chips/assist-chip.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/switch/switch.js';
import '@material/web/dialog/dialog.js';
import '@material/web/iconbutton/icon-button.js';
import '@material/web/icon/icon.js';
import '@material/web/list/list.js';
import '@material/web/list/list-item.js';
import '@material/web/divider/divider.js';
import '@material/web/progress/circular-progress.js';
import '@material/web/ripple/ripple.js';
import '@material/web/focus/md-focus-ring.js';
`;

const entryPath = join(root, 'scripts/.material-web-entry.js');
writeFileSync(entryPath, entry);

await build({
  entryPoints: [entryPath],
  bundle: true,
  format: 'esm',
  outfile: outFile,
  sourcemap: false,
  minify: true,
  target: ['es2022'],
  legalComments: 'none',
  // Keep CSS-in-JS that Material Web injects via constructable stylesheets.
  loader: { '.css': 'text' },
  logLevel: 'info',
});

console.log(`Wrote ${outFile}`);
