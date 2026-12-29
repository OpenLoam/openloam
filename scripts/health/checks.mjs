// Nightly health checks against production (run by .github/workflows/health-check.yml).
// Read-only calls. Writes a markdown report to $HEALTH_REPORT and
// exits with code 1 if any check failed. See scripts/health/README.md.
//
// Environment: SITE_URL, SUPABASE_URL, SUPABASE_ANON_KEY (required)
//        SUPABASE_DB_URL (table list from the database, otherwise from the migrations)
//        SUPABASE_ACCESS_TOKEN + SUPABASE_PROJECT_ID (Security Advisor)
//        DISCORD_BOT_TOKEN + DISCORD_GUILD_ID, STRIPE_READONLY_KEY (optional)
//        GH_TOKEN + GITHUB_REPOSITORY (latest deploy/backup in GitHub Actions; set by the workflow)
//        HEALTH_BACKUP_WORKFLOW (optional: workflow file for the backup, or off/none/false/no/- to skip)

import { appendFileSync } from 'node:fs';
import { createChecks, checkWorkflowRuns, clip } from './lib.mjs';

const env = process.env;
const results = [];

const ok = (section, name, detail = '') => results.push({ section, name, status: 'ok', detail });
const fail = (section, name, detail = '') => results.push({ section, name, status: 'fail', detail });
const warn = (section, name, detail = '') => results.push({ section, name, status: 'warn', detail });

for (const key of ['SITE_URL', 'SUPABASE_URL', 'SUPABASE_ANON_KEY']) {
  if (!env[key]) {
    console.error(`${key} is missing`);
    process.exit(2);
  }
}

const { get, anonSelect, checkSite, checkEdgeFunctions, checkAnonLeaks, checkSchemaVersion, checkCron } =
  createChecks({ env, ok, fail, warn }); // shared with scripts/setup/verify-install.mjs
const SB = env.SUPABASE_URL.replace(/\/$/, '');

// ---------- 4. Supabase Security Advisor ----------
async function checkAdvisors() {
  const S = 'Security Advisor';
  if (!env.SUPABASE_ACCESS_TOKEN || !env.SUPABASE_PROJECT_ID) {
    warn(S, 'skipped', 'SUPABASE_ACCESS_TOKEN/SUPABASE_PROJECT_ID missing');
    return;
  }
  const r = await get(`https://api.supabase.com/v1/projects/${env.SUPABASE_PROJECT_ID}/advisors/security`, {
    headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` },
  });
  if (r.status !== 200) {
    warn(S, 'could not be fetched', `HTTP ${r.status} ${clip(r.text, 80)}`);
    return;
  }
  let lints = [];
  try {
    lints = JSON.parse(r.text).lints ?? [];
  } catch {
    warn(S, 'could not be parsed', clip(r.text, 80));
    return;
  }
  const errors = lints.filter((l) => l.level === 'ERROR');
  const warns = lints.filter((l) => l.level === 'WARN');
  for (const l of errors) fail(S, clip(l.name ?? l.title, 60), clip(l.detail ?? l.description ?? '', 160));
  for (const l of warns) warn(S, clip(l.name ?? l.title, 60), clip(l.detail ?? l.description ?? '', 160));
  if (!errors.length) ok(S, 'no ERROR findings', `${warns.length} warnings`);
}

// ---------- 5. External APIs ----------
async function checkExternal() {
  const S = 'External APIs';
  // The server ID is normally set in Admin → Connections (public key in admin_settings)
  let guildId = env.DISCORD_GUILD_ID;
  if (!guildId && env.DISCORD_BOT_TOKEN) {
    const r = await anonSelect('admin_settings?select=value&key=eq.discord_guild_id');
    guildId = String(r.rows?.[0]?.value ?? '').replace(/\D/g, '');
  }
  if (env.DISCORD_BOT_TOKEN && guildId) {
    const r = await get(`https://discord.com/api/v10/guilds/${guildId}`, {
      headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` },
    });
    if (r.status === 200) ok(S, 'Discord', 'the bot reaches the server');
    else fail(S, 'Discord', `HTTP ${r.status} — ${r.status === 401 ? 'bot token invalid' : r.status === 403 || r.status === 404 ? 'the bot is not on the server' : clip(r.text, 80)}`);
  } else {
    warn(S, 'Discord', 'skipped (DISCORD_BOT_TOKEN/DISCORD_GUILD_ID missing)');
  }
  if (env.STRIPE_READONLY_KEY) {
    const r = await get('https://api.stripe.com/v1/prices?limit=1', {
      headers: { Authorization: `Bearer ${env.STRIPE_READONLY_KEY}` },
    });
    if (r.status === 200) ok(S, 'Stripe', 'the API key works');
    else fail(S, 'Stripe', `HTTP ${r.status} ${clip(r.text, 80)}`);
  } else {
    warn(S, 'Stripe', 'skipped (STRIPE_READONLY_KEY missing)');
  }
}

// ---------- 6. Deploy and backup in GitHub Actions ----------
// The logic lives in checkWorkflowRuns (lib.mjs) so it can be tested.
const checkWorkflows = () => checkWorkflowRuns({ env, get, ok, fail, warn });

await checkSite();
await checkEdgeFunctions();
await checkAnonLeaks();
await checkSchemaVersion();
await checkCron({ lenient: true, discord: 'auto' }); // warning for names other than in cron.sql, error for 401/timeout/plain-text key
await checkAdvisors();
await checkExternal();
await checkWorkflows();

// ---------- Report ----------
const icon = { ok: '✅', warn: '⚠️', fail: '❌' };
let md = '';
for (const section of [...new Set(results.map((r) => r.section))]) {
  const rows = results.filter((r) => r.section === section);
  // Green rows in large sections are hidden for readability
  const shown = rows.length > 8 ? rows.filter((r) => r.status !== 'ok') : rows;
  const hidden = rows.length - shown.length;
  md += `\n### ${section}\n\n| | Check | Detail |\n|---|---|---|\n`;
  for (const r of shown) md += `| ${icon[r.status]} | ${r.name} | ${r.detail} |\n`;
  if (hidden) md += `| ✅ | ${hidden} more | OK |\n`;
}
if (env.HEALTH_REPORT) appendFileSync(env.HEALTH_REPORT, md);
console.log(md);

const failed = results.filter((r) => r.status === 'fail').length;
console.log(failed ? `${failed} check(s) failed` : 'All checks OK');
process.exit(failed ? 1 : 0);
