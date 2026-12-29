// Deletes a test installation: the Supabase project and the Vercel project the configuration names.
// IRREVERSIBLE. For test installations; never run it against a site you want to keep.
//
//   npm run setup:teardown -- --config install.json --dry-run          # shows what would be deleted
//   npm run setup:teardown -- --config install.json                    # asks for the project name
//   npm run setup:teardown -- --config install.json --confirm <name>   # non-interactive
//
// Environment: SUPABASE_ACCESS_TOKEN and (for Vercel) VERCEL_TOKEN. Only touches projects found under
// exactly the name/reference in the configuration.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXPERIMENTAL_WARNING, parseInstallArgs, validateConfig } from './install-lib.mjs';
import { runTeardown } from './install-run.mjs';
import { createAsk, realDeps } from './install-node.mjs';

const args = parseInstallArgs(process.argv.slice(2));
if (args.help || !args.config || args.unknown.length) {
  console.error(EXPERIMENTAL_WARNING + '\n\nUsage: npm run setup:teardown -- --config <file> [--dry-run] [--confirm <project name>]' + (args.unknown.length ? `\nUnknown: ${args.unknown.join(' ')}` : ''));
  process.exit(args.help ? 0 : 2);
}
let raw;
try {
  raw = JSON.parse(readFileSync(resolve(args.config), 'utf8'));
} catch (e) {
  console.error(`Could not read the configuration: ${e.message}`);
  process.exit(2);
}
const { config, errors } = validateConfig(raw);
if (errors.length) {
  console.error(`The configuration has errors:\n- ${errors.join('\n- ')}`);
  process.exit(2);
}
if (!args.dryRun && !args.confirm && !process.stdin.isTTY) {
  console.error('Without a terminal, --confirm <project name> (or --dry-run) is required.');
  process.exit(2);
}
try {
  const deps = { ...realDeps({ cwd: process.cwd() }), ask: createAsk() };
  await runTeardown({ config, env: process.env, deps, confirm: args.confirm, dryRun: args.dryRun });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
