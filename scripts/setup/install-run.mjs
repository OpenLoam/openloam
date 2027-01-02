// The steps of the installation. Everything that touches the outside world comes in as
// dependencies (`deps`): fetch, exec (runs a command without a shell), fsx (file API), log, sleep.
// The CLI in install.mjs wires in the real ones; the tests (src/test/installRun.test.ts) wire in mocks.
//
// Each step checks whether it is already done and returns { status: 'done' | 'skipped' | 'warn',
// detail }, so an interrupted run can be repeated. Secrets are kept in `ctx` (memory), registered
// with the redactor and only written to a temporary file (600) that is deleted.

import { join } from 'node:path';
import { createSupabaseApi, createProjectApi, createVercelApi, createStripeApi } from './install-api.mjs';
import {
  CRON_JOBS_SQL, MIN_NODE_MAJOR, SCHEMA_EXISTS_SQL, SCHEMA_VERSION_SQL, STRIPE_WEBHOOK_EVENTS, VAULT_SQL,
  buildAccountSecurity, buildAuthConfig, buildCaptchaConfig, buildEdgeSecrets, buildSettingsRows, buildVercelEnv, checkProjectLimit, freeLimitMessage,
  createProjectBody, createRedactor, diffSecrets, envFileContent, findProject, fingerprint, generateCronSecret,
  isValidDbPassword, isValidRef, makeAdminSql, nodeMajor, normalizeCronRows, normalizeVaultRows, parseDeployUrl,
  pickKeys, projectRefOf, classifyStripeKey, STRIPE_SECRET_KEY_WARNING, projectUrlFor, stripeWebhookUrl, vaultSecretsSql, vercelProjectBody, writeSecretFile,
  mailKeyWarning, mailProviderProblem, mailProviderRow,
  interpretPing, platformPingHeaders, requirePlatformSecret, turnstileProblem, fillSystemPages, buildDiscordVercelEnv, discordInviteUrl, discordProblem, discordRedirectUrl, missingDiscordOptions, onlyLanguageSql, stepDescription, systemPagesSql,
  CRON_SECRET_RE, VERCEL_CLI_SPEC, MIN_VERCEL_CLI, cliVersionAtLeast, baseCliEnv, isSecretEdgeVar, pickProductionUrl, supabaseCliMajor, supabaseTargetArgs,
} from './install-lib.mjs';
import { classifyCronJobs, classifyVault, parseCronJobs } from './verify-lib.mjs';
import { migrationVersions } from '../health/lib.mjs';

export class StepError extends Error {}

const POLL_MS = 5000;
const POLL_MAX = 120; // 10 min

export async function runInstall({ config, env, deps, ctxOverride = {} }) {
  const { log, exec, fsx } = deps;
  const redact = createRedactor();
  const say = (m) => log(redact(m));
  const ctx = { workdir: deps.cwd, ...ctxOverride };
  const results = [];

  // exec that never lets secrets through in error messages
  const run = async (cmd, args, opts = {}) => {
    const r = await exec(cmd, args, opts);
    if (r.code !== 0 && !opts.allowFail) {
      const tail = redact(`${r.stderr || r.stdout || ''}`.trim().split(/\r?\n/).slice(-40).join('\n'));
      throw new StepError(`${cmd} ${args[0] ?? ''} failed (code ${r.code})${tail ? `:\n${tail}` : ''}`);
    }
    return r;
  };

  const sbToken = env.SUPABASE_ACCESS_TOKEN;
  const vercelToken = env.VERCEL_TOKEN;
  const dbPassword = env.SUPABASE_DB_PASSWORD;
  redact.add(sbToken, vercelToken, dbPassword, env.RESEND_API_KEY, env.BREVO_API_KEY, env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.TURNSTILE_SECRET_KEY, env.DISCORD_BOT_TOKEN, env.DISCORD_CLIENT_SECRET, env.CAL_WEBHOOK_SECRET, env.STRIPE_PLATFORM_SECRET, env.STRIPE_PLATFORM_SECRET_NEXT);
  const platformMode = config.payments?.mode === 'platform';

  const sb = () => createSupabaseApi({ token: sbToken, fetch: deps.fetch });
  const projectApi = () => createProjectApi({ url: ctx.projectUrl, serviceKey: ctx.serviceKey, anonKey: ctx.anonKey, fetch: deps.fetch });
  // The tools only get what they need, not for example STRIPE_SECRET_KEY
  const toolEnv = (extra = {}) => baseCliEnv(env, extra);
  const supabaseEnv = () => toolEnv({ SUPABASE_ACCESS_TOKEN: sbToken, SUPABASE_DB_PASSWORD: dbPassword });
  const needDbPassword = () => {
    if (!isValidDbPassword(dbPassword)) throw new StepError('SUPABASE_DB_PASSWORD is missing or too simple: at least 16 characters, letters and digits only. Save it in your password manager; it is needed for future upgrades (supabase db push).');
  };
  const cliSupabase = deps.supabaseCommand ?? ['supabase'];

  const steps = {
    // ── 1 ──
    async preflight() {
      if (nodeMajor(deps.nodeVersion) < MIN_NODE_MAJOR) throw new StepError(`Node ${MIN_NODE_MAJOR} or later is required (you have ${deps.nodeVersion}).`);
      if (!sbToken) throw new StepError('SUPABASE_ACCESS_TOKEN is missing (create a personal access token under Supabase -> Account -> Access Tokens).');
      if (config.vercel.deploy && !vercelToken) throw new StepError('VERCEL_TOKEN is missing (Vercel -> Account Settings -> Tokens), or set vercel.deploy to false.');
      // Platform mode: without the secret no payment call can be signed. Stop before anything else.
      if (platformMode) {
        const problem = requirePlatformSecret(env);
        if (problem) throw new StepError(problem);
      }
      const captchaProblem = turnstileProblem(env);
      if (captchaProblem) throw new StepError(captchaProblem);
      const discordMissing = config.integrations.discord ? discordProblem(env) : null;
      if (discordMissing) throw new StepError(discordMissing);
      const mailProblem = mailProviderProblem(env);
      if (mailProblem) throw new StepError(mailProblem);
      const mailWarning = mailKeyWarning(env);
      if (mailWarning) say(`WARNING: ${mailWarning}`);
      const need = [['supabase', cliSupabase]];
      if (config.ref) need.push(['git', ['git']]);
      for (const [name, [cmd, ...pre]] of need) {
        const r = await exec(cmd, [...pre, '--version'], { env: toolEnv() });
        if (r.code !== 0) throw new StepError(`${name} was not found. Install it and try again.`);
        if (name === 'supabase') ctx.supabaseMajor = supabaseCliMajor(r.stdout);
      }
      if (config.vercel.deploy) {
        const r = await exec('vercel', ['--version'], { env: toolEnv() });
        const usable = r.code === 0 && cliVersionAtLeast(`${r.stdout}\n${r.stderr}`, MIN_VERCEL_CLI);
        if (r.code === 0 && !usable) say(`The installed Vercel CLI is older than ${MIN_VERCEL_CLI}; using ${VERCEL_CLI_SPEC} through npx instead.`);
        ctx.vercelCmd = usable ? ['vercel'] : ['npx', '--yes', VERCEL_CLI_SPEC];
      }
      return { status: 'done', detail: `Node ${deps.nodeVersion}` };
    },

    // ── 2 ──
    async source() {
      if (!config.ref) {
        say('WARNING: no release chosen (--ref). The current checkout is installed as it is.');
        return { status: 'warn', detail: 'current checkout' };
      }
      if (!isValidRef(config.ref)) throw new StepError('Invalid release (ref).');
      let repo = config.repo;
      if (!repo) {
        const r = await run('git', ['remote', 'get-url', 'origin'], { cwd: deps.cwd, env: toolEnv() });
        repo = r.stdout.trim();
      }
      if (!repo) throw new StepError('No git address to fetch the release from. Set "repo" in the configuration.');
      const dir = fsx.mkdtempSync(join(deps.tmpdir, 'l4e-source-'));
      ctx.sourceTmp = dir;
      const target = join(dir, 'src');
      await run('git', ['clone', '--depth', '1', '--branch', config.ref, '--', repo, target], { env: toolEnv() });
      ctx.workdir = target;
      return { status: 'done', detail: `${config.ref} in ${target}` };
    },

    // ── 2b ── language packs, before the functions and the site are built from the code
    async languages() {
      const file = join(ctx.workdir, 'languages.json');
      const script = join(ctx.workdir, 'scripts/lang/lang.mjs');
      const noPacks = !fsx.existsSync(file) || !fsx.existsSync(script);
      if (noPacks && config.onlyLanguage) throw new StepError('This release has no language packs, so it cannot be installed in one language.');
      if (noPacks) return { status: 'skipped', detail: 'this release has no language packs; it contains English and Swedish' };
      const read = () => JSON.parse(fsx.readFileSync(file, 'utf8')).installed ?? [];
      const wanted = config.languages;
      if (!wanted || (wanted.length === read().length && wanted.every((l) => read().includes(l)))) {
        ctx.languages = read();
        return { status: 'skipped', detail: `already set: ${['en', ...ctx.languages].join(', ')}` };
      }
      await run('node', [script, 'set', ...(wanted.length ? wanted : ['none'])], { cwd: ctx.workdir, env: toolEnv() });
      ctx.languages = wanted;
      return { status: 'done', detail: ['en', ...wanted].join(', ') };
    },

    // ── 3 ──
    async project() {
      const api = sb();
      const projects = await api.listProjects();
      let p = findProject(projects, { ref: config.supabase.projectRef, name: config.supabase.projectName, organization: config.supabase.organization });
      let created = false;
      if (!p) {
        if (config.supabase.projectRef) throw new StepError(`The project ${config.supabase.projectRef} does not exist in your Supabase account.`);
        needDbPassword();
        const limit = checkProjectLimit(projects, { assumePaidPlan: config.supabase.assumePaidPlan });
        if (!limit.ok) throw new StepError(limit.message);
        try {
          p = await api.createProject(createProjectBody({ name: config.supabase.projectName, organization: config.supabase.organization, region: config.supabase.region, dbPass: dbPassword }));
        } catch (e) {
          const message = freeLimitMessage(e);
          if (message) throw new StepError(message);
          throw e;
        }
        created = true;
      }
      ctx.ref = projectRefOf(p);
      if (!/^[a-z0-9]{20}$/.test(ctx.ref ?? '')) throw new StepError('Supabase returned no valid project reference.');
      ctx.projectUrl = projectUrlFor(ctx.ref);
      // Wait until the project is up
      let status = p.status;
      for (let i = 0; status !== 'ACTIVE_HEALTHY' && i < POLL_MAX; i++) {
        if (status === 'INACTIVE' || status === 'PAUSED') throw new StepError('The project is paused. Resume it in the Supabase dashboard and run again.');
        await deps.sleep(POLL_MS);
        status = (await api.getProject(ctx.ref)).status;
      }
      if (status !== 'ACTIVE_HEALTHY') throw new StepError(`The project was not ready in time (status ${status}). Run the command again in a while.`);
      const keys = pickKeys(await api.getApiKeys(ctx.ref));
      ctx.anonKey = keys.anon;
      ctx.serviceKey = keys.service;
      redact.add(keys.service);
      return { status: created ? 'done' : 'skipped', detail: `${created ? 'created' : 'already existed'}: ${ctx.ref}` };
    },

    // ── 4 ──
    async schema() {
      const api = sb();
      const files = fsx.readdirSync(join(ctx.workdir, 'supabase/migrations'));
      const latest = migrationVersions(files).at(-1);
      if (!latest) throw new StepError('No migrations were found in the release.');
      let present = false;
      let current = null;
      const exists = await api.query(ctx.ref, SCHEMA_EXISTS_SQL);
      present = exists?.[0]?.present === true || exists?.[0]?.present === 't';
      if (present) current = (await api.query(ctx.ref, SCHEMA_VERSION_SQL))?.[0]?.value ?? null;
      if (current === latest) return { status: 'skipped', detail: `schema_version ${latest}` };
      needDbPassword();
      const cwd = ctx.workdir;
      await run(cliSupabase[0], [...cliSupabase.slice(1), 'link', '--project-ref', ctx.ref, '--yes'], { cwd, env: supabaseEnv() });
      // Seed only on an empty database and only when asked for
      const seed = config.supabase.seed && !present;
      await run(cliSupabase[0], [...cliSupabase.slice(1), 'db', 'push', ...supabaseTargetArgs(ctx.supabaseMajor, 'dbPush', ctx.ref), ...(seed ? ['--include-seed'] : []), '--yes'], { cwd, env: supabaseEnv() });
      const after = (await api.query(ctx.ref, SCHEMA_VERSION_SQL))?.[0]?.value ?? null;
      if (after !== latest) throw new StepError(`After db push, schema_version is ${after ?? 'missing'}, expected ${latest}.`);
      return { status: 'done', detail: `schema_version ${latest}${seed ? ' (with seed)' : ''}` };
    },

    // ── 5 ──
    async auth() {
      const api = sb();
      const current = await api.getAuthConfig(ctx.ref).catch(() => null);
      const allow = [`${config.site.url}/**`];
      await api.patchAuthConfig(ctx.ref, buildAuthConfig({ siteUrl: config.site.url, allowList: allow, existingAllowList: current?.uri_allow_list }));
      const done = ['site_url', 'redirect URLs', 'email confirmation on'];
      // Never worth stopping an install for: the site works without them, and they can be set by hand
      const byHand = 'Set it in the Supabase dashboard (docs/self-hosting.md, "Auth settings").';
      if (!current) {
        say(`WARNING: the current Auth settings could not be read, so password rules and security emails were not changed. ${byHand}`);
        return { status: 'done', detail: done.join(', ') };
      }
      for (const { name, body } of buildAccountSecurity(current)) {
        try {
          if (Object.keys(body).length) await api.patchAuthConfig(ctx.ref, body);
          done.push(name);
        } catch (e) {
          say(`WARNING: Supabase did not accept the ${name} (${e.message}). ${byHand}`);
        }
      }
      return { status: 'done', detail: done.join(', ') };
    },

    // ── 6 ──
    async secrets() {
      // The same secret as in Vault: from the environment if given, otherwise new (both places are rewritten)
      const given = env.CRON_SECRET;
      if (given && !CRON_SECRET_RE.test(given)) throw new StepError('CRON_SECRET has the wrong format (at least 16 characters of A-Z a-z 0-9 _ -, no line break).');
      ctx.cronSecret = given || generateCronSecret(deps.randomBytes);
      redact.add(ctx.cronSecret);
      const desired = buildEdgeSecrets({ cronSecret: ctx.cronSecret, siteUrl: config.site.url, env, payments: config.payments });
      for (const [n, v] of Object.entries(desired)) if (isSecretEdgeVar(n)) redact.add(v);
      const list = await run(cliSupabase[0], [...cliSupabase.slice(1), 'secrets', 'list', ...supabaseTargetArgs(ctx.supabaseMajor, 'project', ctx.ref), '--output', 'json'], { cwd: ctx.workdir, env: supabaseEnv() });
      let existing = [];
      try {
        existing = JSON.parse(list.stdout);
      } catch { /* read as none existing */ }
      const { toSet } = diffSecrets(desired, existing);
      if (!toSet.length) return { status: 'skipped', detail: 'all secrets already exist' };
      const subset = Object.fromEntries(toSet.map((n) => [n, desired[n]]));
      const file = writeSecretFile(fsx, deps.tmpdir, 'secrets.env', envFileContent(subset));
      try {
        await run(cliSupabase[0], [...cliSupabase.slice(1), 'secrets', 'set', '--env-file', file.path, ...supabaseTargetArgs(ctx.supabaseMajor, 'project', ctx.ref), '--yes'], { cwd: ctx.workdir, env: supabaseEnv() });
      } finally {
        file.cleanup();
      }
      return { status: 'done', detail: `set: ${toSet.join(', ')}; CRON_SECRET fingerprint ${fingerprint(ctx.cronSecret)}` };
    },

    // ── 7 ──
    async functions() {
      await run(cliSupabase[0], [...cliSupabase.slice(1), 'functions', 'deploy', ...supabaseTargetArgs(ctx.supabaseMajor, 'project', ctx.ref), '--yes'], { cwd: ctx.workdir, env: supabaseEnv() });
      return { status: 'done', detail: 'all functions (unchanged ones are skipped by the CLI)' };
    },

    // ── 8 ──
    async cron() {
      const api = sb();
      await api.query(ctx.ref, vaultSecretsSql({ cronSecret: ctx.cronSecret, projectUrl: ctx.projectUrl }));
      const cronSql = fsx.readFileSync(join(ctx.workdir, 'scripts/setup/cron.sql'), 'utf8');
      await api.query(ctx.ref, cronSql);
      const discord = Boolean(env.DISCORD_BOT_TOKEN || env.DISCORD_GUILD_ID);
      if (discord) await api.query(ctx.ref, fsx.readFileSync(join(ctx.workdir, 'scripts/setup/cron-discord.sql'), 'utf8'));
      ctx.discord = discord;
      return { status: 'done', detail: `Vault and cron jobs${discord ? ' (incl. Discord)' : ''}; fingerprint ${fingerprint(ctx.cronSecret)}` };
    },

    // ── 9 ──
    async admin() {
      const api = projectApi();
      const base = ctx.prodUrl ?? config.site.url;
      // The final redirect address (Vercel's real production alias) in Auth's allow list
      const existing = await sb().getAuthConfig(ctx.ref).catch(() => ({}));
      await sb().patchAuthConfig(ctx.ref, buildAuthConfig({ siteUrl: config.site.url, allowList: [`${config.site.url}/**`, `${base}/**`], existingAllowList: existing?.uri_allow_list }));
      const { created } = await api.createUser(config.admin.email);
      // The email is sent right after the account is created, before make_admin: if make_admin
      // fails, a rerun could otherwise never send it (the account already exists by then)
      if (created) {
        await api.sendRecovery(config.admin.email, `${base}/new-password`).catch((e) => {
          say(`WARNING: could not send the email (${e.message}). Use "Forgot password" on the site when it is up.`);
        });
      }
      await sb().query(ctx.ref, makeAdminSql(config.admin.email));
      if (!created) return { status: 'skipped', detail: 'the account already existed and is now admin; no new email is sent. If you have no password: use "Forgot password" on the site' };
      return { status: 'done', detail: `account created without a password; a link to choose a password was sent to ${config.admin.email}` };
    },

    // ── 10 ──
    async settings() {
      await projectApi().insertSettingsIfMissing(buildSettingsRows(config));
      let discordNote = '';
      if (config.integrations.discord) {
        await projectApi().insertSettingsIfMissing([{ key: 'discord_guild_id', value: env.DISCORD_GUILD_ID.trim() }]);
        const saved = await sb().query(ctx.ref, "SELECT value FROM public.admin_settings WHERE key = 'discord_guild_id'");
        if (saved?.[0]?.value && saved[0].value !== env.DISCORD_GUILD_ID.trim()) {
          discordNote = '; the site has another Discord server id than DISCORD_GUILD_ID and it was left as it is: check it in Admin → Connections';
        }
      }
      const mailRow = mailProviderRow(env);
      if (mailRow) await projectApi().setSetting(mailRow);
      let languageNote = '';
      if (config.onlyLanguage) {
        const changed = await sb().query(ctx.ref, onlyLanguageSql(config.onlyLanguage));
        ctx.languageSet = Array.isArray(changed) && changed.length > 0;
        languageNote = ctx.languageSet
          ? `; the only language is ${config.onlyLanguage}`
          : '; the site already has an admin, so its language settings were left as they are (Admin → Settings)';
      }
      return { status: 'done', detail: `only missing settings were added${languageNote}${discordNote}${mailRow ? `; mail_provider = ${mailRow.value}` : ''}` };
    },

    // ── 10b ── system pages in block form, after settings so the owner's name is known
    async pages() {
      const path = join(ctx.workdir, 'scripts/setup/system-pages.json');
      // An older release (--ref) has no file: nothing to do, the built-in pages are shown
      if (!fsx.existsSync(path)) return { status: 'skipped', detail: 'this release has no system pages in block form' };
      const file = JSON.parse(fsx.readFileSync(path, 'utf8'));
      const pages = fillSystemPages(file, config.site.ownerName || config.site.name)
        .filter((p) => (config.onlyLanguage ? p.lang === config.onlyLanguage : p.lang === 'en' || !ctx.languages || ctx.languages.includes(p.lang)));
      if (!pages.length) return { status: 'skipped', detail: `there are no ready-made pages in ${config.onlyLanguage}; the built-in pages are shown` };
      const inserted = await sb().query(ctx.ref, systemPagesSql(pages));
      const n = Array.isArray(inserted) ? inserted.length : 0;
      if (n === 0) return { status: 'skipped', detail: 'the system pages already exist' };
      return { status: 'done', detail: `${n} of ${pages.length} system pages published in block form (edit them in Admin → Pages)` };
    },

    // ── 11 ──
    async vercel() {
      const api = createVercelApi({ token: vercelToken, team: config.vercel.team, fetch: deps.fetch });
      let project = await api.getProject(config.vercel.projectName);
      const created = !project;
      if (project) {
        // An existing project with the same name must not get its Supabase variables overwritten
        // by another installation: stop if it points at another Supabase project
        const envs = await api.listEnv(project.id);
        const entry = envs.find((e) => e.key === 'VITE_SUPABASE_URL');
        if (entry) {
          const readable = (v) => typeof v === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(v);
          let value = entry.value;
          if (!readable(value) && entry.id) value = await api.getEnvValue(project.id, entry.id).catch(() => null);
          if (!readable(value)) {
            throw new StepError(`The Vercel project "${config.vercel.projectName}" already exists, and its VITE_SUPABASE_URL could not be read, so the script cannot tell which Supabase project it belongs to. Choose another vercel.projectName, or delete that project in Vercel first.`);
          }
          if (value !== ctx.projectUrl) {
            throw new StepError(`The Vercel project "${config.vercel.projectName}" already exists and is connected to another Supabase project (${value}). Choose another vercel.projectName, or delete/change that project first.`);
          }
        }
      } else {
        project = await api.createProject(vercelProjectBody(config));
      }
      const vars = buildVercelEnv({ supabaseUrl: ctx.projectUrl, anonKey: ctx.anonKey, config, turnstileSiteKey: env.VITE_TURNSTILE_SITE_KEY });
      // Goes with the setting above: not when that was left as the admin has it, nor over a value that is already there
      if (ctx.languageSet && (created || !(await api.listEnv(project.id)).some((e) => e.key === 'VITE_DEFAULT_LANGUAGE'))) {
        vars.push({ ...vars[0], key: 'VITE_DEFAULT_LANGUAGE', value: config.onlyLanguage });
      }
      if (config.integrations.discord) vars.push(...buildDiscordVercelEnv(env));
      await api.upsertEnv(project.id, vars);
      let domainNote = '';
      if (config.vercel.domain) {
        const d = await api.addDomain(project.id, config.vercel.domain);
        domainNote = d.existed ? `; the domain already existed` : `; domain added`;
        ctx.domainVerification = d.verification;
      }
      const [vcmd, ...vpre] = ctx.vercelCmd;
      // VERCEL_ORG_ID/VERCEL_PROJECT_ID mean the CLI needs no .vercel directory
      const dep = await run(vcmd, [...vpre, 'deploy', '--prod', '--yes'], {
        cwd: ctx.workdir,
        env: toolEnv({ VERCEL_TOKEN: vercelToken, VERCEL_ORG_ID: project.accountId ?? '', VERCEL_PROJECT_ID: project.id }),
      });
      ctx.deploymentUrl = parseDeployUrl(dep.stdout);
      // The production alias from Vercel (not the unique deploy URL, which Deployment Protection answers with 401)
      ctx.prodUrl = pickProductionUrl(await api.getProject(config.vercel.projectName));
      return { status: 'done', detail: `${created ? 'project created' : 'project existed'}${domainNote}; ${ctx.prodUrl ?? ctx.deploymentUrl ?? 'deployed'}` };
    },

    // ── 12 ──
    async captcha() {
      await sb().patchAuthConfig(ctx.ref, buildCaptchaConfig(env.TURNSTILE_SECRET_KEY));
      return { status: 'done', detail: 'Turnstile on in Auth (the site key must be VITE_TURNSTILE_SITE_KEY in Vercel)' };
    },

    // ── 12b ── the keys were saved in the steps above
    async discord() {
      return { status: 'done', detail: 'keys saved; add the redirect address and invite the bot (links at the end)' };
    },

    // ── 13 ──
    async stripe() {
      // Platform mode: no webhook of its own, only a signed check against the platform.
      if (platformMode) {
        const { url, installationId } = config.payments.platform;
        let res;
        try {
          res = await deps.fetch(`${url}/v1/ping`, {
            method: 'GET',
            headers: platformPingHeaders({ installationId, secret: env.STRIPE_PLATFORM_SECRET.trim(), now: deps.now?.() ?? Date.now() }),
            redirect: 'error',
          });
        } catch {
          return { status: 'warn', detail: `the platform ${url} does not answer; check the address and try again. Then connect Stripe in Admin → Payments.` };
        }
        let body = null;
        try {
          body = JSON.parse(await res.text());
        } catch { /* treated as an error below */ }
        const ping = interpretPing({ status: res.status, body, projectUrl: ctx.projectUrl });
        return ping.ok
          ? { status: 'done', detail: `${ping.detail}. Connect Stripe in Admin → Payments.` }
          : { status: 'warn', detail: `${ping.detail}. Connect Stripe in Admin → Payments once that is fixed.` };
      }
      if (!env.STRIPE_SECRET_KEY) return { status: 'warn', detail: 'STRIPE_SECRET_KEY is missing; create the webhook by hand (docs/self-hosting.md section 10)' };
      const keyInfo = classifyStripeKey(env.STRIPE_SECRET_KEY);
      if (!keyInfo.valid) return { status: 'warn', detail: 'STRIPE_SECRET_KEY has the wrong format (expected rk_test_/rk_live_ or sk_test_/sk_live_); skipping the Stripe step' };
      const keyNote = keyInfo.kind === 'secret' ? ` NOTE: ${STRIPE_SECRET_KEY_WARNING}` : '';
      const api = createStripeApi({ key: env.STRIPE_SECRET_KEY, fetch: deps.fetch });
      const url = stripeWebhookUrl(ctx.projectUrl);
      const found = await api.findWebhook(url);
      if (found) {
        return env.STRIPE_WEBHOOK_SECRET
          ? { status: keyNote ? 'warn' : 'skipped', detail: `the webhook exists and STRIPE_WEBHOOK_SECRET is set.${keyNote}` }
          : { status: 'warn', detail: `the webhook exists but its signing secret cannot be read again. Get it in the Stripe dashboard, set STRIPE_WEBHOOK_SECRET and run again.${keyNote}` };
      }
      const created = await api.createWebhook(url, STRIPE_WEBHOOK_EVENTS);
      if (!created?.secret) throw new StepError('Stripe returned no signing secret.');
      redact.add(created.secret);
      // Set directly as an edge function secret; never shown
      const file = writeSecretFile(fsx, deps.tmpdir, 'stripe.env', envFileContent({ STRIPE_WEBHOOK_SECRET: created.secret }));
      try {
        await run(cliSupabase[0], [...cliSupabase.slice(1), 'secrets', 'set', '--env-file', file.path, ...supabaseTargetArgs(ctx.supabaseMajor, 'project', ctx.ref), '--yes'], { cwd: ctx.workdir, env: supabaseEnv() });
      } finally {
        file.cleanup();
      }
      return { status: keyNote ? 'warn' : 'done', detail: `webhook created and STRIPE_WEBHOOK_SECRET set.${keyNote}` };
    },

    // ── 14 ──
    async verify() {
      const api = sb();
      const problems = [];
      const rows = normalizeCronRows(await api.query(ctx.ref, CRON_JOBS_SQL));
      const expected = parseCronJobs(fsx.readFileSync(join(ctx.workdir, 'scripts/setup/cron.sql'), 'utf8'));
      if (ctx.discord) expected.push(...parseCronJobs(fsx.readFileSync(join(ctx.workdir, 'scripts/setup/cron-discord.sql'), 'utf8')));
      for (const f of classifyCronJobs(expected, rows)) if (f.status === 'fail') problems.push(`cron ${f.name}: ${f.detail}`);
      const vault = normalizeVaultRows(await api.query(ctx.ref, VAULT_SQL));
      for (const f of classifyVault(vault)) if (f.status === 'fail') problems.push(`Vault ${f.name}: ${f.detail}`);
      if (vault.cron_secret && vault.cron_secret.fp !== fingerprint(ctx.cronSecret)) problems.push('the cron_secret in Vault does not have the same fingerprint as the edge function secret');
      // Leak test, edge functions and schema_version through the existing check script
      // The production alias (or the site address), never the unique deploy URL
      const target = ctx.prodUrl ?? config.site.url;
      const r = await exec(deps.nodeExecutable, [join(ctx.workdir, 'scripts/setup/verify-install.mjs'), '--no-db'], {
        cwd: ctx.workdir,
        env: toolEnv({ SITE_URL: target, SUPABASE_URL: ctx.projectUrl, SUPABASE_ANON_KEY: ctx.anonKey, CRON_SECRET: ctx.cronSecret }),
      });
      if (r.code !== 0) problems.push(`verify-install.mjs:\n${redact(r.stdout.split(/\r?\n/).filter((l) => /FAIL /.test(l)).join('\n') || r.stderr)}`);
      if (problems.length) throw new StepError(`The check found problems:\n- ${problems.join('\n- ')}`);
      return { status: 'done', detail: 'leak test, edge functions, schema_version, cron and Vault are green' };
    },
  };

  // admin after vercel: the password link then points at a site that is up. captcha last among
  // the Auth steps, since the password email cannot be sent once CAPTCHA requires a token.
  const order = ['preflight', 'source', 'languages', 'project', 'schema', 'auth', 'secrets', 'functions', 'cron', 'settings', 'pages'];
  if (config.vercel.deploy) order.push('vercel');
  order.push('admin');
  if (env.TURNSTILE_SECRET_KEY) order.push('captcha');
  if (platformMode || config.integrations.stripeWebhook) order.push('stripe');
  if (config.integrations.discord) order.push('discord');
  order.push('verify');

  try {
    for (const id of order) {
      say(`> ${id}`);
      const description = stepDescription(id);
      if (description) say(`  ${description}`);
      const r = await steps[id]();
      results.push({ id, ...r });
      say(`  ${r.status === 'skipped' ? 'skipped' : r.status === 'warn' ? 'warning' : 'done'}: ${r.detail}`);
    }
  } catch (e) {
    const failedAt = order[results.length];
    say(`  ERROR in step "${failedAt}": ${e.message}`);
    say('  Fix it and run the same command again: steps already done are skipped.');
    return { ok: false, results, failedAt, error: redact(e.message), ctx: { ref: ctx.ref } };
  } finally {
    if (ctx.sourceTmp && !deps.keepSource) {
      try {
        fsx.rmSync(ctx.sourceTmp, { recursive: true, force: true });
      } catch { /* best-effort cleanup */ }
    }
  }
  return { ok: true, results, ctx: { ref: ctx.ref, projectUrl: ctx.projectUrl, deploymentUrl: ctx.prodUrl ?? ctx.deploymentUrl, domainVerification: ctx.domainVerification, discordClientId: config.integrations.discord ? env.DISCORD_CLIENT_ID.trim() : null, discordOptions: config.integrations.discord ? missingDiscordOptions(env) : [] } };
}

// What the script cannot do for you (printed after a successful run)
export function manualSteps(config, result) {
  const lines = ['Left to do by hand:'];
  if (config.vercel.domain) {
    lines.push(`- DNS: point ${config.vercel.domain} at Vercel (see Vercel -> the project -> Domains for the exact record).`);
    for (const v of result.ctx.domainVerification ?? []) lines.push(`  Verification: ${v.type} ${v.domain} -> ${v.value}`);
  }
  lines.push('- Email: create an account with Resend or Brevo, verify your sending domain (docs/self-hosting.md section 7) and set the secrets (supabase secrets set): RESEND_API_KEY, or BREVO_API_KEY together with MAIL_PROVIDER=brevo. Without a key no email is sent.');
  lines.push('- Login emails: Supabase sends these itself (confirm your address, new password, security emails), and its built-in service only reaches members of your Supabase organization. Set up custom SMTP in Supabase before participants sign up (docs/self-hosting.md section 7).');
  lines.push('  If you set the Brevo secrets by hand, also choose Brevo in Admin → Connections → Integrations, so the admin names the right service.');
  if (result.ctx.discordClientId) {
    lines.push(`- Discord, 1: in the Developer Portal -> the app -> OAuth2 -> Redirects, add ${discordRedirectUrl(result.ctx.projectUrl)}`);
    lines.push(`- Discord, 2: invite the bot to your server: ${discordInviteUrl(result.ctx.discordClientId)}`);
    if (result.ctx.discordOptions?.length) lines.push(`- Discord, optional: without these, that part stays off: ${result.ctx.discordOptions.join(', ')}. Set them in the environment and run the script again.`);
  } else {
    lines.push('- Discord (optional): create an app and a bot, and run the script again with "integrations": { "discord": true } (docs/self-hosting.md).');
  }
  if (config.payments?.mode === 'platform') {
    lines.push('- Stripe: open Admin → Payments → Payment settings, choose "Connect Stripe" and then "Use for new purchases". The platform receives Stripe\'s events, so no webhook of your own is needed.');
  } else {
    lines.push('- Stripe (optional): account and keys; run the script again with STRIPE_SECRET_KEY (preferably a restricted rk_… key, see docs/self-hosting.md section 10) and integrations.stripeWebhook.');
  }
  lines.push('- Backup: Supabase Free has no daily backups, so set up your own (docs/self-hosting.md section 9).');
  lines.push(`- Open ${config.site.url}/admin. New account: log in through the link emailed to ${config.admin.email}. If the account already existed, or no email arrived: use "Forgot password".`);
  return lines;
}

// ── Tearing down a test installation─────────────────────────────────────────

// Deletes the Supabase project and the Vercel project the configuration names. IRREVERSIBLE: the
// database, the users and the files are gone. Requires the Supabase project name typed exactly
// (prompt or --confirm <name>); `dryRun` only lists what would be deleted. Never deletes anything
// that is not found under the name/reference in the configuration.
export async function runTeardown({ config, env, deps, confirm, dryRun = false }) {
  const redact = createRedactor();
  redact.add(env.SUPABASE_ACCESS_TOKEN, env.VERCEL_TOKEN);
  const say = (m) => deps.log(redact(m));
  if (!env.SUPABASE_ACCESS_TOKEN) throw new StepError('SUPABASE_ACCESS_TOKEN is missing.');
  const sb = createSupabaseApi({ token: env.SUPABASE_ACCESS_TOKEN, fetch: deps.fetch });
  const project = findProject(await sb.listProjects(), { ref: config.supabase.projectRef, name: config.supabase.projectName, organization: config.supabase.organization });
  let vercelProject = null;
  const vc = config.vercel.deploy && env.VERCEL_TOKEN ? createVercelApi({ token: env.VERCEL_TOKEN, team: config.vercel.team, fetch: deps.fetch }) : null;
  if (vc) vercelProject = await vc.getProject(config.vercel.projectName);

  const targets = [];
  if (project) targets.push(`The Supabase project "${project.name}" (${projectRefOf(project)}): database, users and files`);
  if (vercelProject) targets.push(`The Vercel project "${vercelProject.name}": all deployments and environment variables`);
  if (!targets.length) {
    say('Nothing to delete: neither the Supabase nor the Vercel project was found under the names in the configuration.');
    return { ok: true, removed: [] };
  }
  say('This is deleted and can NOT be restored:');
  for (const t of targets) say(`  - ${t}`);
  if (!vc && config.vercel.deploy) say('  (VERCEL_TOKEN is missing: the Vercel project is left alone)');
  if (dryRun) return { ok: true, removed: [], dryRun: true };

  const expected = project?.name ?? vercelProject.name;
  const typed = confirm ?? (deps.ask ? await deps.ask(`Type "${expected}" to confirm`, {}) : '');
  if (typed.trim() !== expected) throw new StepError('The confirmation did not match the project name. Nothing was deleted.');

  const removed = [];
  if (project) {
    await sb.deleteProject(projectRefOf(project));
    removed.push('supabase');
    say('  The Supabase project was deleted.');
  }
  if (vercelProject) {
    await vc.deleteProject(vercelProject.id);
    removed.push('vercel');
    say('  The Vercel project was deleted.');
  }
  return { ok: true, removed };
}
