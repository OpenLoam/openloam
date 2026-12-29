#!/usr/bin/env node
// Warns when a section was changed in only one of CLAUDE.md and its public version
// docs/CLAUDE.public.md. Never stops anything: the exit code is 0 also with warnings, since a
// change can rightly concern one file only. Runs in the lint workflow on every PR.
// Run: npm run check:claude-md [-- --base <ref>]   (default: origin/main; uncommitted changes count)
// Which sections are private, and the logic: scripts/ci/claude-md-lib.mjs.
// In a repository with only one CLAUDE.md there is nothing to compare, and the check does nothing.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findOneSided, warningCommand } from './claude-md-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FILES = { private: 'CLAUDE.md', public: 'docs/CLAUDE.public.md' };
const inActions = process.env.GITHUB_ACTIONS === 'true';

/** Output of git, or null if the command failed. */
function git(...args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function warn(file, line, title, message) {
  if (inActions) console.log(warningCommand({ file, line, title, message }));
  console.log(`  Warning: ${message}`);
}

const baseArg = process.argv.indexOf('--base');
const baseRef = baseArg === -1 ? 'origin/main' : process.argv[baseArg + 1];
if (!baseRef) {
  console.error('claude-md-sync: --base needs a git ref');
  process.exit(2);
}

const commit = git('rev-parse', '--verify', '--quiet', '--end-of-options', `${baseRef}^{commit}`)?.trim();
// What this branch changed, not what has happened on the base branch since.
const base = commit && (git('merge-base', commit, 'HEAD')?.trim() || commit);
const before = (file) => (base ? git('show', `${base}:${file}`) : null);
const has = (file) => existsSync(resolve(root, file));

if (!has(FILES.private) || !has(FILES.public)) {
  if (before(FILES.public) !== null && has(FILES.private)) {
    warn(FILES.private, 1, 'Public CLAUDE.md removed', `${FILES.public} exists in ${baseRef} but not here.`);
  } else {
    console.log('CLAUDE.md check: only one version in this repository, nothing to compare.');
  }
  process.exit(0);
}
if (!base) {
  warn(FILES.private, 1, 'CLAUDE.md check skipped', `the base ${baseRef} is not available, so CLAUDE.md and its public version were not compared.`);
  process.exit(0);
}

const texts = Object.fromEntries(Object.entries(FILES).map(([key, file]) => [
  key, { before: before(file), after: readFileSync(resolve(root, file), 'utf8') },
]));
if (texts.private.before === null || texts.public.before === null) {
  console.log(`CLAUDE.md check: one of the files is new since ${baseRef}, nothing to compare.`);
  process.exit(0);
}

const found = findOneSided(texts);
if (found.length === 0) {
  console.log(`CLAUDE.md check: no section changed in only one version (compared with ${baseRef}).`);
  process.exit(0);
}

console.log(`CLAUDE.md check: ${found.length} section(s) changed in only one version (compared with ${baseRef}).`);
for (const { changedIn, name, otherName, line } of found) {
  const other = changedIn === 'private' ? 'public' : 'private';
  warn(FILES[changedIn], line, 'CLAUDE.md in one version only',
    `"${name}" changed in ${FILES[changedIn]} but "${otherName}" did not change in ${FILES[other]}.`);
}
console.log(`\nIf the change matters to the other readers, make it in both files. ${FILES.public} is published: nothing about one particular site's operations.`);
