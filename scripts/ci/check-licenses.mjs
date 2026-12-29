#!/usr/bin/env node
// Checks that every npm dependency in package-lock.json has a licence that can be
// combined with AGPL-3.0-only. Runs in the lint workflow on every PR.
// Run: npm run check:licenses
// A new licence to accept ⇒ ALLOWED_LICENSES in scripts/ci/license-lib.mjs
// (after checking compatibility); a single package ⇒ PACKAGE_EXCEPTIONS with a justification.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { findLicenseProblems } from './license-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));

const problems = findLicenseProblems(lock);
const count = Object.keys(lock.packages ?? {}).length - 1;

if (problems.length === 0) {
  console.log(`Licence check: ${count} packages, all with an accepted licence.`);
  process.exit(0);
}

console.error(`Licence check: ${problems.length} packages with a licence that is not accepted:\n`);
for (const p of problems) {
  const scope = p.dev ? 'dev ' : 'prod';
  const license = p.license ?? '(no licence in package-lock.json)';
  console.error(`  ${scope}  ${p.name}@${p.version ?? '?'}  ${license}`);
}
console.error(
  '\nCheck that the licence is compatible with AGPL-3.0-only. Add it to ALLOWED_LICENSES' +
    ' or the package to PACKAGE_EXCEPTIONS (scripts/ci/license-lib.mjs), or change the dependency.',
);
process.exit(1);
