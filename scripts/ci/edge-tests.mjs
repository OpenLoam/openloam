#!/usr/bin/env node
// Runs the edge functions' Deno tests: npm run test:edge
//
// The tests assume that all language packs are present, whatever the site has installed. The generated
// files are put back to the site's own choice afterwards, also when a test fails or the run is stopped.
// Needs Deno (https://deno.com). Extra arguments go to `deno test`, for example -- --filter coupon.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const run = (cmd, args, env = {}) => spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const generate = (...flags) => run(process.execPath, ['scripts/lang/lang.mjs', 'generate', ...flags]).status ?? 1;

// Ctrl-C stops Deno. This process goes on, so that the files are put back.
process.on('SIGINT', () => {});

let status = generate('--all');
if (status === 0) {
  // Without the root package.json, which belongs to the frontend. The edge runtime does not read it either.
  const tests = run('deno', ['test', '--allow-env', ...process.argv.slice(2), 'supabase/functions/'], { DENO_NO_PACKAGE_JSON: '1' });
  if (tests.error) console.error(`Could not run Deno: ${tests.error.message}. Install it from https://deno.com`);
  status = tests.status ?? 1;
}
process.exitCode = generate() || status;
