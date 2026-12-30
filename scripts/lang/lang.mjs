// Installs and removes language packs. English is always built in.
//
//   npm run lang:list                  packs in language-packs/, which are installed, how complete they are
//   npm run lang:add sv                install a pack from language-packs/
//   npm run lang:add ./downloads/de    check a downloaded pack, copy it in and install it (--replace overwrites)
//   npm run lang:remove sv             uninstall (the folder and the site's own content are kept)
//   npm run lang:check [sv]            check one pack, or all of them
//   npm run lang:check -- sv --complete   also list what is missing, and fail if anything is (before a release)
//   npm run lang:generate              rebuild the generated files (-- --all or -- --none: used by the tests)
//
// Nothing changes on the site until it has been built and deployed again, functions included.
// Exit 0 = done, 1 = a problem with a pack (or, with --complete, something missing), 2 = wrong usage.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { availablePacks, checkPack, importPack, PACKS_DIR, readEnglish, readInstalled, setInstalled, writeGenerated } from './lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [command, ...rest] = process.argv.slice(2);
const flags = rest.filter((a) => a.startsWith('--'));
const args = rest.filter((a) => !a.startsWith('--'));
const REDEPLOY = 'Build and deploy the site and the edge functions again for the change to be visible.';

function usage() {
  console.error('Usage: lang.mjs list | add <code or folder> [--replace] | remove <code> | set <code …|none> | check [code] [--complete] | generate [--all | --none]');
  process.exit(2);
}

function check(codes, complete) {
  const english = readEnglish(root);
  let ok = true;
  for (const code of codes) {
    const r = checkPack(join(root, PACKS_DIR, code), english);
    console.log(`${code}: ${r.errors.length ? 'has errors' : `ok, ${r.completeness} % translated`}`);
    for (const e of r.errors) console.log(`  - ${e}`);
    if (r.errors.length) ok = false;
    if (complete && r.missing.length) {
      console.log(`  missing, shown in English (${r.missing.length}):`);
      for (const m of r.missing) console.log(`  - ${m}`);
      ok = false;
    }
  }
  return ok;
}

const allowedFlags = { add: ['--replace'], check: ['--complete'], generate: ['--all', '--none'] }[command] ?? [];
if (flags.some((f) => !allowedFlags.includes(f))) usage();

try {
  const installed = readInstalled(root);
  if (command === 'list' && !args.length) {
    const english = readEnglish(root);
    console.log('en: built in');
    for (const code of availablePacks(root)) {
      const r = checkPack(join(root, PACKS_DIR, code), english);
      console.log(`${code}: ${installed.includes(code) ? 'installed' : 'not installed'}, ${r.errors.length ? 'has errors (npm run lang:check)' : `${r.completeness} % translated`}`);
    }
  } else if (command === 'add' && args.length === 1) {
    const code = /[/\\.]/.test(args[0]) ? importPack(root, args[0], { replace: flags.includes('--replace') }) : args[0];
    setInstalled(root, [...installed, code]);
    console.log(`"${code}" is installed. ${REDEPLOY}`);
  } else if (command === 'remove' && args.length === 1) {
    if (!installed.includes(args[0])) throw new Error(args[0] === 'en' ? 'English is built in and cannot be removed' : `"${args[0]}" is not installed`);
    setInstalled(root, installed.filter((c) => c !== args[0]));
    console.log(`"${args[0]}" is removed. Courses and pages written in it are kept. ${REDEPLOY}`);
  } else if (command === 'set' && args.length) {
    const list = setInstalled(root, args[0] === 'none' ? [] : args);
    console.log(`Installed besides English: ${list.join(', ') || 'none'}`);
  } else if (command === 'check' && args.length <= 1) {
    if (args[0] && !availablePacks(root).includes(args[0])) throw new Error(`There is no pack for "${args[0]}"`);
    if (!check(args.length ? args : availablePacks(root), flags.includes('--complete'))) process.exitCode = 1;
  } else if (command === 'generate' && !args.length) {
    writeGenerated(root, flags.includes('--all') ? availablePacks(root) : flags.includes('--none') ? [] : installed);
    console.log('Generated files are up to date.');
  } else usage();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
