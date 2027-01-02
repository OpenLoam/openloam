import { PASSWORD_MIN_LENGTH as FORM_MIN_LENGTH } from '@/lib/password';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CRON_SECRET_RE, EXPERIMENTAL_WARNING, MODULE_IDS, OPTIONAL_EDGE_SECRETS, PASSWORD_LETTERS_AND_DIGITS, PASSWORD_MIN_LENGTH, SECURITY_EMAIL_FIELDS, STEP_DESCRIPTIONS, buildAccountSecurity, buildAuthConfig, buildCaptchaConfig, buildEdgeSecrets, buildPlan,
  buildSettingsRows, buildVercelEnv, checkProjectLimit, freeLimitMessage, createRedactor, diffSecrets, envFileContent, fillConfigInteractively, askLanguages, askOwnerName, askDiscordKeys, askOnlyLanguage, onlyLanguageNotes, onlyLanguageSql, unknownLanguage, parseLanguageAnswer,
  fingerprint, generateCronSecret, isValidRef, makeAdminSql, mergeAllowList, nodeMajor, parseDeployUrl, parseInstallArgs,
  mailKeyWarning, mailProviderProblem, mailProviderRow,
  classifyStripeKey, fillSystemPages, pickKeys, sha256Hex, systemPagesSql, validateConfig, vaultSecretsSql, writeSecretFile,
} from '../../scripts/setup/install-lib.mjs';
import { MODULE_IDS as APP_MODULE_IDS } from '@/modules/settings';

const ROOT = join(__dirname, '../..');
const PACKS = [{ code: 'de', name: 'Deutsch' }, { code: 'sv', name: 'Svenska' }];
const good = () => ({
  ref: 'v1.0.0',
  site: { url: 'https://kurser.example.com', name: 'Mina kurser', ownerName: 'Anna', contactEmail: 'hej@example.com' },
  admin: { email: 'anna@example.com' },
  supabase: { organization: 'min-org', projectName: 'mina-kurser', region: 'eu-north-1' },
  vercel: { projectName: 'mina-kurser', domain: 'kurser.example.com' },
});

describe('parseInstallArgs', () => {
  it('reads flags and values', () => {
    const a = parseInstallArgs(['--config', 'a.json', '--ref', 'v1', '--dry-run']);
    expect(a).toMatchObject({ config: 'a.json', ref: 'v1', dryRun: true, unknown: [] });
  });
  it('flags without a value and unknown flags are reported', () => {
    expect(parseInstallArgs(['--ref']).unknown).toHaveLength(1);
    expect(parseInstallArgs(['--ref', '--dry-run']).unknown).toHaveLength(1);
    expect(parseInstallArgs(['--nope']).unknown).toEqual(['--nope']);
  });
});

describe('isValidRef / nodeMajor', () => {
  it('accepts tags and refuses flags and path tricks', () => {
    for (const ok of ['v1.0.0', 'release/2026-12', 'main']) expect(isValidRef(ok)).toBe(true);
    for (const bad of ['--upload-pack=x', '-x', 'a b', 'a;b', '$(id)', '../x', '', 'a..b']) expect(isValidRef(bad)).toBe(false);
  });
  it('reads the major from the version string', () => {
    expect(nodeMajor('v22.3.1')).toBe(22);
    expect(nodeMajor('20.0.0')).toBe(20);
  });
});

describe('validateConfig', () => {
  it('accepts a complete configuration and normalizes', () => {
    const { config, errors, warnings } = validateConfig(good());
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(config.site.url).toBe('https://kurser.example.com');
    expect(config.vercel.deploy).toBe(true);
    expect(config.supabase.seed).toBe(false);
  });
  it('warns when no release is chosen', () => {
    const c = good();
    delete (c as { ref?: string }).ref;
    expect(validateConfig(c).warnings.join()).toMatch(/No release chosen/);
  });
  it('refuses secrets in the file, wherever they are', () => {
    const c = good() as Record<string, unknown>;
    (c.supabase as Record<string, unknown>).accessToken = 'x';
    (c.vercel as Record<string, unknown>).apiKey = 'y';
    (c as Record<string, unknown>).dbPassword = 'z';
    const { errors } = validateConfig(c);
    expect(errors.filter((e) => /secrets must not/.test(e))).toHaveLength(3);
  });
  it('checks address, email, name and region', () => {
    const c = good();
    c.site.url = 'http://x.se';
    c.admin.email = 'inte-en-adress';
    c.supabase.region = 'Stockholm';
    c.vercel.projectName = 'Stora Bokstäver';
    const { errors } = validateConfig(c);
    expect(errors.join('\n')).toMatch(/https/);
    expect(errors.join('\n')).toMatch(/admin\.email/);
    expect(errors.join('\n')).toMatch(/region/);
    expect(errors.join('\n')).toMatch(/vercel\.projectName/);
  });
  it('refuses an address with a path or credentials and an invalid ref', () => {
    const c = good();
    c.site.url = 'https://user:pw@x.test/sida';
    c.ref = '--bad';
    const { errors } = validateConfig(c);
    expect(errors.some((e) => /site\.url/.test(e))).toBe(true);
    expect(errors.some((e) => /ref/.test(e))).toBe(true);
  });
  it('does not require organization/region when the project reference is given', () => {
    const c = { ...good(), supabase: { projectName: 'mina-kurser', projectRef: 'abcdefghijklmnopqrst' } };
    expect(validateConfig(c).errors).toEqual([]);
  });
  it('validates modules and tax', () => {
    const c = { ...good(), modules: { payments: false, finnsinte: true }, tax: { rate: 150, country: 'Sverige' } };
    const { errors } = validateConfig(c);
    expect(errors.some((e) => /finnsinte/.test(e))).toBe(true);
    expect(errors.some((e) => /tax\.rate/.test(e))).toBe(true);
    expect(errors.some((e) => /tax\.country/.test(e))).toBe(true);
  });
  it('module ids are the same as the app\'s', () => {
    expect([...MODULE_IDS].sort()).toEqual([...APP_MODULE_IDS].sort());
  });
  it('the example config is valid and without secrets', () => {
    const raw = JSON.parse(readFileSync(join(ROOT, 'scripts/setup/install.example.json'), 'utf8'));
    expect(validateConfig(raw).errors).toEqual([]);
  });
});

describe('fillConfigInteractively', () => {
  it('asks only for what is missing and uses default values', async () => {
    const asked: string[] = [];
    const answers: Record<string, string> = {
      'Site address': 'https://x.se', 'Site name': 'Min Sajt', 'Email address of the first admin': 'a@x.test',
      'Supabase organization slug': 'org',
    };
    const ask = async (q: string, o: { fallback?: string }) => {
      asked.push(q);
      const key = Object.keys(answers).find((k) => q.startsWith(k));
      return key ? answers[key] : (o.fallback ?? '');
    };
    const c = await fillConfigInteractively({ site: { url: 'https://redan.se' } }, ask);
    expect(asked.some((q) => q.startsWith('Site address'))).toBe(false);
    expect(c.site.name).toBe('Min Sajt');
    expect(c.site.ownerName).toBe('Min Sajt');
    expect(c.supabase.projectName).toBe('min-sajt');
    expect(c.supabase.region).toBe('eu-north-1');
    expect(validateConfig(c).errors).toEqual([]);
    expect(c.languages).toBeUndefined();
  });
  it('asks who runs the site; Enter or a missing name gives the site name, never a placeholder', async () => {
    expect(await askOwnerName(async () => ' Anna AB ', 'Min Sajt')).toBe('Anna AB');
    expect(await askOwnerName(async () => '', 'Min Sajt')).toBe('Min Sajt');
    const raw = good();
    const { config } = validateConfig({ ...raw, site: { ...raw.site, ownerName: undefined } });
    expect(buildSettingsRows(config)).toContainEqual({ key: 'owner_name', value: 'Mina kurser' });
  });
  it('asks which languages to include; Enter gives English only', async () => {
    const ask = (reply: string) => async (q: string, o: { fallback?: string }) => (q.startsWith('Languages') ? reply : (o.fallback ?? ''));
    expect((await fillConfigInteractively(good(), ask('SV, de'), { availableLanguages: PACKS })).languages).toEqual(['sv', 'de']);
    expect((await fillConfigInteractively(good(), ask(''), { availableLanguages: PACKS })).languages).toEqual([]);
  });
  it('understands codes, names and "all", and reports what does not exist', () => {
    expect(parseLanguageAnswer('sv, Deutsch sv en', PACKS)).toEqual({ languages: ['sv', 'de'], unknown: [] });
    expect(parseLanguageAnswer('ALL', PACKS)).toEqual({ languages: ['de', 'sv'], unknown: [] });
    expect(parseLanguageAnswer('sv, xx', PACKS)).toEqual({ languages: ['sv'], unknown: ['xx'] });
  });
  it('asks again after an unknown language, and Enter keeps the installed ones', async () => {
    const asked: string[] = [];
    const replies = ['se', 'sv'];
    const ask = async (q: string) => { asked.push(q); return replies.shift() ?? ''; };
    expect(await askLanguages(ask, PACKS)).toEqual(['sv']);
    expect(asked[0]).toContain('sv = Svenska');
    expect(asked[1]).toContain('no language pack for se');
    expect(await askLanguages(ask, PACKS, { installed: ['de'] })).toEqual(['de']);
    expect(await askLanguages(async () => 'en', PACKS, { installed: ['de'] })).toEqual([]);
  });
  it('validates the languages', () => {
    expect(validateConfig(good()).config.languages).toBeNull();
    expect(validateConfig({ ...good(), languages: ['en', 'sv', 'sv'] }).config.languages).toEqual(['sv']);
    for (const languages of ['sv', ['../x'], [1]]) expect(validateConfig({ ...good(), languages }).errors.join()).toContain('languages');
  });
});

describe('secrets', () => {
  it('CRON_SECRET: 64 hex characters following the format, fingerprint of 12 characters', () => {
    const s = generateCronSecret();
    expect(s).toMatch(/^[0-9a-f]{64}$/);
    expect(CRON_SECRET_RE.test(s)).toBe(true);
    expect(fingerprint(s)).toBe(sha256Hex(s).slice(0, 12));
    expect(fingerprint(s)).toHaveLength(12);
    expect(generateCronSecret()).not.toBe(s);
  });
  it('the redactor hides registered values but skips short ones', () => {
    const r = createRedactor();
    r.add('hemligt-värde-123', 'kort');
    expect(r('x hemligt-värde-123 y kort')).toBe('x *** y kort');
  });
  it('envFileContent quotes and refuses line breaks, SUPABASE_ and bad names', () => {
    expect(envFileContent({ A_B: 'abc', C: 'har blanksteg "och" citat' })).toBe('A_B=abc\nC="har blanksteg \\"och\\" citat"\n');
    expect(() => envFileContent({ A: 'a\nB=1' })).toThrow(/line break/);
    expect(() => envFileContent({ SUPABASE_URL: 'x' })).toThrow();
    expect(() => envFileContent({ 'a b': 'x' })).toThrow();
    expect(() => envFileContent({ A: '' })).toThrow();
  });
  it('writeSecretFile gives 600 in a 700 directory and cleanup deletes everything', () => {
    const f = writeSecretFile(fs, tmpdir(), 's.env', 'A=1\n');
    expect(readFileSync(f.path, 'utf8')).toBe('A=1\n');
    if (process.platform !== 'win32') {
      expect((statSync(f.path).mode & 0o777).toString(8)).toBe('600');
      expect((statSync(join(f.path, '..')).mode & 0o777).toString(8)).toBe('700');
    }
    f.cleanup();
    expect(existsSync(f.path)).toBe(false);
  });
  it('buildEdgeSecrets takes only known optional names and requires a valid CRON_SECRET', () => {
    const cron = generateCronSecret();
    const out = buildEdgeSecrets({ cronSecret: cron, siteUrl: 'https://x.se', env: { RESEND_API_KEY: ' re_x ', SUPABASE_SERVICE_ROLE_KEY: 'nej', PATH: '/bin', STRIPE_SECRET_KEY: '' } });
    expect(Object.keys(out).sort()).toEqual(['CRON_SECRET', 'RESEND_API_KEY', 'SITE_URL']);
    expect(out.RESEND_API_KEY).toBe('re_x');
    expect(() => buildEdgeSecrets({ cronSecret: 'kort', siteUrl: 'x', env: {} })).toThrow();
    expect(OPTIONAL_EDGE_SECRETS.some((n) => n.startsWith('SUPABASE_') || n.startsWith('VITE_'))).toBe(false);
  });
  it('email: Brevo secrets are passed on, and the public signal follows MAIL_PROVIDER', () => {
    const env = { BREVO_API_KEY: ' xkeysib-x ', MAIL_PROVIDER: ' Brevo ' };
    const out = buildEdgeSecrets({ cronSecret: generateCronSecret(), siteUrl: 'https://x.se', env });
    expect(out).toMatchObject({ BREVO_API_KEY: 'xkeysib-x', MAIL_PROVIDER: 'Brevo' });
    expect(mailProviderRow(env)).toEqual({ key: 'mail_provider', value: 'brevo' });
    expect(mailProviderRow({})).toBeNull();
    expect(mailProviderRow({ MAIL_PROVIDER: ' ' })).toBeNull();
  });
  it('email: an unknown provider is a problem, a key without its provider gives a warning', () => {
    expect(mailProviderProblem({ MAIL_PROVIDER: 'mailgun' })).toMatch(/supported: resend, brevo/);
    for (const env of [{}, { MAIL_PROVIDER: '' }, { MAIL_PROVIDER: 'RESEND' }, { MAIL_PROVIDER: 'brevo' }]) expect(mailProviderProblem(env)).toBeNull();
    const forgotten = mailKeyWarning({ BREVO_API_KEY: 'xkeysib-geheim' });
    expect(forgotten).toMatch(/MAIL_PROVIDER=brevo/);
    expect(forgotten).not.toMatch(/geheim/);
    expect(mailKeyWarning({ MAIL_PROVIDER: 'brevo' })).toMatch(/BREVO_API_KEY is not/);
    for (const env of [{}, { RESEND_API_KEY: 'x' }, { MAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'x' }]) expect(mailKeyWarning(env)).toBeNull();
  });
  it('diffSecrets sets only what differs (digest = SHA-256)', () => {
    const desired = { A: 'ett', B: 'två', C: 'tre' };
    const existing = [{ name: 'A', value: sha256Hex('ett') }, { name: 'B', value: sha256Hex('annat') }];
    expect(diffSecrets(desired, existing)).toEqual({ toSet: ['B', 'C'], same: ['A'] });
    expect(diffSecrets(desired, null).toSet).toEqual(['A', 'B', 'C']);
  });
});

describe('Supabase', () => {
  const proj = (name: string, status = 'ACTIVE_HEALTHY', org = 'o') => ({ id: name.padEnd(20, 'x'), name, status, organization_slug: org });
  it('Free: two active projects stop the creation, counted across all organizations', () => {
    const r = checkProjectLimit([proj('a'), proj('c', 'INACTIVE'), proj('d', 'ACTIVE_HEALTHY', 'annan')]);
    expect(r.ok).toBe(false);
    expect(r.active).toBe(2);
    expect(r.message).toMatch(/two active projects per user/);
    expect(r.message).toMatch(/a, d/);
    expect(checkProjectLimit([proj('a'), proj('b', 'PAUSED')]).ok).toBe(true);
    expect(checkProjectLimit([proj('a'), proj('b')], { assumePaidPlan: true }).ok).toBe(true);
  });
  it('freeLimitMessage recognizes Supabase\'s refusal at the Free limit, nothing else', () => {
    const body = '{"message":"The following organization members have reached their maximum limits for the number of active free projects"}';
    expect(freeLimitMessage({ status: 400, body })).toMatch(/^Supabase refused to create the project/);
    expect(freeLimitMessage({ status: 400, body: '{"message":"Invalid region"}' })).toBeNull();
    expect(freeLimitMessage({ status: 500, body })).toBeNull();
    expect(freeLimitMessage(new Error('network down'))).toBeNull();
  });
  it('pickKeys requires both anon and service_role', () => {
    expect(pickKeys([{ name: 'anon', api_key: 'a' }, { name: 'service_role', api_key: 's' }])).toEqual({ anon: 'a', service: 's' });
    expect(() => pickKeys([{ name: 'anon', api_key: 'a' }])).toThrow();
  });
  it('auth config merges existing redirect URLs without duplicates, and enables confirmation', () => {
    const c = buildAuthConfig({ siteUrl: 'https://x.se', allowList: ['https://x.se/**', 'https://p.vercel.app/**'], existingAllowList: 'https://x.se/**, http://localhost:5173/**' });
    expect(c.uri_allow_list.split(',')).toEqual(['https://x.se/**', 'http://localhost:5173/**', 'https://p.vercel.app/**']);
    expect(c.mailer_autoconfirm).toBe(false);
    expect(mergeAllowList(undefined, ['a'])).toBe('a');
  });
  it('password rules and security emails: a new project gets all of them, the same rule as the forms', () => {
    const [password, emails] = buildAccountSecurity({ password_min_length: 6, password_required_characters: '' });
    expect(password.body).toEqual({ password_min_length: 8, password_required_characters: PASSWORD_LETTERS_AND_DIGITS });
    expect(Object.keys(emails.body)).toEqual(SECURITY_EMAIL_FIELDS);
    expect(Object.values(emails.body).every((v) => v === true)).toBe(true);
    expect(PASSWORD_MIN_LENGTH).toBe(FORM_MIN_LENGTH);
  });
  it('password rules: a stricter rule is kept, and what is already set is not sent', () => {
    const on = Object.fromEntries(SECURITY_EMAIL_FIELDS.map((f: string) => [f, true]));
    const strict = { password_min_length: 12, password_required_characters: 'abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789' };
    expect(buildAccountSecurity({ ...strict, ...on }).map((p: { body: object }) => p.body)).toEqual([{}, {}]);
  });
  it('captcha config uses Turnstile', () => {
    expect(buildCaptchaConfig('s')).toMatchObject({ security_captcha_enabled: true, security_captcha_provider: 'turnstile' });
  });
  it('Vault SQL: the same entries as set-cron-secrets.sh and strict validation against SQL injection', () => {
    const sh = readFileSync(join(ROOT, 'scripts/setup/set-cron-secrets.sh'), 'utf8');
    const sql = vaultSecretsSql({ cronSecret: 'a'.repeat(64), projectUrl: 'https://abcdefghijklmnopqrst.supabase.co' });
    for (const name of ['cron_secret', 'project_url']) {
      expect(sql).toContain(`'${name}'`);
      expect(sh).toContain(`'${name}'`);
    }
    expect(() => vaultSecretsSql({ cronSecret: "a'; DROP TABLE x;--aaaaaaaaaa", projectUrl: 'https://abcdefghijklmnopqrst.supabase.co' })).toThrow();
    expect(() => vaultSecretsSql({ cronSecret: 'a'.repeat(64), projectUrl: "https://x.supabase.co'--" })).toThrow();
  });
  it('make_admin SQL refuses quotation marks', () => {
    expect(makeAdminSql('a@x.test')).toBe("SELECT public.make_admin('a@x.test') AS admin_id;");
    expect(() => makeAdminSql("a'b@x.test")).toThrow();
  });
});

describe('site settings and Vercel', () => {
  it('settings: only what is given, modules and tax are serialized in the app\'s format', () => {
    const cfg = validateConfig({ ...good(), modules: { payments: false }, tax: { country: 'no', rate: 25 } }).config;
    const rows = Object.fromEntries(buildSettingsRows(cfg).map((r) => [r.key, r.value]));
    expect(Object.keys(rows).sort()).toEqual(['contact_email', 'modules', 'owner_name', 'site_name', 'site_url', 'tax_profile']);
    const modules = JSON.parse(rows.modules);
    expect(modules.v).toBe(1);
    expect(modules.enabled.payments).toBe(false);
    expect(modules.enabled.courses).toBe(true);
    expect(JSON.parse(rows.tax_profile)).toMatchObject({ v: 1, country: 'NO', rate: 25, useStripeTax: true });
    const minimal = validateConfig({ ...good(), site: { url: 'https://x.se', name: 'X' } }).config;
    expect(buildSettingsRows(minimal).map((r) => r.key)).toEqual(['site_url', 'site_name', 'owner_name']);
  });
  it('Vercel environment: only public VITE_ values for Production, no service role', () => {
    const cfg = validateConfig(good()).config;
    const vars = buildVercelEnv({ supabaseUrl: 'https://abcdefghijklmnopqrst.supabase.co', anonKey: 'anon', config: cfg });
    for (const v of vars) {
      expect(v.key).toMatch(/^VITE_/);
      expect(v.target).toEqual(['production']);
    }
    expect(vars.map((v) => v.key)).toContain('VITE_SUPABASE_ANON_KEY');
    expect(vars.find((v) => v.key === 'VITE_SITE_DOMAIN')?.value).toBe('kurser.example.com');
    expect(JSON.stringify(vars)).not.toMatch(/service|secret|token/i);
  });
  it('parseDeployUrl takes the last line and refuses anything else', () => {
    expect(parseDeployUrl('Inspect: x\nhttps://p-abc.vercel.app\n')).toBe('https://p-abc.vercel.app');
    expect(parseDeployUrl('fel\n')).toBeNull();
  });
});

describe('buildPlan (--dry-run)', () => {
  it('lists the steps in order, with Vercel only when it is to be deployed', () => {
    const cfg = validateConfig(good()).config;
    const ids = buildPlan(cfg).map((s) => s.id);
    expect(ids).toEqual(['preflight', 'source', 'languages', 'project', 'schema', 'auth', 'secrets', 'functions', 'cron', 'settings', 'pages', 'vercel', 'admin', 'verify', 'manual']);
    const noVercel = validateConfig({ ...good(), vercel: { projectName: 'p', deploy: false } }).config;
    expect(buildPlan(noVercel).map((s) => s.id)).not.toContain('vercel');
    expect(buildPlan(cfg, { env: { TURNSTILE_SECRET_KEY: 'x' } }).map((s) => s.id)).toContain('captcha');
  });
  it('every possible step has a short description', () => {
    const cfg = validateConfig(good()).config;
    const steps = buildPlan(cfg, { env: { TURNSTILE_SECRET_KEY: 'x' } });
    for (const s of steps) {
      expect(s.description, s.id).toBeTruthy();
      expect(s.description.split(/(?<=\.)\s+/).length, s.id).toBeLessThanOrEqual(2);
    }
    // stripe and captcha are only in some plans; they must still be described
    for (const id of ['stripe', 'captcha']) expect(STEP_DESCRIPTIONS[id as keyof typeof STEP_DESCRIPTIONS]).toBeTruthy();
  });
  it('the plan contains no secrets', () => {
    const cfg = validateConfig(good()).config;
    expect(JSON.stringify(buildPlan(cfg, { env: { SUPABASE_ACCESS_TOKEN: 'geheim-token-xyz', TURNSTILE_SECRET_KEY: 'geheim-ts' } }))).not.toMatch(/geheim/);
  });
});

describe('Windows quoting and production address', () => {
  it('quotes command and arguments with spaces', async () => {
    const { buildWinCommand, needsShell } = await import('../../scripts/setup/install-node.mjs');
    expect(buildWinCommand('supabase', ['--env-file', 'C:\\Users\\Anna Svensson\\AppData\\Local\\Temp\\s.env'])).toBe('"supabase" "--env-file" "C:\\Users\\Anna Svensson\\AppData\\Local\\Temp\\s.env"');
    expect(needsShell('supabase', true)).toBe(true);
    expect(needsShell('git', true)).toBe(false);
    expect(needsShell('C:\\Program Files\\nodejs\\node.exe', true)).toBe(false);
    expect(needsShell('supabase', false)).toBe(false);
  });
  it('pickProductionUrl prefers .vercel.app and tolerates missing aliases', async () => {
    const { pickProductionUrl } = await import('../../scripts/setup/install-lib.mjs');
    expect(pickProductionUrl({ targets: { production: { alias: ['kurser.example.com', 'p-abc-team.vercel.app', 'p.vercel.app'] } } })).toBe('https://p.vercel.app');
    expect(pickProductionUrl({ alias: [{ domain: 'x.example.com' }] })).toBe('https://x.example.com');
    expect(pickProductionUrl({})).toBeNull();
  });
  it('tools get only a limited environment', async () => {
    const { baseCliEnv } = await import('../../scripts/setup/install-lib.mjs');
    const e = baseCliEnv({ PATH: '/bin', STRIPE_SECRET_KEY: 'x', HOME: '/h' }, { SUPABASE_ACCESS_TOKEN: 't' });
    expect(Object.keys(e).sort()).toEqual(['HOME', 'PATH', 'SUPABASE_ACCESS_TOKEN']);
  });
});

describe('experimentell-varning', () => {
  it('mentions mocks and the manual steps', () => {
    expect(EXPERIMENTAL_WARNING).toMatch(/EXPERIMENTAL/);
    expect(EXPERIMENTAL_WARNING).toMatch(/mocks/);
    expect(EXPERIMENTAL_WARNING).toContain('docs/self-hosting.md');
  });
  it.each(['install.mjs', 'teardown.mjs'])('%s shows the warning in its help text', (file) => {
    const src = readFileSync(join(process.cwd(), 'scripts/setup', file), 'utf8');
    expect(src).toContain('EXPERIMENTAL_WARNING');
  });
  it('quick install in docs has the warning box', () => {
    const doc = readFileSync(join(process.cwd(), 'docs/self-hosting.md'), 'utf8');
    expect(doc).toMatch(/Quick install with the setup script \(experimental\)\n\n> \*\*⚠️ Experimental:\*\*/);
  });
});

describe('classifyStripeKey', () => {
  it('accepts restricted and secret keys in test and live', () => {
    expect(classifyStripeKey('rk_test_51AbCdEf1234567890')).toEqual({ valid: true, kind: 'restricted', mode: 'test' });
    expect(classifyStripeKey('rk_live_51AbCdEf1234567890')).toEqual({ valid: true, kind: 'restricted', mode: 'live' });
    expect(classifyStripeKey('sk_test_51AbCdEf1234567890')).toEqual({ valid: true, kind: 'secret', mode: 'test' });
    expect(classifyStripeKey(' sk_live_51AbCdEf1234567890\n')).toEqual({ valid: true, kind: 'secret', mode: 'live' });
  });

  it('rejects publishable key, webhook secret, empty and junk', () => {
    for (const k of ['pk_test_51AbCdEf1234567890', 'whsec_1234567890abcdef', 'rk_1234567890abcdef', 'sk_test_', '', undefined, null]) {
      expect(classifyStripeKey(k).valid, String(k)).toBe(false);
    }
  });
});

// ── Stripe Connect via platform ──────────────────────────────────────
import * as platformLib from '../../scripts/setup/install-lib.mjs';
import VECTORS from '../../supabase/functions/_shared/platformSignature.vectors.json';

const baseCfg = {
  site: { url: 'https://kurser.example.com', name: 'Mina kurser' },
  admin: { email: 'anna@example.com' },
  supabase: { organization: 'min-org', projectName: 'mina-kurser', region: 'eu-north-1' },
  vercel: { projectName: 'mina-kurser' },
};

describe('payments', () => {
  it('default is own keys', () => {
    const { config, errors } = platformLib.validateConfig(baseCfg);
    expect(errors).toEqual([]);
    expect(config.payments).toEqual({ mode: 'keys', platform: null });
  });

  it('platform requires an https address and installation id; the secret must not be in the file', () => {
    const ok = platformLib.validateConfig({ ...baseCfg, payments: { mode: 'platform', platform: { url: 'https://platform.example/', installationId: 'inst_42' } } });
    expect(ok.errors).toEqual([]);
    expect(ok.config.payments).toEqual({ mode: 'platform', platform: { url: 'https://platform.example', installationId: 'inst_42' } });

    const bad = platformLib.validateConfig({ ...baseCfg, payments: { mode: 'platform', platform: { url: 'http://platform.example', installationId: 'a b' } } });
    expect(bad.errors.join('\n')).toMatch(/payments\.platform\.url/);
    expect(bad.errors.join('\n')).toMatch(/payments\.platform\.installationId/);

    const secret = platformLib.validateConfig({ ...baseCfg, payments: { mode: 'platform', platform: { url: 'https://p.example', installationId: 'i', secret: 'x' } } });
    expect(secret.errors.join('\n')).toMatch(/payments\.platform\.secret: secrets must not be in the config file/);

    expect(platformLib.validateConfig({ ...baseCfg, payments: { mode: 'annat' } }).errors.join('\n')).toMatch(/payments\.mode/);
  });

  it('buildEdgeSecrets: address and id from the configuration in platform mode, platform secret never in keys mode', () => {
    const env = { STRIPE_PLATFORM_SECRET: 'x'.repeat(40) };
    const cron = 'a'.repeat(64);
    const platform = platformLib.buildEdgeSecrets({ cronSecret: cron, siteUrl: 'https://s.example', env, payments: { mode: 'platform', platform: { url: 'https://p.example', installationId: 'inst_1' } } });
    expect(platform).toMatchObject({ STRIPE_PLATFORM_URL: 'https://p.example', STRIPE_PLATFORM_INSTALLATION_ID: 'inst_1', STRIPE_PLATFORM_SECRET: 'x'.repeat(40) });
    const keys = platformLib.buildEdgeSecrets({ cronSecret: cron, siteUrl: 'https://s.example', env, payments: { mode: 'keys', platform: null } });
    expect(Object.keys(keys).some((k) => k.startsWith('STRIPE_PLATFORM'))).toBe(false);
    // Address and id are logged in plain text, the secret is masked
    expect(platformLib.isSecretEdgeVar('STRIPE_PLATFORM_URL')).toBe(false);
    expect(platformLib.isSecretEdgeVar('STRIPE_PLATFORM_INSTALLATION_ID')).toBe(false);
    expect(platformLib.isSecretEdgeVar('STRIPE_PLATFORM_SECRET')).toBe(true);
  });

  it('requirePlatformSecret: a missing or too short secret gives an error', () => {
    expect(platformLib.requirePlatformSecret({})).toMatch(/missing/);
    expect(platformLib.requirePlatformSecret({ STRIPE_PLATFORM_SECRET: 'kort' })).toMatch(/wrong format/);
    expect(platformLib.requirePlatformSecret({ STRIPE_PLATFORM_SECRET: 'y'.repeat(32) })).toBeNull();
  });

  it('the signing matches the test vectors (same as the Deno tests)', () => {
    for (const r of VECTORS.requests) {
      expect(platformLib.platformRequestSignature(VECTORS.secret, VECTORS.t, r.method, r.path, r.body)).toBe(r.v1);
    }
    const h = platformLib.platformPingHeaders({ installationId: 'inst_1', secret: VECTORS.secret, now: VECTORS.t * 1000 });
    const ping = VECTORS.requests.find((r) => r.path === '/v1/ping')!;
    expect(h['X-Platform-Signature']).toBe(`t=${VECTORS.t},v1=${ping.v1}`);
    expect(h['X-Platform-Installation']).toBe('inst_1');
  });

  it('interpretPing: ok, denied, wrong webhook address', () => {
    const projectUrl = 'https://abcdefghijklmnopqrst.supabase.co';
    expect(platformLib.interpretPing({ status: 200, body: { platform_name: 'P' }, projectUrl })).toEqual({ ok: true, detail: 'P answers' });
    expect(platformLib.interpretPing({ status: 401, body: {}, projectUrl }).ok).toBe(false);
    expect(platformLib.interpretPing({ status: 200, body: { webhook_url: 'https://fel.example' }, projectUrl }).detail).toMatch(/stripe-connect-webhook/);
    expect(platformLib.interpretPing({ status: 502, body: null, projectUrl }).ok).toBe(false);
  });

  it('the plan shows platform mode instead of the Stripe webhook', () => {
    const { config } = platformLib.validateConfig({ ...baseCfg, integrations: { stripeWebhook: true }, payments: { mode: 'platform', platform: { url: 'https://p.example', installationId: 'i1' } } });
    const step = platformLib.buildPlan(config).find((s: { id: string }) => s.id === 'stripe')!;
    expect(step.title).toMatch(/via platform/);
    expect(step.details.join(' ')).toMatch(/no Stripe webhook/);
  });
});

describe('system pages for the install script', () => {
  const file = { v: 1, ownerPlaceholder: '__OWNER_NAME__', pages: [
    { system_key: 'om', lang: 'en', slug: 'system-om', title: 'About', blocks: { v: 1, blocks: [
      { id: 'a', type: 'hero', props: { title: 'About __OWNER_NAME__' } },
      { id: 'b', type: 'text', props: { html: '<p>By __OWNER_NAME__</p>' } },
    ] } },
  ] };

  it('fills in the owner, HTML-escaped only inside html', () => {
    const [p] = fillSystemPages(file, 'Anna <b>&</b> O\'Hara');
    expect(p.blocks.blocks[0].props.title).toBe("About Anna <b>&</b> O'Hara");
    expect(p.blocks.blocks[1].props.html).toBe('<p>By Anna &lt;b&gt;&amp;&lt;/b&gt; O\'Hara</p>');
  });

  it('refuses an unknown file format', () => {
    expect(() => fillSystemPages({ v: 2, pages: [] }, 'x')).toThrow(/system-pages\.json/);
    expect(() => fillSystemPages(null, 'x')).toThrow();
  });

  it('builds one INSERT that never overwrites and keeps quotes inside the literal', () => {
    const sql = systemPagesSql(fillSystemPages(file, "O'Hara'); DROP TABLE pages; --"));
    expect(sql).toMatch(/^INSERT INTO public\.pages/);
    expect(sql).toContain('WHERE NOT EXISTS (SELECT 1 FROM public.pages x WHERE x.system_key = p.system_key AND x.lang = p.lang)');
    // The only unescaped quotes are the ones that open and close the literal and 'published'
    const literal = /jsonb_to_recordset\('([\s\S]*)'::jsonb\)/.exec(sql)![1];
    expect(literal.replace(/''/g, '')).not.toContain("'");
    expect(JSON.parse(literal.replace(/''/g, "'"))[0].blocks.blocks[0].props.title).toBe("About O'Hara'); DROP TABLE pages; --");
  });

  it('refuses NUL characters', () => {
    expect(() => systemPagesSql([{ slug: 's', lang: 'en', title: 'a\u0000b', system_key: 'om', blocks: { v: 1, blocks: [] } }])).toThrow(/NUL/);
  });

  it('the generated file fills in without leftovers', () => {
    const real = JSON.parse(readFileSync(join(__dirname, '../../scripts/setup/system-pages.json'), 'utf8'));
    const pages = fillSystemPages(real, 'Anna');
    expect(JSON.stringify(pages)).not.toContain('__OWNER_NAME__');
    expect(pages.length).toBe(22);
  });
});

describe('a site in one language', () => {
  const PACKS_ = [{ code: 'de', name: 'Deutsch' }, { code: 'sv', name: 'Svenska' }];
  const withLang = (over: Record<string, unknown>) => validateConfig({ ...good(), ...over });

  it('--lang takes a value', () => {
    expect(parseInstallArgs(['--lang', 'sv', '--dry-run'])).toMatchObject({ lang: 'sv', dryRun: true, unknown: [] });
    expect(parseInstallArgs(['--lang']).unknown).toHaveLength(1);
  });

  it('installs only that pack, and English needs none', () => {
    expect(withLang({ onlyLanguage: 'sv', languages: undefined }).config).toMatchObject({ onlyLanguage: 'sv', languages: ['sv'] });
    expect(withLang({ onlyLanguage: 'en', languages: undefined }).config).toMatchObject({ onlyLanguage: 'en', languages: [] });
    expect(withLang({ onlyLanguage: '' }).config.onlyLanguage).toBeNull();
    expect(withLang({ onlyLanguage: 'sv', languages: ['sv', 'de'] }).errors.join()).toContain('onlyLanguage');
    for (const bad of ['svenska', "s'", 5, ['sv']]) expect(withLang({ onlyLanguage: bad, languages: undefined }).errors.join()).toContain('onlyLanguage');
  });

  it('an unknown language lists the ones that exist', () => {
    expect(unknownLanguage('xx', PACKS_)).toContain('en, de, sv');
    expect([unknownLanguage('sv', PACKS_), unknownLanguage('en', PACKS_)]).toEqual([null, null]);
  });

  it('the question takes a code or a name, asks again for an unknown one, and Enter means no', async () => {
    const answers = ['xx', 'Deutsch'];
    expect(await askOnlyLanguage(async () => answers.shift()!, PACKS_)).toBe('de');
    expect(await askOnlyLanguage(async () => '', PACKS_)).toBeNull();
  });

  it('says what is still in English', () => {
    const lists = { pageLanguages: ['en', 'sv'], legalLanguages: ['en', 'sv'] };
    const notes = (code: string, seed = false) => onlyLanguageNotes(withLang({ onlyLanguage: code, languages: undefined, supabase: { ...good().supabase, seed } }).config, lists);
    expect(notes('sv')).toEqual([]);
    expect(notes('sv', true)).toHaveLength(1);
    expect(notes('de')).toHaveLength(3);
    expect(notes('en', true)).toEqual([]);
  });

  it('the settings query refuses anything but a language code', () => {
    expect(() => onlyLanguageSql("sv'; --")).toThrow();
  });
});

describe('the questions about Discord', () => {
  it('asks only for what is missing, hides the secrets and asks again for a wrong value', async () => {
    const token = `${'a'.repeat(24)}.abcdef.${'b'.repeat(30)}`;
    const answers = ['12', '1'.repeat(18), 'c'.repeat(32), token];
    const asked: boolean[] = [];
    const said: string[] = [];
    const ask = async (_q: string, o: { secret?: boolean }) => { asked.push(Boolean(o.secret)); return answers.shift()!; };
    const got = await askDiscordKeys({ DISCORD_GUILD_ID: '2'.repeat(18) }, ask, (m: string) => said.push(m));
    expect(got).toEqual({ DISCORD_CLIENT_ID: '1'.repeat(18), DISCORD_CLIENT_SECRET: 'c'.repeat(32), DISCORD_BOT_TOKEN: token });
    expect(asked).toEqual([false, false, true, true]);
    expect(said).toEqual(['DISCORD_CLIENT_ID has the wrong format (17-20 digits). Try again.']);
  });
});
