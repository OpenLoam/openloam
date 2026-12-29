// Pure helpers for scripts/setup/verify-install.mjs (tested in src/test/verifyInstall.test.ts).

// The cron jobs that cron.sql/cron-discord.sql schedule, read from the files so the repo is the
// only source: [{ jobname, schedule, fn }]. Finds rows of the form ('jobname', 'schedule', 'fn') in
// the VALUES list (cron.sql) and cron.schedule('jobname', 'schedule', … '/functions/v1/fn')
// (cron-discord.sql).
export function parseCronJobs(sql) {
  const jobs = [];
  for (const m of sql.matchAll(/\(\s*'([a-z0-9-]+)'\s*,\s*'([^']+)'\s*,\s*'([a-z0-9-]+)'\s*\)/g)) {
    jobs.push({ jobname: m[1], schedule: m[2], fn: m[3] });
  }
  for (const m of sql.matchAll(/cron\.schedule\(\s*'([a-z0-9-]+)'\s*,\s*'([^']+)'[\s\S]*?\/functions\/v1\/([a-z0-9-]+)'/g)) {
    jobs.push({ jobname: m[1], schedule: m[2], fn: m[3] });
  }
  return jobs;
}

// Arguments: --discord (also require check-discord-comments), --no-db (skip the database checks)
export function parseArgs(argv) {
  const known = new Set(['--discord', '--no-db']);
  const unknown = argv.filter((a) => !known.has(a));
  return { discord: argv.includes('--discord'), noDb: argv.includes('--no-db'), unknown };
}

// A job command that holds a secret in plain text, e.g. "Bearer 3fa9…" (≥ 32 hex characters)
// instead of a Vault lookup. Older jobs may have it (see docs/self-hosting.md).
export const commandHasPlainSecret = (command) => /bearer\s+['"]?[0-9a-f]{32,}/i.test(command ?? '');

// Compares the expected jobs with `cron.job` rows ({ jobname, schedule }). Returns
// { missing, wrongSchedule } so the report can point out exactly what is missing.
export function compareCronJobs(expected, actualRows) {
  const byName = new Map(actualRows.map((r) => [r.jobname, r]));
  const missing = [];
  const wrongSchedule = [];
  for (const job of expected) {
    const row = byName.get(job.jobname);
    if (!row) missing.push(job.jobname);
    else if (row.schedule !== job.schedule) wrongSchedule.push({ ...job, actual: row.schedule });
  }
  return { missing, wrongSchedule };
}

export const RENAME_NOTE = 'production jobs may have other names than in cron.sql until they are moved (see docs/self-hosting.md, section Cron jobs)';

// Judges cron.job rows ({ jobname, schedule, active, plain, fn }) against the expected jobs and
// gives [{ status: 'ok'|'warn'|'fail', name, detail }]. lenient (the health check): a job missing
// under its expected name but present under another name for the same function is a warning (a
// name difference), not an error. No job at all for the function, a disabled job, a plain-text key
// and duplicate jobs are always errors.
export function classifyCronJobs(expected, rows, { lenient = false } = {}) {
  const out = [];
  const byName = new Map(rows.map((r) => [r.jobname, r]));
  for (const job of expected) {
    let row = byName.get(job.jobname);
    if (!row) {
      const alt = lenient ? rows.find((r) => r.fn === job.fn) : undefined;
      if (alt) {
        if (!alt.active) out.push({ status: 'fail', name: job.jobname, detail: `the job ${alt.jobname} (for ${job.fn}) is disabled` });
        else out.push({ status: 'warn', name: job.jobname, detail: `is named ${alt.jobname} in the database — ${RENAME_NOTE}` });
        continue;
      }
      const file = job.fn === 'check-discord-comments' ? 'cron-discord.sql' : 'cron.sql';
      out.push({ status: 'fail', name: job.jobname, detail: `missing (run scripts/setup/${file})` });
      continue;
    }
    if (row.schedule !== job.schedule) out.push({ status: 'warn', name: job.jobname, detail: `schedule ${row.schedule}, the repo has ${job.schedule}` });
    else if (!row.active) out.push({ status: 'fail', name: job.jobname, detail: 'exists but is disabled' });
    else out.push({ status: 'ok', name: job.jobname, detail: job.schedule });
  }
  const plain = rows.filter((r) => r.plain).map((r) => r.jobname);
  if (plain.length) out.push({ status: 'fail', name: 'secret in plain text', detail: `jobs with the key in the command: ${plain.join(', ')} — replace with a Vault lookup` });
  const perFn = new Map();
  for (const r of rows) if (r.fn) perFn.set(r.fn, (perFn.get(r.fn) ?? 0) + 1);
  for (const [fn, n] of perFn) {
    if (n > 1) out.push({ status: 'fail', name: `duplicate jobs: ${fn}`, detail: `${n} jobs call the same function (duplicate emails)` });
  }
  return out;
}

// The Vault entries the cron jobs look up. Missing: an error in the installation (lenient=false),
// a warning in the health check (production may have other entry names until it is moved).
export function classifyVault(found, { lenient = false } = {}) {
  const out = [];
  for (const name of ['cron_secret', 'project_url']) {
    if (found[name]) out.push({ status: 'ok', name, detail: name === 'cron_secret' ? `${found[name].length} characters, fingerprint ${found[name].fp}` : '' });
    else out.push({ status: lenient ? 'warn' : 'fail', name, detail: lenient ? `missing under that name — ${RENAME_NOTE}` : 'missing (scripts/setup/set-cron-secrets.sh)' });
  }
  return out;
}

// Is check-discord-comments required? 'flag' = an explicit choice, otherwise from
// DISCORD_GUILD_ID (environment) or admin_settings.discord_guild_id (a public key).
export function discordRequirement({ flag, envGuildId, settingsGuildId }) {
  if (flag === true) return { required: true, reason: '--discord was given' };
  if (flag === false) return { required: false, reason: '--discord was not given' };
  if (String(envGuildId ?? '').replace(/\D/g, '')) return { required: true, reason: 'DISCORD_GUILD_ID is set' };
  if (String(settingsGuildId ?? '').replace(/\D/g, '')) return { required: true, reason: 'admin_settings.discord_guild_id is set' };
  return { required: false, reason: 'neither DISCORD_GUILD_ID nor admin_settings.discord_guild_id is set' };
}
