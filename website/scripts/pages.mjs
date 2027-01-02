#!/usr/bin/env node
// Writes the pages that come from the repository's documents (docs/, language-packs/*/help, CHANGELOG.md), so that
// nothing is copied by hand. Run by `npm run dev` and `npm run build`; the files it writes are not committed.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestVersion, toPage } from './pages-lib.mjs';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(site, '..');
const docs = join(site, 'src/content/docs');
const read = (path) => readFileSync(join(root, path), 'utf8');

/** The version that is shown, so that links to files on GitHub fit the text: the tag, if this is one. */
function currentRef() {
  if (process.env.SITE_REF) return process.env.SITE_REF;
  try {
    return execFileSync('git', ['describe', '--tags', '--exact-match'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch { return 'main'; }
}

/** Source in the repository ⇒ address here. */
const GUIDES = { 'docs/self-hosting.md': '/self-hosting/', 'docs/releasing.md': '/releasing/', 'CHANGELOG.md': '/changelog/' };
const helpFolders = [{ lang: 'en', dir: 'docs/help/en' }, ...readdirSync(join(root, 'language-packs'))
  .map((lang) => ({ lang, dir: `language-packs/${lang}/help` })).filter(({ dir }) => existsSync(join(root, dir)))];

const pages = { ...GUIDES };
const help = [];
for (const { lang, dir } of helpFolders) {
  for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith('.md')).sort()) {
    const topic = file.slice(0, -3);
    const address = `${lang === 'en' ? '' : `/${lang}`}/help/${topic}/`;
    pages[`${dir}/${file}`] = address;
    help.push({ source: `${dir}/${file}`, lang, topic, address });
  }
}

const ref = currentRef();
const write = (address, text) => {
  const file = join(docs, `${address.replace(/^\/|\/$/g, '')}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
// Only what this script has written: topics that are gone must not stay.
for (const { lang } of helpFolders) rmSync(join(docs, lang === 'en' ? '' : lang, 'help'), { recursive: true, force: true });
for (const [source, address] of Object.entries(GUIDES)) {
  // Two levels in the table of contents are enough for a long changelog.
  write(address, toPage(read(source), { source, pages, ref, extra: source === 'CHANGELOG.md' ? 'tableOfContents: { maxHeadingLevel: 2 }' : '' }));
}
// The menu follows the order of the topics in the app: courses first, then what comes later.
const topics = /HELP_TOPICS = \[([^\]]+)\]/.exec(read('src/lib/helpLinks.ts'))?.[1].match(/[a-z-]+/g) ?? [];
for (const { source, topic, address } of help) {
  const order = topics.includes(topic) ? topics.indexOf(topic) + 1 : 99;
  write(address, toPage(read(source), { source, pages, ref, extra: `sidebar: { order: ${order} }` }));
}

mkdirSync(join(site, 'src/assets/generated'), { recursive: true });
for (const f of readdirSync(join(root, 'docs/images')).filter((f) => f.endsWith('.png'))) cpSync(join(root, 'docs/images', f), join(site, 'src/assets/generated', f));
for (const f of ['openloam-logo-color.svg', 'openloam-logo-dark.svg']) cpSync(join(root, 'brand', f), join(site, 'src/assets/generated', f));
cpSync(join(root, 'brand/openloam-symbol-color.svg'), join(site, 'public/favicon.svg'));

writeFileSync(join(site, 'src/generated.json'), `${JSON.stringify({
  ref,
  version: latestVersion(read('CHANGELOG.md')),
  // The address that admin's "?" links use: <VITE_HELP_BASE_URL>/<language>/<topic>.
  helpRedirects: Object.fromEntries(help.map(({ lang, topic, address }) => [`/help/${lang}/${topic}`, address])),
}, null, 2)}\n`);
console.log(`${help.length + Object.keys(GUIDES).length} pages from the repository (${ref}).`);
