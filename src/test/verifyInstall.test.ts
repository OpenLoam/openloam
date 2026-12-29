import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HIDDEN_COLUMNS,
  isSecretLikeKey,
  migrationVersions,
  parseAllowlist,
  pgEnvFromUrl,
  tableNamesFromSql,
} from '../../scripts/health/lib.mjs';
import { classifyCronJobs, classifyVault, commandHasPlainSecret, compareCronJobs, discordRequirement, parseArgs, parseCronJobs } from '../../scripts/setup/verify-lib.mjs';

const ROOT = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

const cronSql = read('scripts/setup/cron.sql');
const discordSql = read('scripts/setup/cron-discord.sql');
const secretsSh = read('scripts/setup/set-cron-secrets.sh');

describe('cron jobs as code', () => {
  it('schedules the ordinary functions with the right schedule', () => {
    expect(parseCronJobs(cronSql)).toEqual([
      { jobname: 'drip-reminder-hourly', schedule: '0 * * * *', fn: 'drip-reminder' },
      { jobname: 'inactivity-reminder-daily', schedule: '0 8 * * *', fn: 'inactivity-reminder' },
      { jobname: 'send-event-reminder', schedule: '*/15 * * * *', fn: 'send-event-reminder' },
      { jobname: 'retention-purge-daily', schedule: '30 3 * * *', fn: 'retention-purge' },
      { jobname: 'email-automations-hourly', schedule: '10 * * * *', fn: 'email-automations' },
      { jobname: 'send-scheduled-emails', schedule: '*/5 * * * *', fn: 'send-scheduled-emails' },
    ]);
  });

  it('schedules the Discord function in its own file', () => {
    expect(parseCronJobs(discordSql)).toEqual([
      { jobname: 'check-discord-comments', schedule: '0 * * * *', fn: 'check-discord-comments' },
    ]);
  });

  it('covers all functions that have verify_jwt = false and CRON_SECRET as bearer', () => {
    const fns = [...parseCronJobs(cronSql), ...parseCronJobs(discordSql)].map((j) => j.fn).sort();
    expect(fns).toEqual(['check-discord-comments', 'drip-reminder', 'email-automations', 'inactivity-reminder', 'retention-purge', 'send-event-reminder', 'send-scheduled-emails']);
    const config = read('supabase/config.toml');
    for (const fn of fns) {
      expect(config).toMatch(new RegExp(`\\[functions\\.${fn}\\]\\s+verify_jwt = false`));
      expect(existsFunction(fn)).toBe(true);
    }
  });

  it('has no secrets or hard-coded addresses in the SQL files', () => {
    for (const sql of [cronSql, discordSql]) {
      expect(sql).not.toMatch(/https?:\/\/[a-z0-9-]+\.supabase\.co/i);
      expect(sql).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // JWT
      expect(sql).not.toMatch(/Bearer\s+['"]?[0-9a-f]{20,}/i);
      expect(sql).not.toMatch(/vault\.create_secret/); // the values are set by the script, not by the file
      // Secrets and address are fetched from Vault when the job runs
      expect(sql).toMatch(/name = 'project_url'/);
      expect(sql).toMatch(/name = 'cron_secret'/);
      // net.http_post has 5 s as the default timeout, which interrupts the mail functions
      expect(sql).toMatch(/timeout_milliseconds := 30000/);
      // The job command never contains a value, only lookups
      expect(commandHasPlainSecret(sql)).toBe(false);
    }
  });

  it('the secrets script uses ordinary SELECT, not DO blocks (pg_stat_statements stores DO verbatim)', () => {
    expect(secretsSh).not.toMatch(/^\s*DO\b/im);
    expect(secretsSh).not.toMatch(/\\\$do\\\$/i);
    expect(secretsSh).toMatch(/:'cron_secret'/);
    expect(secretsSh).toMatch(/:'project_url'/);
  });

  it('the secrets script and the checks never pass the database URL as a psql argument', () => {
    expect(secretsSh).not.toMatch(/\$PSQL\s+"?\$\{?SUPABASE_DB_URL/);
    expect(read('scripts/setup/verify-install.mjs')).not.toMatch(/\[\s*env\.SUPABASE_DB_URL/);
    expect(read('scripts/health/lib.mjs')).not.toMatch(/\[\s*env\.SUPABASE_DB_URL/);
  });

  it('the secrets script passes values via stdin and never prints them', () => {
    expect(secretsSh).toMatch(/<<SQL/); // the values in a heredoc, not as arguments
    expect(secretsSh).not.toMatch(/-c\s+"?\$\{?CRON_SECRET/); // never as psql arguments
    expect(secretsSh).not.toMatch(/echo[^\n]*(\$CRON_SECRET|\$\{CRON_SECRET\})/); // only length (${#…}) and fingerprint are printed
    expect(secretsSh).toMatch(/\^\[A-Za-z0-9_-\]\{16,\}\$/); // strict format before SQL
  });
});

function existsFunction(name: string) {
  return readdirSync(join(ROOT, 'supabase/functions')).includes(name);
}

describe('verify-lib', () => {
  it('compareCronJobs finds missing jobs and wrong schedule', () => {
    const expected = parseCronJobs(cronSql);
    const actual = [
      { jobname: 'drip-reminder-hourly', schedule: '0 * * * *' },
      { jobname: 'send-event-reminder', schedule: '0 * * * *' },
    ];
    expect(compareCronJobs(expected, actual)).toEqual({
      missing: ['inactivity-reminder-daily', 'retention-purge-daily', 'email-automations-hourly', 'send-scheduled-emails'],
      wrongSchedule: [
        { jobname: 'send-event-reminder', schedule: '*/15 * * * *', fn: 'send-event-reminder', actual: '0 * * * *' },
      ],
    });
  });

  it('commandHasPlainSecret distinguishes plain text from Vault lookups', () => {
    const plain = `SELECT net.http_post(headers := '{"Authorization":"Bearer ${'ab12'.repeat(16)}"}'::jsonb)`;
    expect(commandHasPlainSecret(plain)).toBe(true);
    expect(commandHasPlainSecret("'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets)")).toBe(false);
    expect(commandHasPlainSecret(undefined)).toBe(false);
  });

  it('parseArgs', () => {
    expect(parseArgs([])).toEqual({ discord: false, noDb: false, unknown: [] });
    expect(parseArgs(['--discord', '--no-db'])).toEqual({ discord: true, noDb: true, unknown: [] });
    expect(parseArgs(['--force']).unknown).toEqual(['--force']);
  });
});

describe('cron assessment (shared by the health check and verify-install)', () => {
  const expected = [
    { jobname: 'drip-reminder-hourly', schedule: '0 * * * *', fn: 'drip-reminder' },
    { jobname: 'send-event-reminder', schedule: '*/15 * * * *', fn: 'send-event-reminder' },
  ];
  const row = (o: object) => ({ jobname: 'x', schedule: '0 * * * *', active: true, plain: false, fn: '', ...o });
  const statusOf = (res: { name: string; status: string }[], name: string) => res.find((r) => r.name === name)?.status;

  it('all correct gives only ok', () => {
    const rows = [row({ jobname: 'drip-reminder-hourly', fn: 'drip-reminder' }), row({ jobname: 'send-event-reminder', schedule: '*/15 * * * *', fn: 'send-event-reminder' })];
    expect(classifyCronJobs(expected, rows, { lenient: true }).every((r) => r.status === 'ok')).toBe(true);
  });

  it('another job name against the same function: warning in the health check, error in the installation', () => {
    const rows = [row({ jobname: 'drip', fn: 'drip-reminder' }), row({ jobname: 'send-event-reminder', schedule: '*/15 * * * *', fn: 'send-event-reminder' })];
    const lenient = classifyCronJobs(expected, rows, { lenient: true });
    expect(statusOf(lenient, 'drip-reminder-hourly')).toBe('warn');
    expect(lenient.find((r) => r.status === 'warn')?.detail).toContain('docs/self-hosting.md');
    expect(statusOf(classifyCronJobs(expected, rows), 'drip-reminder-hourly')).toBe('fail');
  });

  it('no job at all against the function, a disabled job and wrong schedule', () => {
    const lenient = { lenient: true };
    expect(statusOf(classifyCronJobs(expected, [], lenient), 'drip-reminder-hourly')).toBe('fail');
    const off = [row({ jobname: 'drip', fn: 'drip-reminder', active: false })];
    expect(statusOf(classifyCronJobs(expected.slice(0, 1), off, lenient), 'drip-reminder-hourly')).toBe('fail');
    const sched = [row({ jobname: 'drip-reminder-hourly', schedule: '5 * * * *', fn: 'drip-reminder' })];
    expect(statusOf(classifyCronJobs(expected.slice(0, 1), sched, lenient), 'drip-reminder-hourly')).toBe('warn');
  });

  it('plain-text key and duplicate jobs are always errors', () => {
    const rows = [
      row({ jobname: 'drip-reminder-hourly', fn: 'drip-reminder', plain: true }),
      row({ jobname: 'drip-copy', fn: 'drip-reminder' }),
    ];
    const res = classifyCronJobs(expected.slice(0, 1), rows, { lenient: true });
    expect(statusOf(res, 'secret in plain text')).toBe('fail');
    expect(statusOf(res, 'duplicate jobs: drip-reminder')).toBe('fail');
    expect(JSON.stringify(res)).not.toMatch(/[0-9a-f]{32}/);
  });

  it('Vault: a missing entry is a warning in the health check, an error in the installation', () => {
    const found = { cron_secret: { length: 40, fp: 'abcdef123456' } };
    expect(statusOf(classifyVault(found, { lenient: true }), 'project_url')).toBe('warn');
    expect(statusOf(classifyVault(found), 'project_url')).toBe('fail');
    expect(statusOf(classifyVault(found), 'cron_secret')).toBe('ok');
  });

  it('discordRequirement decides from flag, environment or admin_settings', () => {
    expect(discordRequirement({ flag: true }).required).toBe(true);
    expect(discordRequirement({ flag: false, envGuildId: '123' }).required).toBe(false);
    expect(discordRequirement({ envGuildId: '123456' }).reason).toContain('DISCORD_GUILD_ID');
    expect(discordRequirement({ settingsGuildId: '"123"' }).reason).toContain('admin_settings');
    expect(discordRequirement({ settingsGuildId: '' }).required).toBe(false);
    expect(discordRequirement({}).required).toBe(false);
  });
});

describe('shared health checks (scripts/health/lib.mjs)', () => {
  it('parseAllowlist reads tables and filters, ignores comments', () => {
    const allow = parseAllowlist('# rubrik\nadmin_settings key=eq._srk\nmodules  # kommentar\n\ncampaigns select=id&status=neq.active\n');
    expect([...allow.keys()]).toEqual(['admin_settings', 'modules', 'campaigns']);
    expect(allow.get('admin_settings')).toEqual(['key=eq._srk']);
    expect(allow.get('modules')).toEqual([]);
  });

  it('parseAllowlist handles the real file', () => {
    const allow = parseAllowlist(read('scripts/health/public-tables.txt'));
    expect(allow.has('admin_settings')).toBe(true);
    expect(allow.get('courses')).toEqual(['is_published=eq.false']);
  });

  it('migrationVersions sorts and ignores other files', () => {
    expect(migrationVersions(['20261122100000_b.sql', 'README.md', '20261121100000_init.sql'])).toEqual([
      '20261121100000',
      '20261122100000',
    ]);
    const real = migrationVersions(readdirSync(join(ROOT, 'supabase/migrations')));
    expect(real.length).toBeGreaterThan(0);
  });

  it('pgEnvFromUrl splits the URL and decodes the password', () => {
    expect(pgEnvFromUrl('postgresql://postgres.abc:p%40ss%2Fw@aws-1.example.test:5432/postgres?sslmode=require')).toEqual({
      PGHOST: 'aws-1.example.test',
      PGPORT: '5432',
      PGUSER: 'postgres.abc',
      PGPASSWORD: 'p@ss/w',
      PGDATABASE: 'postgres',
      PGSSLMODE: 'require',
    });
    expect(pgEnvFromUrl('postgres://u@h/db')).toEqual({ PGHOST: 'h', PGUSER: 'u', PGDATABASE: 'db' });
  });

  it('isSecretLikeKey', () => {
    for (const k of ['stripe_secret', 'api_key', 'service_role', 'cron_secret', 'admin_password']) {
      expect(isSecretLikeKey(k)).toBe(true);
    }
    for (const k of ['site_url', 'design_tokens', 'schema_version', 'tax_profile']) {
      expect(isSecretLikeKey(k)).toBe(false);
    }
  });

  it('tableNamesFromSql finds tables and views', () => {
    const sql = 'CREATE TABLE IF NOT EXISTS public.foo (id int);\ncreate or replace view "bar" as select 1;\nCREATE TABLE baz();';
    expect(tableNamesFromSql(sql)).toEqual(['bar', 'baz', 'foo']);
  });

  it('lists campaigns.freebie_file_url as a hidden column', () => {
    expect(HIDDEN_COLUMNS).toContainEqual(['campaigns', 'freebie_file_url']);
  });
});
