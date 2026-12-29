// Shared, read-only checks for scripts/health/checks.mjs (nightly health check against
// production) and scripts/setup/verify-install.mjs (check of a new installation).
// Pure helper functions are at the top and tested in src/test/verifyInstall.test.ts.
// The checks never write, only GET/OPTIONS and `select` against PostgREST.

import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parseCronJobs, classifyCronJobs, classifyVault, discordRequirement } from '../setup/verify-lib.mjs';

export const ROOT = new URL('../../', import.meta.url).pathname;

// Text from external responses ends up in a GitHub issue or the terminal: truncate and strip markdown
export const clip = (s, n = 120) => String(s).replace(/[`|\r\n]+/g, ' ').slice(0, n);

// Columns hidden with column privileges (the same list as check 12 in supabase/security_audit.sql)
export const HIDDEN_COLUMNS = [
  ['campaigns', 'freebie_file_url'],
  // Meeting and booking links, handed out by get_meeting_links (migration 20261225120100)
  ['events', 'location_url'], ['services', 'booking_url'], ['services', 'cal_link_company'], ['courses', 'coaching_cal_url'],
];

// Table + filter from public-tables.txt
export function parseAllowlist(text) {
  const allow = new Map();
  for (const line of text.split('\n')) {
    const [table, ...filters] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (table) allow.set(table, filters);
  }
  return allow;
}

// The timestamps (14 digits) of the migrations, sorted
export function migrationVersions(fileNames) {
  return fileNames
    .map((f) => /^(\d{14})_.*\.sql$/.exec(f)?.[1])
    .filter(Boolean)
    .sort();
}

// Splits a database URL into psql's environment variables (PGHOST etc.), so the password never
// ends up in the arguments (visible in `ps`). Password and username are decoded (% encoding).
export function pgEnvFromUrl(url) {
  const u = new URL(url);
  const out = {};
  if (u.hostname) out.PGHOST = u.hostname;
  if (u.port) out.PGPORT = u.port;
  if (u.username) out.PGUSER = decodeURIComponent(u.username);
  if (u.password) out.PGPASSWORD = decodeURIComponent(u.password);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (db) out.PGDATABASE = db;
  const ssl = u.searchParams.get('sslmode');
  if (ssl) out.PGSSLMODE = ssl;
  return out;
}

// Environment for a read-only psql process against env.SUPABASE_DB_URL
export const readOnlyPsqlEnv = (env) => ({
  ...env,
  ...pgEnvFromUrl(env.SUPABASE_DB_URL),
  PGOPTIONS: '-c default_transaction_read_only=on',
  PGCONNECT_TIMEOUT: '15',
});

// Key in the public admin_settings that looks like a secret
export const isSecretLikeKey = (k) => /(^|_)(secret|token|password|passwd|api_?key|private_?key|service_role)(_|$)/i.test(k);

// Table and view names from the migrations' CREATE TABLE/VIEW (fallback when there is no database URL)
export function tableNamesFromSql(sqlText) {
  const names = new Set();
  for (const m of sqlText.matchAll(/create\s+(?:or\s+replace\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?(\w+)"?/gi)) {
    names.add(m[1]);
  }
  return [...names].sort();
}

// env: SITE_URL, SUPABASE_URL, SUPABASE_ANON_KEY (+ optionally SUPABASE_DB_URL).
// ok/fail/warn(section, name, detail) receive the results.
export const DEPLOY_WORKFLOW = 'deploy-edge-functions.yml';
export const DEFAULT_BACKUP_WORKFLOW = 'supabase-backup.yml';

// Which workflow file the backup check should look at. Empty/unset ⇒ default,
// off/none/false/no/- ⇒ no check (installations without a backup workflow), otherwise the file name.
export function backupWorkflowSetting(value) {
  const v = String(value ?? '').trim();
  if (!v) return { file: DEFAULT_BACKUP_WORKFLOW, disabled: false };
  if (/^(off|none|false|no|-)$/i.test(v)) return { file: null, disabled: true };
  return { file: v, disabled: false };
}

// The latest finished run on main of the deploy and backup workflows.
// A missing default backup workflow (404) or an explicit opt-out gives an information row (ok), no warning.
export async function checkWorkflowRuns({ env, get, ok, fail, warn }) {
  const S = 'GitHub Actions';
  if (!env.GH_TOKEN || !env.GITHUB_REPOSITORY) {
    warn(S, 'skipped', 'GH_TOKEN/GITHUB_REPOSITORY missing');
    return;
  }
  const backup = backupWorkflowSetting(env.HEALTH_BACKUP_WORKFLOW);
  const workflows = [{ file: DEPLOY_WORKFLOW, label: 'Edge function-deploy', optional: false }];
  if (backup.disabled) {
    ok(S, 'Backup', 'skipped (HEALTH_BACKUP_WORKFLOW turned off)');
  } else {
    workflows.push({ file: backup.file, label: 'Backup', optional: backup.file === DEFAULT_BACKUP_WORKFLOW });
  }
  for (const { file, label, optional } of workflows) {
    const r = await get(
      `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/${file}/runs?branch=main&status=completed&per_page=1`,
      { headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json' } },
    );
    if (r.status === 404 && optional) {
      ok(S, label, `hoppad över (${file} finns inte i repot; sätt HEALTH_BACKUP_WORKFLOW om backupen har ett annat namn)`);
      continue;
    }
    if (r.status !== 200) {
      warn(S, label, `kunde inte hämtas (HTTP ${r.status})`);
      continue;
    }
    let run;
    try {
      run = JSON.parse(r.text).workflow_runs?.[0];
    } catch {
      warn(S, label, 'could not be parsed');
      continue;
    }
    if (!run) {
      warn(S, label, 'no run on main yet');
      continue;
    }
    const when = String(run.updated_at ?? '').slice(0, 10);
    const link = `[run ${run.run_number}](${run.html_url})`;
    if (run.conclusion === 'success') ok(S, label, `latest run OK (${when})`);
    else if (run.conclusion === 'failure' || run.conclusion === 'timed_out') {
      fail(S, label, `latest run failed ${when}: ${link}`);
    } else warn(S, label, `latest run: ${run.conclusion} ${when}: ${link}`);
  }
}

export function createChecks({ env, ok, fail, warn }) {
  const SITE = env.SITE_URL.replace(/\/$/, '');
  const SB = env.SUPABASE_URL.replace(/\/$/, '');
  const anonHeaders = { apikey: env.SUPABASE_ANON_KEY };

  async function get(url, init = {}) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000), ...init });
      return { status: res.status, text: await res.text() };
    } catch (e) {
      return { status: 0, text: String(e?.cause?.code ?? e?.message ?? e) };
    }
  }



  // ---------- 1. The site ----------
  async function checkSite() {
    const S = 'Site';
    for (const path of ['/', '/kurser', '/villkor', '/tillganglighet']) {
      const r = await get(SITE + path);
      if (r.status === 200) ok(S, path);
      else fail(S, path, `HTTP ${r.status} ${clip(r.text, 80)}`);
    }
    // 503 = the site is locked (api/_siteLock.ts), which is expected
    const rss = await get(SITE + '/api/rss');
    if (rss.status === 200) ok(S, '/api/rss');
    else if (rss.status === 503) ok(S, '/api/rss', '503 (site locked)');
    else fail(S, '/api/rss', `HTTP ${rss.status} — is the Vercel function crashing?`);
    await checkSitemap(S);
  }

  // The status alone proves nothing: without the rewrite in vercel.json the app page answers 200
  async function checkSitemap(S) {
    const map = await get(SITE + '/sitemap.xml');
    if (map.status === 503) ok(S, '/sitemap.xml', '503 (site locked)');
    else if (map.status === 404 && map.text.includes('demo mode')) {
      ok(S, '/sitemap.xml', '404 (demo mode)');
      return; // robots.txt does not mention a sitemap then
    } else if (map.status !== 200) fail(S, '/sitemap.xml', `HTTP ${map.status} — is the site address set with https:// (Admin → Settings), or is the Vercel function crashing?`);
    else if (/<urlset[\s>]/.test(map.text) && map.text.includes('<loc>')) ok(S, '/sitemap.xml');
    else fail(S, '/sitemap.xml', 'answers 200 but is not a sitemap (the rewrite in vercel.json?)');

    const robots = await get(SITE + '/robots.txt');
    const line = /^sitemap:\s*(\S+)/im.exec(robots.text)?.[1];
    if (robots.status !== 200) fail(S, '/robots.txt', `HTTP ${robots.status} ${clip(robots.text, 80)}`);
    else if (line && URL.canParse(line) && new URL(line).href === new URL(`${SITE}/sitemap.xml`).href) ok(S, '/robots.txt');
    else warn(S, '/robots.txt', line ? `mentions another sitemap: ${clip(line)} (VITE_SITE_URL?)` : 'does not mention the sitemap (is VITE_SITE_URL set for the build?)');
  }

  // ---------- 2. Edge functions start ----------
  // A CORS request runs the module's top level, so an import or syntax error gives 5xx
  async function checkEdgeFunctions() {
    const S = 'Edge functions';
    const names = readdirSync(join(ROOT, 'supabase/functions'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => d.name);
    for (const name of names) {
      const r = await get(`${SB}/functions/v1/${name}`, {
        method: 'OPTIONS',
        headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST' },
      });
      if (r.status > 0 && r.status < 500) ok(S, name, `HTTP ${r.status}`);
      else fail(S, name, `HTTP ${r.status} ${clip(r.text, 80)} — does not start (see the Edge Function logs)`);
    }
  }

  // ---------- 3. Leak test with the anon key ----------
  function loadAllowlist() {
    return parseAllowlist(readFileSync(join(ROOT, 'scripts/health/public-tables.txt'), 'utf8'));
  }

  function listTables() {
    if (env.SUPABASE_DB_URL) {
      const sql = `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                   WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m') ORDER BY 1`;
      // VERIFY_PSQL: a command that takes psql flags, for local testing (docker exec); otherwise psql
      const out = execFileSync(env.VERIFY_PSQL || 'psql', ['-XAtc', sql], {
        encoding: 'utf8',
        env: readOnlyPsqlEnv(env), // the URL is split into PG* variables: the password does not show in `ps`
      });
      return { source: 'the database', tables: out.split('\n').filter(Boolean) };
    }
    // Fallback: table names from the migrations (misses tables created in the Dashboard)
    const dir = join(ROOT, 'supabase/migrations');
    const sqlText = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => join(dir, f))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');
    return { source: 'the migrations', tables: tableNamesFromSql(sqlText) };
  }

  async function anonSelect(query) {
    const r = await get(`${SB}/rest/v1/${query}`, { headers: anonHeaders });
    if (r.status === 200) {
      try {
        const rows = JSON.parse(r.text);
        return { rows: Array.isArray(rows) ? rows : [] };
      } catch {
        return { error: `invalid JSON` };
      }
    }
    // 401/403/404 (no GRANT, table not exposed) = no data, good
    if (r.status >= 400 && r.status < 500) return { rows: [] };
    return { error: `HTTP ${r.status} ${clip(r.text, 80)}` };
  }

  async function checkAnonLeaks() {
    const S = 'Leak test (anon)';
    // Control probe: admin_settings is publicly readable and should give 200. An invalid key gives
    // 401 on everything, which anonSelect reads as "no data", so the leak test would be falsely green.
    const probe = await get(`${SB}/rest/v1/admin_settings?select=key&limit=1`, { headers: anonHeaders });
    if (probe.status !== 200) {
      fail(S, 'anon key', `HTTP ${probe.status} on a public table — the key is invalid (check the SUPABASE_ANON_KEY variable: just the key, without "VITE_SUPABASE_ANON_KEY=")`);
      return;
    }
    const allow = loadAllowlist();
    let listing;
    try {
      listing = listTables();
    } catch (e) {
      fail(S, 'table list', clip(e.message));
      return;
    }
    let leaks = 0;
    for (const table of listing.tables) {
      const r = await anonSelect(`${table}?select=*&limit=1`);
      if (r.error) {
        warn(S, table, r.error);
      } else if (r.rows.length > 0 && !allow.has(table)) {
        leaks++;
        fail(S, table, 'anon can read rows — missing RLS/policy? (or add it to public-tables.txt if intended)');
      }
    }
    for (const [table, filters] of allow) {
      for (const filter of filters) {
        // Filters starting with select= choose their own columns (needed for tables with column
        // privileges, where select=* gives 42501 and so looks like "no data").
        const q = filter.startsWith('select=') ? `${table}?${filter}&limit=1` : `${table}?select=*&limit=1&${filter}`;
        const r = await anonSelect(q);
        if (r.error) warn(S, `${table}?${filter}`, r.error);
        else if (r.rows.length > 0) {
          leaks++;
          fail(S, `${table}?${filter}`, 'anon sees rows that should be hidden');
        }
      }
    }
    // Columns hidden with column privileges: anon should get an error, not 200 (even an empty
    // response means the column is readable). The same list as check 12 in
    // supabase/security_audit.sql.
    for (const [table, column] of HIDDEN_COLUMNS) {
      const r = await get(`${SB}/rest/v1/${table}?select=${column}&limit=1`, { headers: anonHeaders });
      if (r.status === 200) {
        leaks++;
        fail(S, `${table}.${column}`, 'hidden column is readable with the anon key (has the migration run?)');
      }
    }
    if (!leaks) ok(S, `${listing.tables.length} tables (list from ${listing.source})`, 'no leaks');

    // admin_settings is publicly readable — no secrets may be there
    const settings = await anonSelect('admin_settings?select=key');
    const suspicious = (settings.rows ?? [])
      .map((r) => r.key)
      .filter(isSecretLikeKey);
    if (suspicious.length) fail(S, 'admin_settings', `suspected secrets: ${clip(suspicious.join(', '))}`);
    else ok(S, 'admin_settings', 'no keys that look like secrets');
  }

  // ---------- Schema version ----------
  // admin_settings.schema_version should be the timestamp of the latest migration in the repo.
  // Each migration sets its own (src/test/migrations.test.ts). A difference ⇒ a migration has not
  // been applied to production (or production is ahead of main).
  async function checkSchemaVersion() {
    const S = 'Schema version';
    const versions = migrationVersions(readdirSync(join(ROOT, 'supabase/migrations')));
    const expected = versions.at(-1);
    const r = await anonSelect('admin_settings?select=value&key=eq.schema_version');
    if (r.error) {
      fail(S, 'admin_settings', r.error);
      return;
    }
    const actual = r.rows[0]?.value;
    if (!actual) fail(S, 'schema_version', `missing in admin_settings (expected ${expected}) — see supabase/README.md`);
    else if (actual === expected) ok(S, 'schema_version', actual);
    else if (actual < expected) {
      const pending = versions.filter((v) => v > actual);
      fail(S, 'schema_version', `${clip(actual, 20)} in the database, ${expected} in the repo — ${pending.length} migration(s) not applied`);
    } else fail(S, 'schema_version', `${clip(actual, 20)} in the database is newer than the repo's ${expected}`);
  }

  // ---------- Cron jobs and Vault (requires SUPABASE_DB_URL, read-only session) ----------
  // Shared by the health check and scripts/setup/verify-install.mjs.
  // lenient (the health check): jobs/Vault entries with other names than in cron.sql give a
  // warning, and 401/timeout in net._http_response give an error. discord: true/false/'auto' (auto
  // reads DISCORD_GUILD_ID or admin_settings.discord_guild_id). Never writes, never prints secrets.
  function psqlRows(sql) {
    // VERIFY_PSQL: a command that takes psql flags, for local testing through docker exec
    const out = execFileSync(env.VERIFY_PSQL || 'psql', ['-XAt', '-F', '\t', '-c', sql], {
      encoding: 'utf8',
      env: readOnlyPsqlEnv(env), // the password in PGPASSWORD, not in the arguments
    });
    return out.split('\n').filter(Boolean).map((l) => l.split('\t'));
  }

  async function checkCron({ lenient = false, discord = 'auto', noDb = false, hintFingerprint = false, httpDays = 1 } = {}) {
    const S = 'Cron jobs (database)';
    const emit = (S2, f) => (f.status === 'ok' ? ok : f.status === 'warn' ? warn : fail)(S2, f.name, f.detail);
    if (noDb) return warn(S, 'skipped', '--no-db');
    if (!env.SUPABASE_DB_URL) return warn(S, 'skipped', 'SUPABASE_DB_URL is missing (cron jobs and Vault cannot be read from outside)');

    let settingsGuildId;
    if (discord === 'auto' && !env.DISCORD_GUILD_ID) {
      const r = await anonSelect('admin_settings?select=value&key=eq.discord_guild_id');
      settingsGuildId = r.rows?.[0]?.value;
    }
    const need = discordRequirement({ flag: discord === 'auto' ? undefined : discord, envGuildId: env.DISCORD_GUILD_ID, settingsGuildId });
    const expected = parseCronJobs(readFileSync(join(ROOT, 'scripts/setup/cron.sql'), 'utf8'));
    if (need.required) expected.push(...parseCronJobs(readFileSync(join(ROOT, 'scripts/setup/cron-discord.sql'), 'utf8')));
    else ok(S, 'check-discord-comments not required', need.reason);

    try {
      // Never fetches the command itself, only whether it holds a secret in plain text
      const rows = psqlRows(
        `SELECT jobname, schedule, active, (command ~* 'bearer\\s+[''"]?[0-9a-f]{32,}'), coalesce(substring(command from '/functions/v1/([a-z0-9-]+)'), '') FROM cron.job ORDER BY jobname`,
      ).map(([jobname, schedule, active, plain, fn]) => ({ jobname, schedule, active: active === 't', plain: plain === 't', fn }));
      for (const f of classifyCronJobs(expected, rows, { lenient })) emit(S, { ...f, detail: clip(f.detail, 200) });
    } catch (e) {
      fail(S, 'cron.job', clip(e.message));
      return;
    }

    const V = 'Vault';
    try {
      const found = Object.fromEntries(
        psqlRows(`SELECT name, length(decrypted_secret), left(encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex'), 12) FROM vault.decrypted_secrets WHERE name IN ('cron_secret','project_url')`)
          .map(([name, length, fp]) => [name, { length: Number(length), fp }]),
      );
      for (const f of classifyVault(found, { lenient })) emit(V, f);
      if (found.cron_secret && env.CRON_SECRET) {
        const mine = createHash('sha256').update(env.CRON_SECRET).digest('hex').slice(0, 12);
        if (mine === found.cron_secret.fp) ok(V, 'CRON_SECRET matches Vault');
        else fail(V, 'CRON_SECRET does not match Vault', 'different values (a trailing line break is enough); the functions then answer 401');
      } else if (found.cron_secret && hintFingerprint) {
        warn(V, 'fingerprint not compared', 'compare with the Digest in the list of edge function secrets, or set CRON_SECRET in the environment');
      }
    } catch (e) {
      (lenient ? warn : fail)(V, 'vault.decrypted_secrets', clip(e.message));
    }

    // Latest calls: 401/403 = wrong secret, timeout = timeout_milliseconds too short.
    // An empty table (newly installed or cleared) is not an error.
    const H = 'Cron calls (net._http_response)';
    try {
      const bad = psqlRows(
        `SELECT status_code, left(coalesce(error_msg, ''), 40), count(*) FROM net._http_response WHERE created > now() - interval '${Number(httpDays)} days' AND (status_code IN (401, 403) OR timed_out OR error_msg IS NOT NULL) GROUP BY 1, 2`,
      );
      for (const [code, msg, n] of bad) {
        (lenient ? fail : warn)(H, code ? `HTTP ${code}` : 'timeout/error', `${n} call(s) in the last ${httpDays} day(s) ${clip(msg, 40)}`.trim());
      }
      if (!bad.length) ok(H, 'no 401/403/timeout', `last ${httpDays} day(s)`);
    } catch (e) {
      warn(H, 'could not be read', clip(e.message));
    }
  }

  return { get, anonSelect, checkSite, checkEdgeFunctions, checkAnonLeaks, checkSchemaVersion, checkCron };
}

/**
 * Accessibility: the instructor pages are a 404 until an instructor has turned one on, so they are
 * audited only then: the list and the first page. Also none on a database without the migration.
 */
export async function instructorPageTargets(url, key, fetchFn = fetch) {
  try {
    const res = await fetchFn(`${url}/rest/v1/rpc/get_instructor_pages`, { headers: { apikey: key } });
    const slugs = res.ok ? (await res.json()).map((row) => row.slug).sort() : [];
    if (!slugs.length) return [];
    return [
      { key: '/utbildare', path: '/utbildare' },
      { key: '/utbildare/:slug', path: `/utbildare/${encodeURIComponent(slugs[0])}` },
    ];
  } catch {
    return [];
  }
}
