#!/usr/bin/env node
// Every link inside the built site must lead to a page that exists, and to a heading that exists on it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dist = resolve(import.meta.dirname, '../dist');
const fileFor = (path) => {
  const file = join(dist, decodeURIComponent(path));
  if (existsSync(file) && statSync(file).isFile()) return file;
  const index = join(file, 'index.html');
  return existsSync(index) ? index : null;
};
const cache = new Map();
const html = (file) => { if (!cache.has(file)) cache.set(file, readFileSync(file, 'utf8')); return cache.get(file); };

const wrong = new Set();
let links = 0;
for (const name of readdirSync(dist, { recursive: true }).filter((f) => f.endsWith('.html'))) {
  const page = `/${name.replaceAll('\\', '/').replace(/index\.html$/, '')}`;
  for (const [, raw] of html(join(dist, name)).matchAll(/\s(?:href|src)="([^"]*)"/g)) {
    const url = new URL(raw.replaceAll('&amp;', '&'), `https://site.invalid${page}`);
    if (url.host !== 'site.invalid') continue;
    links += 1;
    const file = fileFor(url.pathname);
    if (!file) wrong.add(`${page}: ${raw} (no such page)`);
    else if (url.hash.length > 1 && file.endsWith('.html') && !html(file).includes(`id="${decodeURIComponent(url.hash.slice(1))}"`)) wrong.add(`${page}: ${raw} (no such heading)`);
  }
}
if (wrong.size > 0) {
  console.error(`Broken links:\n${[...wrong].join('\n')}`);
  process.exit(1);
}
console.log(`${links} internal links checked.`);
