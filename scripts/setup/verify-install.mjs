// Checks an installation (new or existing). Read-only: GET/OPTIONS against the site and Supabase,
// `select` with the anon key and, when a database URL is given, read-only queries.
// Writes nothing, neither to the database nor to disk.
//
//   SITE_URL=https://my-site.example \
//   SUPABASE_URL=https://<ref>.supabase.co \
//   SUPABASE_ANON_KEY=<the anon key> \
//   [SUPABASE_DB_URL=postgresql://…] [CRON_SECRET=…] \
//   node scripts/setup/verify-install.mjs [--discord] [--no-db]
//
// Checks: the site answers, every edge function starts (OPTIONS ≠ 5xx), a leak test with the anon
// key against every table in public (scripts/health/public-tables.txt), no secret-like keys in
// admin_settings, and that admin_settings.schema_version is the latest migration in the repo.
// With SUPABASE_DB_URL also: the cron jobs from scripts/setup/cron.sql exist with the right
// schedule, Vault has cron_secret and project_url, no job has a secret in plain text, and (when
// CRON_SECRET is given) that the cron_secret in Vault has the same fingerprint. --discord also
// requires check-discord-comments.
//
// Secrets are never printed: only length and fingerprint (12 characters of SHA-256).
// Exit 0 = all green (warnings allowed), 1 = something failed, 2 = wrong usage.

import { createChecks } from '../health/lib.mjs';
import { parseArgs } from './verify-lib.mjs';

const env = process.env;
const args = parseArgs(process.argv.slice(2));
if (args.unknown.length) {
  console.error(`Unknown argument: ${args.unknown.join(' ')}. Allowed: --discord, --no-db`);
  process.exit(2);
}
for (const key of ['SITE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY']) {
  if (!env[key]) {
    console.error(`Missing ${key}`);
    process.exit(2);
  }
}

const results = [];
const ok = (section, name, detail = '') => results.push({ section, name, status: 'ok', detail });
const fail = (section, name, detail = '') => results.push({ section, name, status: 'fail', detail });
const warn = (section, name, detail = '') => results.push({ section, name, status: 'warn', detail });

const { checkSite, checkEdgeFunctions, checkAnonLeaks, checkSchemaVersion, checkCron } = createChecks({ env, ok, fail, warn });

await checkSite();
await checkEdgeFunctions();
await checkAnonLeaks();
await checkSchemaVersion();
await checkCron({ discord: args.discord, noDb: args.noDb, hintFingerprint: true, httpDays: 2 });

const icon = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL' };
for (const section of [...new Set(results.map((r) => r.section))]) {
  const rows = results.filter((r) => r.section === section);
  console.log(`\n${section}`);
  // Green rows in large sections are hidden to keep the output readable
  const shown = rows.length > 12 ? rows.filter((r) => r.status !== 'ok') : rows;
  for (const r of shown) console.log(`  ${icon[r.status]} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  if (shown.length < rows.length) console.log(`  OK   ${rows.length - shown.length} more`);
}
const failed = results.filter((r) => r.status === 'fail').length;
const warned = results.filter((r) => r.status === 'warn').length;
console.log(failed ? `\n${failed} check(s) failed, ${warned} warning(s)` : `\nAll checks OK (${warned} warning(s))`);
process.exit(failed ? 1 : 0);
