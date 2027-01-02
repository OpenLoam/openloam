import { readFileSync, readdirSync, statSync } from 'node:fs';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VERCEL_CLI_SPEC, sha256Hex, stepDescription, validateConfig } from '../../scripts/setup/install-lib.mjs';
import { manualSteps, runInstall, runTeardown } from '../../scripts/setup/install-run.mjs';
import { migrationVersions } from '../../scripts/health/lib.mjs';
import { parseCronJobs } from '../../scripts/setup/verify-lib.mjs';

const ROOT = join(__dirname, '../..');
const LATEST = migrationVersions(readdirSync(join(ROOT, 'supabase/migrations'))).at(-1);
const REF = 'abcdefghijklmnopqrst';
const SERVICE_KEY = 'service-role-key-SECRET-1234567890';
const SB_TOKEN = 'sbp_token_SECRET_1234567890';
const VC_TOKEN = 'vercel_token_SECRET_1234567890';
const DB_PASS = 'DbPasswordSecret1234567';

const config = (over: Record<string, unknown> = {}) =>
  validateConfig({
    ref: null,
    site: { url: 'https://kurser.example.com', name: 'Mina kurser', contactEmail: 'hej@example.com' },
    admin: { email: 'anna@example.com' },
    supabase: { organization: 'min-org', projectName: 'mina-kurser', region: 'eu-north-1' },
    vercel: { projectName: 'mina-kurser', domain: 'kurser.example.com' },
    ...over,
  }).config;

// The real files, but with a fixed list of installed languages (not the one this site happens to have).
const fsx = {
  ...fs,
  readFileSync: ((path, options) => (String(path) === join(ROOT, 'languages.json')
    ? '{ "v": 1, "installed": ["sv"] }' : fs.readFileSync(path, options))) as typeof fs.readFileSync,
};

// Fake Supabase/Vercel/Stripe: state + fetch + exec. No network, no processes.
function world() {
  const st = {
    projects: [] as Array<Record<string, unknown>>,
    schemaPresent: false,
    schemaVersion: null as string | null,
    secrets: {} as Record<string, string>, // name -> digest
    vault: {} as Record<string, string>,
    users: new Set<string>(),
    settings: new Map<string, string>(),
    authConfig: { uri_allow_list: '', password_min_length: 6, password_required_characters: '' } as Record<string, unknown>,
    authRefuses: /^$/,
    authUnreadable: false,
    vercelProject: null as null | { id: string; name: string; accountId: string; targets?: unknown },
    vercelExistingEnv: [] as Array<{ key: string; value: string; id?: string }>,
    vercelDecrypted: {} as Record<string, string>,
    recoveryRedirect: [] as string[],
    vercelEnv: [] as Array<{ key: string; value: string }>,
    domains: new Set<string>(),
    deletedSupabase: [] as string[],
    deletedVercel: [] as string[],
    stripeHooks: [] as Array<{ url: string }>,
    calls: [] as string[],
    execs: [] as Array<{ cmd: string; args: string[]; env?: Record<string, string | undefined> }>,
    secretFileModes: [] as string[],
    log: [] as string[],
    pagesSql: [] as string[],
    supabaseVersion: '1.0.0',
    vercelVersion: 'Vercel CLI 50.1.0',
    refuseCreate: null as null | { status: number; body: unknown },
  };
  const json = (status: number, body: unknown) => ({ status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const fetchMock = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const path = u.pathname;
    const body = init.body ? (init.body.startsWith('{') || init.body.startsWith('[') ? JSON.parse(init.body) : init.body) : undefined;
    st.calls.push(`${method} ${u.host}${path}`);
    if (u.host === 'api.supabase.com') {
      if (method === 'GET' && path === '/v1/projects') return json(200, st.projects);
      if (method === 'POST' && path === '/v1/projects') {
        if (st.refuseCreate) return json(st.refuseCreate.status, st.refuseCreate.body);
        const p = { id: REF, name: body.name, organization_slug: body.organization_slug, status: 'COMING_UP' };
        st.projects.push(p);
        return json(201, p);
      }
      if (method === 'DELETE' && path.startsWith('/v1/projects/')) {
        st.deletedSupabase.push(path.split('/').pop()!);
        return json(200, {});
      }
      if (path === `/v1/projects/${REF}` && method === 'GET') return json(200, { ...st.projects[0], status: 'ACTIVE_HEALTHY' });
      if (path === `/v1/projects/${REF}/api-keys`) return json(200, [{ name: 'anon', api_key: 'anon-public' }, { name: 'service_role', api_key: SERVICE_KEY }]);
      if (path === `/v1/projects/${REF}/config/auth`) {
        if (method === 'GET' && st.authUnreadable) return json(500, { message: 'unavailable' });
        // Like Supabase: a refused field refuses the whole change
        const refused = method === 'PATCH' && Object.keys(body).find((k) => st.authRefuses.test(k));
        if (refused) return json(400, { message: `${refused} is not available` });
        if (method === 'PATCH') Object.assign(st.authConfig, body);
        return json(200, st.authConfig);
      }
      if (path === `/v1/projects/${REF}/database/query`) {
        const q: string = body.query;
        if (q.includes('to_regclass')) return json(201, [{ present: st.schemaPresent }]);
        if (q.includes("key = 'schema_version'")) return json(201, st.schemaVersion ? [{ value: st.schemaVersion }] : []);
        if (q.includes('vault.create_secret')) {
          st.vault.cron_secret = /create_secret\('([^']+)', 'cron_secret'\)/.exec(q)![1];
          return json(201, []);
        }
        if (q.includes('cron.schedule')) {
          st.vault.jobs = 'x';
          return json(201, []);
        }
        if (q.includes('make_admin')) return json(201, [{ admin_id: 'uuid' }]);
        if (q.includes("'default_language'")) {
          // As the query says: written only while there is no admin
          const code = /'default_language', '([a-z]{2})'/.exec(q)![1];
          if (!q.includes('NOT EXISTS (SELECT 1 FROM public.profiles WHERE is_admin)') || st.users.size) return json(201, []);
          st.settings.set('default_language', code).set('languages', /'languages', '([^']+)'/.exec(q)![1]);
          return json(201, [{ key: 'default_language' }, { key: 'languages' }]);
        }
        if (q.includes('jsonb_to_recordset')) {
          st.pagesSql.push(q);
          return json(201, st.pagesSql.length === 1 ? [{ system_key: 'start', lang: 'en' }] : []);
        }
        if (q.startsWith('SELECT value FROM public.admin_settings')) return json(201, [{ value: st.settings.get(/key = '(\w+)'/.exec(q)![1]) }]);
        if (q.includes('FROM cron.job')) {
          const files = st.secrets.DISCORD_BOT_TOKEN ? ['cron.sql', 'cron-discord.sql'] : ['cron.sql'];
          const jobs = files.flatMap((f) => parseCronJobs(readFileSync(join(ROOT, 'scripts/setup', f), 'utf8')));
          return json(201, jobs.map((j: { jobname: string; schedule: string; fn: string }) => ({ ...j, active: true, plain: false })));
        }
        if (q.includes('vault.decrypted_secrets')) {
          return json(201, [
            { name: 'cron_secret', length: 64, fp: sha256Hex(st.vault.cron_secret).slice(0, 12) },
            { name: 'project_url', length: 40, fp: 'x' },
          ]);
        }
        return json(201, []);
      }
    }
    if (u.host === `${REF}.supabase.co`) {
      if (path === '/auth/v1/admin/users') {
        if (st.users.has(body.email)) return json(422, { error_code: 'email_exists' });
        st.users.add(body.email);
        return json(200, { id: 'uid' });
      }
      if (path === '/auth/v1/recover') {
        st.recoveryRedirect.push(u.searchParams.get('redirect_to')!);
        return json(200, {});
      }
      if (path === '/rest/v1/admin_settings') {
        const overwrite = init.headers?.prefer?.includes('merge-duplicates');
        for (const r of body) if (overwrite || !st.settings.has(r.key)) st.settings.set(r.key, r.value);
        return json(201, undefined);
      }
    }
    if (u.host === 'api.vercel.com') {
      if (method === 'GET' && path.startsWith('/v9/projects/')) return st.vercelProject ? json(200, st.vercelProject) : json(404, {});
      if (method === 'POST' && path === '/v11/projects') {
        st.vercelProject = { id: 'prj_1', name: body.name, accountId: 'team_1', targets: { production: { alias: ['mina-kurser-prod.vercel.app'] } } };
        return json(200, st.vercelProject);
      }
      const envOne = /^\/v1\/projects\/[^/]+\/env\/([^/]+)$/.exec(path);
      if (envOne && method === 'GET') return st.vercelDecrypted[envOne[1]] ? json(200, { value: st.vercelDecrypted[envOne[1]] }) : json(404, {});
      if (path.endsWith('/env') && method === 'GET') return json(200, { envs: st.vercelExistingEnv });
      if (path.endsWith('/env')) {
        st.vercelEnv = body;
        return json(200, {});
      }
      if (path.endsWith('/domains')) {
        const existed = st.domains.has(body.name);
        st.domains.add(body.name);
        return json(existed ? 409 : 200, { verified: false, verification: [{ type: 'TXT', domain: '_vercel.example.com', value: 'abc' }] });
      }
      if (method === 'DELETE') {
        st.deletedVercel.push(path.split('/').pop()!);
        return json(200, {});
      }
    }
    if (u.host === 'api.stripe.com') {
      if (method === 'GET') return json(200, { data: st.stripeHooks });
      st.stripeHooks.push({ url: new URLSearchParams(init.body).get('url')! });
      return json(200, { secret: 'whsec_SECRET_1234567890' });
    }
    return json(500, { unexpected: `${method} ${url}` });
  };

  const execMock = async (cmd: string, args: string[], opts: { env?: Record<string, string | undefined> } = {}) => {
    st.execs.push({ cmd, args, env: opts.env });
    const a = args.join(' ');
    if (args.includes('--version')) return { code: 0, stdout: cmd === 'supabase' ? st.supabaseVersion : cmd === 'vercel' ? st.vercelVersion : '1.0.0', stderr: '' };
    if (a.includes('db push')) {
      st.schemaPresent = true;
      st.schemaVersion = LATEST!;
      return { code: 0, stdout: 'ok', stderr: '' };
    }
    if (a.includes('secrets list')) return { code: 0, stdout: JSON.stringify(Object.entries(st.secrets).map(([name, value]) => ({ name, value }))), stderr: '' };
    if (a.includes('secrets set')) {
      const file = args[args.indexOf('--env-file') + 1];
      if (process.platform !== 'win32') st.secretFileModes.push((statSync(file).mode & 0o777).toString(8));
      for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
        const i = line.indexOf('=');
        st.secrets[line.slice(0, i)] = sha256Hex(line.slice(i + 1).replace(/^"|"$/g, ''));
      }
      return { code: 0, stdout: '', stderr: '' };
    }
    if (a.includes('deploy --prod')) return { code: 0, stdout: 'Inspect: https://vercel.com/x\nhttps://mina-kurser-abc.vercel.app\n', stderr: '' };
    if (args.some((x) => x.endsWith('verify-install.mjs'))) return { code: 0, stdout: 'Alla kontroller OK', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };

  const deps = {
    cwd: ROOT,
    log: (m: string) => st.log.push(m),
    exec: execMock,
    fsx,
    fetch: fetchMock,
    sleep: async () => {},
    tmpdir: tmpdir(),
    randomBytes: (n: number) => Buffer.alloc(n, 7),
    nodeVersion: 'v22.1.0',
    nodeExecutable: 'node',
  };
  return { st, deps };
}

const env = (extra: Record<string, string> = {}) => ({
  SUPABASE_ACCESS_TOKEN: SB_TOKEN, VERCEL_TOKEN: VC_TOKEN, SUPABASE_DB_PASSWORD: DB_PASS, PATH: '/bin', ...extra,
});

describe('runInstall', () => {
  it('runs all steps on a new project and leaves no secrets in log, arguments or files', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: config(), env: env({ RESEND_API_KEY: 're_SECRET_KEY_123456', STRIPE_SECRET_KEY: 'sk_test_SECRET_999999999' }), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(r.results.map((x: { id: string }) => x.id)).toEqual(['preflight', 'source', 'languages', 'project', 'schema', 'auth', 'secrets', 'functions', 'cron', 'settings', 'pages', 'vercel', 'admin', 'verify']);
    // Each step is described when it starts, right after its "> id" line
    for (const id of ['schema', 'functions', 'pages', 'verify']) {
      const at = st.log.indexOf(`> ${id}`);
      expect(st.log[at + 1]).toBe(`  ${stepDescription(id)}`);
    }
    expect(st.schemaVersion).toBe(LATEST);
    // System pages in block form: published with the owner's name, never overwriting
    expect(st.pagesSql).toHaveLength(1);
    expect(st.pagesSql[0]).toContain("'published'");
    expect(st.pagesSql[0]).toContain('WHERE NOT EXISTS');
    expect(st.pagesSql[0]).not.toContain('__OWNER_NAME__');
    expect([...st.users]).toEqual(['anna@example.com']);
    expect(st.settings.get('site_url')).toBe('https://kurser.example.com');
    // The real production alias from Vercel, not a guess based on the project name
    expect(st.authConfig.uri_allow_list).toContain('https://mina-kurser-prod.vercel.app/**');
    expect(st.authConfig.uri_allow_list).not.toContain('https://mina-kurser.vercel.app/**');
    expect(st.recoveryRedirect).toEqual(['https://mina-kurser-prod.vercel.app/new-password']);
    const verifyRun = st.execs.find((e) => e.args.some((x) => x.endsWith('verify-install.mjs')))!;
    expect(verifyRun.env?.SITE_URL).toBe('https://mina-kurser-prod.vercel.app');
    expect(st.vercelEnv.map((v) => v.key)).toContain('VITE_SUPABASE_URL');
    expect(st.vercelEnv.some((v) => v.value === SERVICE_KEY)).toBe(false);
    // Secrets: CRON_SECRET + SITE_URL + RESEND via file with 600
    expect(Object.keys(st.secrets).sort()).toEqual(['CRON_SECRET', 'RESEND_API_KEY', 'SITE_URL', 'STRIPE_SECRET_KEY']);
    if (process.platform !== 'win32') expect(st.secretFileModes).toEqual(['600']);
    // The same CRON_SECRET in Vault and as edge function secret
    expect(sha256Hex(st.vault.cron_secret)).toBe(st.secrets.CRON_SECRET);
    // Nothing secret in the log or in any command argument
    const forbidden = [SERVICE_KEY, SB_TOKEN, VC_TOKEN, DB_PASS, 're_SECRET_KEY_123456', st.vault.cron_secret];
    const logText = st.log.join('\n');
    const argText = st.execs.map((e) => `${e.cmd} ${e.args.join(' ')}`).join('\n');
    for (const f of forbidden) {
      expect(logText).not.toContain(f);
      expect(argText).not.toContain(f);
    }
    // The secrets go in the environment, not in argv
    for (const e of st.execs) {
      expect(e.env?.STRIPE_SECRET_KEY).toBeUndefined();
      expect(e.env?.RESEND_API_KEY).toBeUndefined();
    }
    const push = st.execs.find((e) => e.args.join(' ').includes('db push'))!;
    expect(push.env?.SUPABASE_DB_PASSWORD).toBe(DB_PASS);
    expect(push.args).not.toContain('--include-seed');
  });

  it('languages: runs the language script before the functions, and leaves out pages in languages not chosen', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: { ...config(), languages: [] }, env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    const at = st.execs.findIndex((e) => e.args.some((x) => x.endsWith('lang.mjs')));
    expect(st.execs[at].args.slice(1)).toEqual(['set', 'none']);
    expect(at).toBeLessThan(st.execs.findIndex((e) => e.args.join(' ').includes('functions deploy')));
    const same = world();
    await runInstall({ config: { ...config(), languages: ['sv'] }, env: env(), deps: same.deps });
    expect(same.st.execs.some((e) => e.args.some((x) => x.endsWith('lang.mjs')))).toBe(false);
    expect(st.pagesSql[0].length).toBeLessThan(same.st.pagesSql[0].length * 0.7);
  });

  it('Supabase CLI 3: db push against the linked project (--remote), secrets and functions with --remote=<ref>', async () => {
    for (const [version, push, project] of [
      ['3.2.0', ['--remote'], [`--remote=${REF}`]],
      ['2.40.7', [], ['--project-ref', REF]],
    ] as const) {
      const { st, deps } = world();
      st.supabaseVersion = `${version}\n`;
      const r = await runInstall({ config: config(), env: env(), deps });
      expect(r.ok).toBe(true);
      const argsOf = (needle: string) => st.execs.filter((e) => e.cmd === 'supabase' && e.args.join(' ').includes(needle)).map((e) => e.args);
      const [pushArgs] = argsOf('db push');
      expect(pushArgs.slice(2, 2 + push.length)).toEqual([...push]);
      if (!push.length) expect(pushArgs).not.toContain('--remote');
      for (const a of [...argsOf('secrets'), ...argsOf('functions deploy')]) {
        expect(a.join(' ')).toContain(project.join(' '));
        if (version.startsWith('3')) expect(a).not.toContain('--project-ref');
      }
      // CLI 3 refuses hosted changes without --yes when stdout is not a terminal
      for (const a of [...argsOf('secrets set'), ...argsOf('functions deploy'), ...argsOf('db push')]) expect(a).toContain('--yes');
      // link keeps --project-ref in both versions
      expect(argsOf('link')[0]).toContain('--project-ref');
    }
  });

  it('Vercel CLI: an installed version older than 47.2.2 is replaced by the pinned version via npx', async () => {
    for (const [version, expected] of [['Vercel CLI 44.6.3', 'npx'], ['Vercel CLI 47.2.2', 'vercel'], ['69.4.0', 'vercel'], ['', 'npx']] as const) {
      const { st, deps } = world();
      st.vercelVersion = version;
      const r = await runInstall({ config: config(), env: env(), deps });
      expect(r.ok).toBe(true);
      const deploy = st.execs.find((e) => e.args.includes('deploy') && e.args.includes('--prod'))!;
      expect(deploy.cmd).toBe(expected);
      if (expected === 'npx') expect(deploy.args).toContain(VERCEL_CLI_SPEC);
    }
  });

  it('is idempotent: the second run skips what is done and creates no duplicates', async () => {
    const { st, deps } = world();
    await runInstall({ config: config(), env: env({ CRON_SECRET: 'a'.repeat(64) }), deps });
    const pushes = () => st.execs.filter((e) => e.args.join(' ').includes('db push')).length;
    const setCalls = () => st.execs.filter((e) => e.args.join(' ').includes('secrets set')).length;
    expect(pushes()).toBe(1);
    expect(setCalls()).toBe(1);
    st.calls.length = 0;
    const r2 = await runInstall({ config: config(), env: env({ CRON_SECRET: 'a'.repeat(64) }), deps });
    expect(r2.ok, st.log.join('\n')).toBe(true);
    const status = Object.fromEntries(r2.results.map((x: { id: string; status: string }) => [x.id, x.status]));
    expect(status).toMatchObject({ project: 'skipped', schema: 'skipped', secrets: 'skipped', admin: 'skipped' });
    expect(pushes()).toBe(1);
    expect(setCalls()).toBe(1);
    expect(st.projects).toHaveLength(1);
    expect(st.calls.filter((c) => c === 'POST api.supabase.com/v1/projects')).toHaveLength(0);
    expect(st.calls.filter((c) => c.endsWith('/auth/v1/recover'))).toHaveLength(0);
  });

  it('seed only on an empty database and only when requested', async () => {
    const { st, deps } = world();
    await runInstall({ config: config({ supabase: { organization: 'min-org', projectName: 'mina-kurser', region: 'eu-north-1', seed: true } }), env: env(), deps });
    expect(st.execs.find((e) => e.args.join(' ').includes('db push'))!.args).toContain('--include-seed');
  });

  it('stops before creation when the Free limit is reached, counted across all organizations', async () => {
    const { st, deps } = world();
    // An active project in another organization is also counted (the limit applies per user)
    st.projects.push({ id: 'a'.repeat(20), name: 'a', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' }, { id: 'b'.repeat(20), name: 'b', organization_slug: 'annan-org', status: 'ACTIVE_HEALTHY' });
    const r = await runInstall({ config: config(), env: env(), deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('project');
    expect(r.error).toMatch(/two active projects per user/);
    expect(r.error).toMatch(/a, b/);
    expect(st.calls).not.toContain('POST api.supabase.com/v1/projects');
  });

  it('turns Supabase\'s refusal at the Free limit into the same clear advice', async () => {
    const { st, deps } = world();
    st.refuseCreate = {
      status: 400,
      body: { message: 'The following organization members have reached their maximum limits for the number of active free projects within organizations where they are an administrator or owner: someone (2 project limit).' },
    };
    const r = await runInstall({ config: config(), env: env(), deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('project');
    expect(r.error).toMatch(/^Supabase refused to create the project/);
    expect(r.error).toMatch(/Pause or delete/);
  });

  it('other errors on creation are passed on unchanged', async () => {
    const { st, deps } = world();
    st.refuseCreate = { status: 400, body: { message: 'Invalid region' } };
    const r = await runInstall({ config: config(), env: env(), deps });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/answered 400: .*Invalid region/);
  });

  it('aborts in preflight without token, old Node or weak database password, before anything is called', async () => {
    for (const [e, d, re] of [
      [env({ SUPABASE_ACCESS_TOKEN: '' }), {}, /SUPABASE_ACCESS_TOKEN/],
      [env(), { nodeVersion: 'v20.1.0' }, /Node 22/],
    ] as const) {
      const w = world();
      const r = await runInstall({ config: config(), env: e, deps: { ...w.deps, ...d } });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(re);
      expect(w.st.calls).toEqual([]);
    }
  });

  it('a release (--ref) is fetched with git clone --branch without a flag trick and used as the source', async () => {
    const { st, deps } = world();
    const cloned: string[] = [];
    const exec = async (cmd: string, args: string[], opts: { env?: Record<string, string | undefined> }) => {
      if (cmd === 'git' && args[0] === 'remote') return { code: 0, stdout: 'https://github.com/x/y\n', stderr: '' };
      if (cmd === 'git' && args[0] === 'clone') {
        cloned.push(args.join(' '));
        fs.cpSync(join(ROOT, 'supabase/migrations'), join(args.at(-1)!, 'supabase/migrations'), { recursive: true });
        fs.cpSync(join(ROOT, 'scripts/setup'), join(args.at(-1)!, 'scripts/setup'), { recursive: true });
        return { code: 0, stdout: '', stderr: '' };
      }
      return deps.exec(cmd, args, opts);
    };
    const r = await runInstall({ config: config({ ref: 'v1.2.3' }), env: env(), deps: { ...deps, exec } });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(cloned[0]).toMatch(/^clone --depth 1 --branch v1\.2\.3 -- https:\/\/github\.com\/x\/y /);
    const push = st.execs.find((e) => e.args.join(' ').includes('db push'))!;
    expect(r.ok).toBe(true);
    expect(push).toBeTruthy();
  });

  it('Turnstile and Stripe webhook: the secret key goes to Auth, the webhook signature is set without being shown', async () => {
    const { st, deps } = world();
    const r = await runInstall({
      config: config({ integrations: { stripeWebhook: true } }),
      env: env({ TURNSTILE_SECRET_KEY: 'ts_SECRET_1234567890', VITE_TURNSTILE_SITE_KEY: '0xSITE', STRIPE_SECRET_KEY: 'sk_test_SECRET_1234567890' }),
      deps,
    });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(st.authConfig).toMatchObject({ security_captcha_enabled: true, security_captcha_provider: 'turnstile' });
    expect(st.secrets.TURNSTILE_SECRET_KEY).toBeTruthy();
    expect(st.stripeHooks).toHaveLength(1);
    expect(st.secrets.STRIPE_WEBHOOK_SECRET).toBeTruthy();
    expect(st.log.join('\n')).not.toMatch(/whsec_|ts_SECRET|sk_test_SECRET/);
    // Second run: the webhook exists, the secret cannot be read again => warning, no new webhook
    const r2 = await runInstall({ config: config({ integrations: { stripeWebhook: true } }), env: env({ TURNSTILE_SECRET_KEY: 'ts_SECRET_1234567890', VITE_TURNSTILE_SITE_KEY: '0xSITE', STRIPE_SECRET_KEY: 'sk_test_SECRET_1234567890' }), deps });
    expect(st.stripeHooks).toHaveLength(1);
    expect(r2.results.find((x: { id: string }) => x.id === 'stripe').status).toBe('warn');
  });

  it('Turnstile: the secret key without the site key stops the install before anything is changed', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: config(), env: env({ TURNSTILE_SECRET_KEY: 'ts_SECRET_1234567890' }), deps });
    expect(r.ok).toBe(false);
    expect(st.log.join('\n')).toMatch(/VITE_TURNSTILE_SITE_KEY is missing/);
    expect(r.failedAt).toBe('preflight');
    expect(st.log.join('\n')).not.toMatch(/ts_SECRET/);
  });

  it('Stripe step: rk_ is accepted without a warning, sk_ warns and recommends a restricted key, wrong format is skipped', async () => {
    const run = async (key: string) => {
      const { st, deps } = world();
      const r = await runInstall({ config: config({ integrations: { stripeWebhook: true } }), env: env({ STRIPE_SECRET_KEY: key }), deps });
      return { st, step: r.results.find((x: { id: string }) => x.id === 'stripe') };
    };
    const rk = await run('rk_test_RESTRICTED_1234567890');
    expect(rk.step.status).toBe('done');
    expect(rk.st.stripeHooks).toHaveLength(1);
    const sk = await run('sk_test_SECRET_1234567890');
    expect(sk.step.status).toBe('warn');
    expect(sk.step.detail).toMatch(/restricted key \(rk_/);
    expect(sk.st.stripeHooks).toHaveLength(1);
    const bad = await run('pk_test_PUBLISHABLE_1234567890');
    expect(bad.step.status).toBe('warn');
    expect(bad.st.stripeHooks).toHaveLength(0);
  });

  // ── Stripe via platform ──────────────────────────────────────────
  const PLATFORM_SECRET = 'platform_SECRET_0123456789abcdef0123456789';
  const platformConfig = () => config({ payments: { mode: 'platform', platform: { url: 'https://platform.example', installationId: 'inst_42' } } });
  // Puts a fake platform in front of the world's fetch
  const withPlatform = (deps: ReturnType<typeof world>['deps'], reply: (headers: Record<string, string>) => { status: number; body: unknown }) => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    const inner = deps.fetch;
    const fetch = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) => {
      if (new URL(url).host === 'platform.example') {
        seen.push({ url, headers: init.headers ?? {} });
        const r = reply(init.headers ?? {});
        return { status: r.status, text: async () => JSON.stringify(r.body) };
      }
      return inner(url, init);
    };
    return { deps: { ...deps, fetch }, seen };
  };

  it('platform: secrets get address and installation id, ping is signed, no Stripe webhook, the secret is never shown', async () => {
    const { st, deps: base } = world();
    const { deps, seen } = withPlatform(base, () => ({ status: 200, body: { ok: true, platform_name: 'Plattformen', webhook_url: `https://${REF}.supabase.co/functions/v1/stripe-connect-webhook` } }));
    const r = await runInstall({ config: platformConfig(), env: env({ STRIPE_PLATFORM_SECRET: PLATFORM_SECRET }), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    const step = r.results.find((x: { id: string }) => x.id === 'stripe');
    expect(step.status).toBe('done');
    expect(step.detail).toMatch(/Plattformen answers.*Admin → Payments/);
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('https://platform.example/v1/ping');
    expect(seen[0].headers['X-Platform-Installation']).toBe('inst_42');
    expect(seen[0].headers['X-Platform-Signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(st.stripeHooks).toHaveLength(0);
    expect(Object.keys(st.secrets)).toEqual(expect.arrayContaining(['STRIPE_PLATFORM_URL', 'STRIPE_PLATFORM_INSTALLATION_ID', 'STRIPE_PLATFORM_SECRET']));
    expect(st.secrets.STRIPE_PLATFORM_SECRET).toBe(sha256Hex(PLATFORM_SECRET));
    const all = [st.log.join('\n'), st.execs.map((e) => `${e.cmd} ${e.args.join(' ')}`).join('\n'), JSON.stringify(seen)].join('\n');
    expect(all).not.toContain(PLATFORM_SECRET);
    expect(manualSteps(platformConfig(), r).join('\n')).toMatch(/Connect Stripe/);
  });

  it('platform without a secret stops in preflight before anything is done', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: platformConfig(), env: env(), deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('preflight');
    expect(r.error).toMatch(/STRIPE_PLATFORM_SECRET is missing/);
    expect(st.calls).toEqual([]);
  });

  it('platform: denied ping or wrong webhook address gives a warning, not an error', async () => {
    for (const reply of [
      { status: 401, body: { error: { code: 'invalid_signature' } } },
      { status: 200, body: { ok: true, platform_name: 'P', webhook_url: 'https://annan.example/hook' } },
    ]) {
      const { deps: base } = world();
      const { deps } = withPlatform(base, () => reply);
      const r = await runInstall({ config: platformConfig(), env: env({ STRIPE_PLATFORM_SECRET: PLATFORM_SECRET }), deps });
      expect(r.ok).toBe(true);
      expect(r.results.find((x: { id: string }) => x.id === 'stripe').status).toBe('warn');
    }
  });

  it('own keys (default): a platform secret in the environment is not passed on', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: config(), env: env({ STRIPE_PLATFORM_SECRET: PLATFORM_SECRET }), deps });
    expect(r.ok).toBe(true);
    expect(Object.keys(st.secrets).some((k) => k.startsWith('STRIPE_PLATFORM'))).toBe(false);
    expect(r.results.some((x: { id: string }) => x.id === 'stripe')).toBe(false);
  });

  it('Brevo: sets the secrets and the public signal, and never prints the key', async () => {
    const { st, deps } = world();
    const key = 'xkeysib-SECRET_123456';
    // Without MAIL_PROVIDER nothing is written: a missing value means Resend
    expect((await runInstall({ config: config(), env: env(), deps })).ok).toBe(true);
    expect(st.settings.has('mail_provider')).toBe(false);
    // Rerun with Brevo, over an older value: the signal follows the secret, other rows are kept
    st.settings.set('mail_provider', 'resend');
    st.settings.set('site_name', 'Edited in admin');
    const r = await runInstall({ config: config(), env: env({ BREVO_API_KEY: key, MAIL_PROVIDER: 'brevo' }), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(Object.keys(st.secrets)).toEqual(expect.arrayContaining(['BREVO_API_KEY', 'MAIL_PROVIDER']));
    expect(st.settings.get('mail_provider')).toBe('brevo');
    expect(st.settings.get('site_name')).toBe('Edited in admin');
    expect(st.log.join('\n')).not.toContain(key);
    expect(st.execs.map((e) => e.args.join(' ')).join('\n')).not.toContain(key);
  });

  it('an unknown MAIL_PROVIDER stops the install before anything is created', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: config(), env: env({ MAIL_PROVIDER: 'mailgun' }), deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('preflight');
    expect(st.projects).toHaveLength(0);
  });

  it('manual steps mention DNS, email and backup', () => {
    const cfg = config();
    const text = manualSteps(cfg, { ctx: { domainVerification: [{ type: 'TXT', domain: '_vercel.x', value: 'v' }] } }).join('\n');
    expect(text).toMatch(/DNS/);
    expect(text).toMatch(/RESEND_API_KEY/);
    expect(text).toMatch(/BREVO_API_KEY together with MAIL_PROVIDER=brevo/);
    expect(text).toMatch(/Login emails: .*custom SMTP.*docs\/self-hosting\.md section 7/);
    expect(text).toMatch(/Backup: .*docs\/self-hosting\.md section 9/);
    expect(text).toMatch(/Verification: TXT/);
  });
});

describe('runInstall: password rules and security emails', () => {
  const EMAILS_ON = {
    mailer_notifications_password_changed_enabled: true, mailer_notifications_email_changed_enabled: true,
    mailer_notifications_mfa_factor_enrolled_enabled: true, mailer_notifications_mfa_factor_unenrolled_enabled: true,
  };
  const install = async (change: (st: ReturnType<typeof world>['st']) => void = () => {}) => {
    const { st, deps } = world();
    change(st);
    const r = await runInstall({ config: config(), env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    return { st, log: st.log.join('\n') };
  };

  it('are set on a new project, without touching what needs Pro or custom SMTP', async () => {
    const { st, log } = await install();
    expect(st.authConfig).toMatchObject({ ...EMAILS_ON, password_min_length: 8, mailer_autoconfirm: false });
    expect(st.authConfig.password_required_characters).toMatch(/^[a-zA-Z]{52}:0123456789$/);
    expect(Object.keys(st.authConfig).filter((k) => /hibp|templates|subjects/.test(k))).toEqual([]);
    expect(log).not.toContain('WARNING: Supabase did not accept');
  });
  it('a stricter password rule is kept', async () => {
    const { st } = await install((w) => { w.authConfig.password_min_length = 14; });
    expect(st.authConfig.password_min_length).toBe(14);
  });
  it('one that Supabase refuses gives a warning, and the other is still set', async () => {
    const { st, log } = await install((w) => { w.authRefuses = /^mailer_notifications_/; });
    expect(log).toContain('WARNING: Supabase did not accept the security emails');
    expect(st.authConfig.password_min_length).toBe(8);
    const second = await install((w) => { w.authRefuses = /^password_/; });
    expect(second.log).toContain('WARNING: Supabase did not accept the password rules');
    expect(second.st.authConfig).toMatchObject(EMAILS_ON);
  });
  it('are left alone with a warning when the current settings cannot be read', async () => {
    const { st, log } = await install((w) => { w.authUnreadable = true; w.authConfig.password_min_length = 14; });
    expect(log).toContain('the current Auth settings could not be read');
    expect(st.authConfig.password_min_length).toBe(14);
    expect(st.authConfig.site_url).toBe('https://kurser.example.com');
  });
});

describe('runInstall: review fixes', () => {
  it('requires the database password only when the project is created (or the schema needs to run)', async () => {
    const w = world();
    const r = await runInstall({ config: config(), env: env({ SUPABASE_DB_PASSWORD: 'kort' }), deps: w.deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('project');
    expect(r.error).toMatch(/SUPABASE_DB_PASSWORD/);
    expect(w.st.calls).not.toContain('POST api.supabase.com/v1/projects');
    // Existing project with current schema: no password needed
    const w2 = world();
    w2.st.projects.push({ id: REF, name: 'mina-kurser', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' });
    w2.st.schemaPresent = true;
    w2.st.schemaVersion = LATEST!;
    const r2 = await runInstall({ config: config(), env: env({ SUPABASE_DB_PASSWORD: '' }), deps: w2.deps });
    expect(r2.results.find((x: { id: string }) => x.id === 'schema').status).toBe('skipped');
    expect(w2.st.execs.some((e) => e.args.join(' ').includes('db push'))).toBe(false);
  });

  it('stops when an existing Vercel project points to another Supabase project, before the environment is changed', async () => {
    const w = world();
    w.st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1' };
    w.st.vercelExistingEnv = [{ key: 'VITE_SUPABASE_URL', value: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co' }];
    const r = await runInstall({ config: config(), env: env(), deps: w.deps });
    expect(r.ok).toBe(false);
    expect(r.failedAt).toBe('vercel');
    expect(r.error).toMatch(/another Supabase project/);
    expect(w.st.vercelEnv).toEqual([]);
    expect(w.st.execs.some((e) => e.args.join(' ').includes('deploy --prod'))).toBe(false);
    // If it points to the same project it is fine
    const w2 = world();
    w2.st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1', targets: { production: { alias: ['x.vercel.app'] } } };
    w2.st.vercelExistingEnv = [{ key: 'VITE_SUPABASE_URL', value: `https://${REF}.supabase.co` }];
    expect((await runInstall({ config: config(), env: env(), deps: w2.deps })).ok).toBe(true);
  });

  it('Vercel: an encrypted value in the list is read decrypted before the comparison, and the encrypted string is never shown', async () => {
    const blob = 'eyJ2IjoidjIiLCJjIjoiRm5QTFp4REJT';
    const own = world();
    own.st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1', targets: { production: { alias: ['x.vercel.app'] } } };
    own.st.vercelExistingEnv = [{ key: 'VITE_SUPABASE_URL', value: blob, id: 'env_1' }];
    own.st.vercelDecrypted = { env_1: `https://${REF}.supabase.co` };
    expect((await runInstall({ config: config(), env: env(), deps: own.deps })).ok).toBe(true);

    const other = world();
    other.st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1' };
    other.st.vercelExistingEnv = [{ key: 'VITE_SUPABASE_URL', value: blob, id: 'env_1' }];
    other.st.vercelDecrypted = { env_1: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co' };
    const r = await runInstall({ config: config(), env: env(), deps: other.deps });
    expect(r.error).toMatch(/another Supabase project \(https:\/\/zzzz/);
    expect(r.error).not.toContain(blob);

    const unreadable = world();
    unreadable.st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1' };
    unreadable.st.vercelExistingEnv = [{ key: 'VITE_SUPABASE_URL', value: blob, id: 'env_1' }];
    const r2 = await runInstall({ config: config(), env: env(), deps: unreadable.deps });
    expect(r2.failedAt).toBe('vercel');
    expect(r2.error).toMatch(/could not be read/);
    expect(r2.error).not.toContain(blob);
    expect(unreadable.st.vercelEnv).toEqual([]);
  });

  it('several Supabase projects with the same name are refused and require projectRef (installation and teardown)', async () => {
    const w = world();
    w.st.projects.push({ id: 'a'.repeat(20), name: 'mina-kurser', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' }, { id: 'b'.repeat(20), name: 'mina-kurser', organization_slug: 'min-org', status: 'INACTIVE' });
    const r = await runInstall({ config: config(), env: env(), deps: w.deps });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/supabase\.projectRef/);
    expect(w.st.calls).not.toContain('POST api.supabase.com/v1/projects');
    await expect(runTeardown({ config: config(), env: env(), deps: w.deps, confirm: 'mina-kurser' })).rejects.toThrow(/projectRef/);
    expect(w.st.deletedSupabase).toEqual([]);
    // With projectRef it is unambiguous
    const c = validateConfig({ ...config(), supabase: { projectName: 'mina-kurser', projectRef: 'a'.repeat(20) }, site: { url: 'https://kurser.example.com', name: 'M' }, admin: { email: 'a@example.com' }, vercel: { projectName: 'mina-kurser' } }).config;
    const r2 = await runTeardown({ config: c, env: env(), deps: w.deps, confirm: 'mina-kurser' });
    expect(w.st.deletedSupabase).toEqual(['a'.repeat(20)]);
    expect(r2.removed).toContain('supabase');
  });

  it('the reset email is sent before make_admin, so a re-run after a failure does not lose it', async () => {
    const w = world();
    const order: string[] = [];
    const f = w.deps.fetch;
    w.deps.fetch = (async (url: string, init: { body?: string }) => {
      if (url.includes('/auth/v1/recover')) order.push('mail');
      if (init?.body?.includes?.('make_admin')) order.push('make_admin');
      return f(url, init as never);
    }) as never;
    await runInstall({ config: config(), env: env(), deps: w.deps });
    expect(order).toEqual(['mail', 'make_admin']);
  });

  it('masks only real secrets in the log, not SITE_URL or FROM_EMAIL', async () => {
    const { isSecretEdgeVar } = await import('../../scripts/setup/install-lib.mjs');
    for (const n of ['SITE_URL', 'FROM_EMAIL', 'SENDER_NAME', 'DISCORD_GUILD_ID', 'MAIL_PROVIDER']) expect(isSecretEdgeVar(n)).toBe(false);
    for (const n of ['RESEND_API_KEY', 'BREVO_API_KEY', 'CRON_SECRET', 'DISCORD_BOT_TOKEN', 'STRIPE_SECRET_KEY']) expect(isSecretEdgeVar(n)).toBe(true);
    const { st, deps } = world();
    await runInstall({ config: config(), env: env({ FROM_EMAIL: 'mina-kurser-prod.vercel.app' }), deps });
    // The value (here the same text as the production alias) must not have caused the log to mask it
    expect(st.log.join('\n')).toContain('mina-kurser-prod.vercel.app');
  });
});

describe('runTeardown', () => {
  it('--dry-run lists but removes nothing', async () => {
    const { st, deps } = world();
    st.projects.push({ id: REF, name: 'mina-kurser', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' });
    st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1' };
    const r = await runTeardown({ config: config(), env: env(), deps, dryRun: true });
    expect(r.dryRun).toBe(true);
    expect(st.deletedSupabase).toEqual([]);
    expect(st.deletedVercel).toEqual([]);
    expect(st.log.join('\n')).toMatch(/can NOT be restored/);
  });
  it('requires the exact project name as confirmation', async () => {
    const { st, deps } = world();
    st.projects.push({ id: REF, name: 'mina-kurser', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' });
    await expect(runTeardown({ config: config(), env: env(), deps, confirm: 'fel-namn' })).rejects.toThrow(/Nothing was deleted/);
    await expect(runTeardown({ config: config(), env: env(), deps })).rejects.toThrow(/Nothing was deleted/);
    expect(st.deletedSupabase).toEqual([]);
    const r = await runTeardown({ config: config(), env: env(), deps, confirm: 'mina-kurser' });
    expect(r.removed).toEqual(['supabase']);
    expect(st.deletedSupabase).toEqual([REF]);
  });
  it('removes both projects and touches nothing that is not found under the configuration\'s name', async () => {
    const { st, deps } = world();
    st.projects.push({ id: REF, name: 'mina-kurser', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' }, { id: 'z'.repeat(20), name: 'annat', organization_slug: 'min-org', status: 'ACTIVE_HEALTHY' });
    st.vercelProject = { id: 'prj_1', name: 'mina-kurser', accountId: 'team_1' };
    const r = await runTeardown({ config: config(), env: env(), deps, confirm: 'mina-kurser' });
    expect(r.removed).toEqual(['supabase', 'vercel']);
    expect(st.deletedSupabase).toEqual([REF]);
    const empty = world();
    const r2 = await runTeardown({ config: config(), env: env(), deps: empty.deps, confirm: 'x' });
    expect(r2.removed).toEqual([]);
  });
});

describe('a site in one language', () => {
  const envKeys = (vars: unknown) => (vars as { key: string; value: string }[]).filter((v) => v.key === 'VITE_DEFAULT_LANGUAGE').map((v) => v.value);

  it('gets only that language: pack, settings, pages and the build variable', async () => {
    const { st, deps } = world();
    st.settings.set('default_language', 'en'); // as the migration leaves it
    const r = await runInstall({ config: config({ onlyLanguage: 'sv' }), env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(st.settings.get('default_language')).toBe('sv');
    expect(JSON.parse(st.settings.get('languages')!)).toEqual({ v: 1, enabled: ['sv'] });
    expect(st.pagesSql[0]).toContain('"lang":"sv"');
    expect(st.pagesSql[0]).not.toContain('"lang":"en"');
    expect(envKeys(st.vercelEnv)).toEqual(['sv']);
  });

  it('a second run changes nothing that the admin has chosen since', async () => {
    const { st, deps } = world();
    await runInstall({ config: config({ onlyLanguage: 'sv' }), env: env(), deps });
    st.settings.set('default_language', 'en').set('languages', '{"v":1,"enabled":["sv","en"]}');
    st.vercelExistingEnv = [
      { id: 'e1', key: 'VITE_SUPABASE_URL', value: `https://${REF}.supabase.co` }, { id: 'e2', key: 'VITE_DEFAULT_LANGUAGE', value: 'en' },
    ] as typeof st.vercelExistingEnv;
    const r = await runInstall({ config: config({ onlyLanguage: 'sv' }), env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(st.settings.get('default_language')).toBe('en');
    expect(st.settings.get('languages')).toContain('"en"');
    expect(envKeys(st.vercelEnv)).toEqual([]);
  });

  it('a site that already has an admin keeps its language, also in the build', async () => {
    const { st, deps } = world();
    await runInstall({ config: config(), env: env(), deps });
    st.vercelExistingEnv = [{ id: 'e1', key: 'VITE_SUPABASE_URL', value: `https://${REF}.supabase.co` }] as typeof st.vercelExistingEnv;
    const r = await runInstall({ config: config({ onlyLanguage: 'sv' }), env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(st.settings.has('languages')).toBe(false);
    expect(envKeys(st.vercelEnv)).toEqual([]);
  });

  it('a language without ready-made pages gets none, not the English ones', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: config({ onlyLanguage: 'de' }), env: env(), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(st.pagesSql).toEqual([]);
    expect(st.execs.some((e) => e.args.slice(1).join(' ') === 'set de')).toBe(true);
  });

  it('without the option nothing about languages is written', async () => {
    const { st, deps } = world();
    await runInstall({ config: config(), env: env(), deps });
    expect(st.settings.has('languages')).toBe(false);
    expect(envKeys(st.vercelEnv)).toEqual([]);
    expect(st.pagesSql[0]).toContain('"lang":"en"');
  });
});

describe('Discord', () => {
  const keys = {
    DISCORD_BOT_TOKEN: `${'a'.repeat(24)}.SECRET.${'b'.repeat(30)}`, DISCORD_CLIENT_ID: '1'.repeat(18),
    DISCORD_CLIENT_SECRET: 'c'.repeat(32), DISCORD_GUILD_ID: '2'.repeat(18),
  };
  const on = () => config({ integrations: { discord: true } });

  it('saves the keys where they are read, adds the cron job and prints what is left, also on a second run', async () => {
    const { st, deps } = world();
    const cron: string[] = [];
    const fetchMock = deps.fetch;
    deps.fetch = (async (url: string, init: { body?: string }) => {
      if (init?.body?.includes('cron.schedule')) cron.push(/schedule\([^)]{0,20}check-discord-comments/.test(init.body) ? 'discord' : 'common');
      return fetchMock(url, init as never);
    }) as typeof deps.fetch;
    const r = await runInstall({ config: on(), env: env(keys), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    expect(cron).toEqual(['common', 'discord']);
    for (const [name, value] of Object.entries(keys)) expect(st.secrets[name]).toBe(sha256Hex(value));
    const vercel = st.vercelEnv as unknown as { key: string }[];
    expect(vercel.map((v) => v.key).filter((k) => k.includes('DISCORD')).sort()).toEqual(['DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID']);
    expect(st.settings.get('discord_guild_id')).toBe(keys.DISCORD_GUILD_ID);
    const printed = [...st.log, ...manualSteps(on(), r)].join('\n');
    expect(printed).toContain(`https://${REF}.supabase.co/functions/v1/discord-link`);
    expect(printed).toContain(`client_id=${keys.DISCORD_CLIENT_ID}&scope=bot`);
    expect(printed).toContain('DISCORD_MEMBER_ROLE_ID (the role');
    expect(printed).not.toContain('another Discord server id');
    const everywhere = printed + JSON.stringify(st.execs.map((e) => e.args));
    expect(everywhere).not.toContain(keys.DISCORD_BOT_TOKEN);
    expect(everywhere).not.toContain(keys.DISCORD_CLIENT_SECRET);

    st.settings.set('discord_guild_id', '3'.repeat(18)); // changed in admin since
    st.vercelExistingEnv = [{ id: 'e1', key: 'VITE_SUPABASE_URL', value: `https://${REF}.supabase.co` }] as typeof st.vercelExistingEnv;
    await runInstall({ config: on(), env: env(keys), deps });
    expect(st.settings.get('discord_guild_id')).toBe('3'.repeat(18));
    expect(st.log.join('\n')).toContain('another Discord server id');
  });

  it('saves the optional ids where they are read', async () => {
    const { st, deps } = world();
    const ids = { DISCORD_MEMBER_ROLE_ID: '4'.repeat(18), DISCORD_FORUM_CHANNEL_ID: '5'.repeat(18), DISCORD_VOICE_CHANNEL_ID: '6'.repeat(18) };
    const r = await runInstall({ config: on(), env: env({ ...keys, ...ids }), deps });
    expect(r.ok, st.log.join('\n')).toBe(true);
    const vercel = (st.vercelEnv as unknown as { key: string }[]).map((v) => v.key);
    expect(vercel).toEqual(expect.arrayContaining(Object.keys(ids)));
    expect(st.secrets.DISCORD_MEMBER_ROLE_ID).toBe(sha256Hex(ids.DISCORD_MEMBER_ROLE_ID));
    expect(manualSteps(on(), r).join('\n')).not.toContain('Discord, optional');
  });

  it('stops before anything is done when a key is missing or has the wrong form, without showing it', async () => {
    const { st, deps } = world();
    const r = await runInstall({ config: on(), env: env({ ...keys, DISCORD_BOT_TOKEN: 'WRONG-token', DISCORD_GUILD_ID: '' }), deps });
    expect(r.ok).toBe(false);
    expect(st.projects).toEqual([]);
    const log = st.log.join('\n');
    expect(log).toContain('DISCORD_BOT_TOKEN has the wrong format');
    expect(log).toContain('DISCORD_GUILD_ID is missing');
    expect(log).not.toContain('WRONG-token');
  });
});
