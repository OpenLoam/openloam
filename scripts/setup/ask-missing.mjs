// Asks for what an install configuration does not say yet: who runs the site, and which languages
// it has besides English. Saves the answers in the file. Used by setup.command, also for an
// install.json from before a question existed. Asks nothing when every answer is there.
//
//   node scripts/setup/ask-missing.mjs install.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packChoices, readInstalled } from '../lang/lib.mjs';
import { askLanguages, askOnlyLanguage, askOwnerName } from './install-lib.mjs';
import { createAsk } from './install-node.mjs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/setup/ask-missing.mjs <install.json>');
  process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const config = JSON.parse(readFileSync(file, 'utf8'));
const ask = createAsk();
const save = () => writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);

config.site ??= {};
if (!config.site.ownerName) {
  config.site.ownerName = await askOwnerName(ask, config.site.name);
  save();
  console.log(`Site owner: ${config.site.ownerName}. Saved in ${file}.`);
}
const packs = packChoices(root);
if (config.languages === undefined && config.onlyLanguage === undefined && packs.length) {
  const only = await askOnlyLanguage(ask, packs);
  if (only) {
    config.onlyLanguage = only;
    save();
    console.log(`The only language: ${only}. Saved in ${file}.`);
  }
}
if (config.languages === undefined && !config.onlyLanguage && packs.length) {
  config.languages = await askLanguages(ask, packs, { installed: readInstalled(root) });
  save();
  console.log(`Languages: ${['en', ...config.languages].join(', ')}. Saved in ${file}.`);
}
