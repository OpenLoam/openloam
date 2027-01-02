// Pure helpers for the setup script (scripts/setup/install.mjs). Nothing here touches the
// network, the disk or processes: anything that needs them is passed in as a parameter, so it can
// be tested (src/test/installLib.test.ts). Secrets are only handled as values in memory.

import { createHash, createHmac, randomBytes } from 'node:crypto';

export const MIN_NODE_MAJOR = 22;

// Shown in --help for install and teardown (tested in installLib.test.ts).
export const EXPERIMENTAL_WARNING = `WARNING, EXPERIMENTAL: this script has completed one real installation (Supabase Free,
Vercel Hobby), but is otherwise only tested against mocks. If something goes wrong, use the
manual steps in docs/self-hosting.md. Known untested parts: see "Known gaps" there.`;

// Modules that admin_settings.modules knows. Kept in sync with MODULE_IDS in
// src/modules/settings.ts (installLib.test.ts compares the two).
export const MODULE_IDS = ['courses', 'services', 'events', 'blog', 'campaigns', 'newsletter', 'automations', 'reviews', 'community', 'payments'];

// Edge function secrets the script passes on when they are in the environment (same names). No
// SUPABASE_*: Supabase sets those. The script always sets CRON_SECRET and SITE_URL.
// Optional variables that are not secrets (not masked in the log)
export const NON_SECRET_EDGE_VARS = [
  'MAIL_PROVIDER', 'FROM_EMAIL', 'SENDER_NAME', 'DISCORD_GUILD_ID', 'DISCORD_INVITE_URL', 'DISCORD_VOICE_URL', 'DISCORD_MEMBER_ROLE_ID', 'SITE_URL',
  // Stripe Connect via a platform: the address and installation id are not secrets
  'STRIPE_PLATFORM_URL', 'STRIPE_PLATFORM_INSTALLATION_ID',
];
export const isSecretEdgeVar = (name) => !NON_SECRET_EDGE_VARS.includes(name);

// The Vercel CLI that npx fetches when it is missing or too old (major version pinned)
export const VERCEL_CLI_SPEC = 'vercel@69';
// Oldest Vercel CLI that Vercel still accepts deployments from (error from the deploy endpoint, Dec 2026)
export const MIN_VERCEL_CLI = '47.2.2';

// True when `vercel --version` output (e.g. "Vercel CLI 44.6.3" or "44.6.3") is at least `min`.
// Unreadable output counts as too old, so npx fetches a known version.
export function cliVersionAtLeast(output, min) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(output ?? ''));
  if (!m) return false;
  const have = m.slice(1).map(Number);
  const want = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
}

// The environment the tools (supabase, vercel, git, node) get: only what they need to run, not
// the whole process.env (which may hold STRIPE_SECRET_KEY and more). Tokens are added per call.
const CLI_ENV_NAMES = [
  'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'SYSTEMROOT', 'SystemRoot', 'COMSPEC',
  'ComSpec', 'PATHEXT', 'LANG', 'LC_ALL', 'TERM', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'SSH_AUTH_SOCK',
];
export function baseCliEnv(env, extra = {}) {
  const out = {};
  for (const n of CLI_ENV_NAMES) if (env[n] !== undefined) out[n] = env[n];
  return { ...out, ...extra };
}

// The production address (alias) from Vercel's project response. Prefers .vercel.app (available at
// once and not behind Deployment Protection), otherwise a custom domain. null when there is no alias.
export function pickProductionUrl(project) {
  const hosts = new Set();
  for (const a of project?.targets?.production?.alias ?? []) if (typeof a === 'string') hosts.add(a);
  for (const a of project?.alias ?? []) {
    const d = typeof a === 'string' ? a : a?.domain;
    if (typeof d === 'string') hosts.add(d);
  }
  const ok = [...hosts].filter((h) => /^[a-z0-9.-]+$/i.test(h));
  const pick = ok.filter((h) => h.endsWith('.vercel.app')).sort((a, b) => a.length - b.length)[0] ?? ok[0];
  return pick ? `https://${pick}` : null;
}

// Mail services the edge functions support (_shared/mail.ts). Kept in sync with MAIL_PROVIDERS in
// src/lib/mailProvider.ts (mailProvider.test.ts compares them).
export const MAIL_PROVIDERS = ['resend', 'brevo'];

// MAIL_PROVIDER from the environment, read the way the mail layer reads it. null = not set (⇒ resend).
export function mailProviderFrom(env) {
  return String(env.MAIL_PROVIDER ?? '').trim().toLowerCase() || null;
}

// An unknown MAIL_PROVIDER makes every send throw, so the install stops before anything is created.
export function mailProviderProblem(env) {
  const name = mailProviderFrom(env);
  return name && !MAIL_PROVIDERS.includes(name) ? `MAIL_PROVIDER has an unknown value (supported: ${MAIL_PROVIDERS.join(', ')}).` : null;
}

// A mail key without its MAIL_PROVIDER or the other way round. Names only, never values.
export function mailKeyWarning(env) {
  const has = (n) => String(env[n] ?? '').trim() !== '';
  const brevo = mailProviderFrom(env) === 'brevo';
  if (!brevo && has('BREVO_API_KEY') && !has('RESEND_API_KEY')) return 'BREVO_API_KEY is set but MAIL_PROVIDER=brevo is not in the environment. The key is only used if MAIL_PROVIDER=brevo is an edge function secret.';
  if (brevo && !has('BREVO_API_KEY')) return 'MAIL_PROVIDER is brevo but BREVO_API_KEY is not in the environment. No email is sent until the key is an edge function secret.';
  return null;
}

// The public signal admin_settings.mail_provider: which service the admin UI names. Only when
// MAIL_PROVIDER is given; the secret is written in the same run, so the row follows it.
export function mailProviderRow(env) {
  const name = mailProviderFrom(env);
  return name ? { key: 'mail_provider', value: name } : null;
}

export const OPTIONAL_EDGE_SECRETS = [
  'RESEND_API_KEY', 'BREVO_API_KEY', 'MAIL_PROVIDER', 'FROM_EMAIL', 'SENDER_NAME',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'CAL_WEBHOOK_SECRET',
  'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET',
  'DISCORD_INVITE_URL', 'DISCORD_VOICE_URL', 'DISCORD_MEMBER_ROLE_ID',
  // Protects the form for free downloads (claim-campaign-freebie). Auth gets the same key in its own step.
  'TURNSTILE_SECRET_KEY',
  // Course certificates as Open Badges, made by scripts/setup/badge-key.mjs.
  'OPEN_BADGES_PRIVATE_KEY', 'OPEN_BADGES_OLD_PUBLIC_KEYS',
  // Stripe Connect: the secret from the platform (and _NEXT during rotation). The address
  // and installation id come from the configuration (payments.platform), see buildEdgeSecrets.
  'STRIPE_PLATFORM_SECRET', 'STRIPE_PLATFORM_SECRET_NEXT',
];

// ── Discord ─────────────────────────────────────────────────────────────────

// What integrations.discord needs, in the order the script asks. The two ids are not secret.
export const DISCORD_KEYS = [
  { name: 'DISCORD_GUILD_ID', question: 'Discord server id (right-click the server with Developer Mode on -> Copy Server ID)', secret: false, re: /^\d{17,20}$/, form: '17-20 digits' },
  { name: 'DISCORD_CLIENT_ID', question: 'Discord client id (Developer Portal -> the app -> OAuth2)', secret: false, re: /^\d{17,20}$/, form: '17-20 digits' },
  { name: 'DISCORD_CLIENT_SECRET', question: 'Discord client secret (the same page)', secret: true, re: /^[A-Za-z0-9_-]{20,100}$/, form: 'letters, digits, _ and -' },
  { name: 'DISCORD_BOT_TOKEN', question: 'Discord bot token (Developer Portal -> the app -> Bot)', secret: true, re: /^[A-Za-z0-9_-]{18,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/, form: 'three parts with a dot between them' },
];

// The first problem with a value, or null. Never contains the value.
function discordKeyProblem({ name, re, form }, value) {
  const v = String(value ?? '').trim();
  if (!v) return `${name} is missing`;
  return re.test(v) ? null : `${name} has the wrong format (${form})`;
}

export function discordProblem(env) {
  const problems = DISCORD_KEYS.map((k) => discordKeyProblem(k, env[k.name])).filter(Boolean);
  return problems.length ? `integrations.discord is on, but: ${problems.join('; ')}. Correct them in the environment, or unset them and run the script in a terminal: it asks for what is missing.` : null;
}

// Asks for what the environment lacks, and again for a value in the wrong form. Returns the values asked for.
export async function askDiscordKeys(env, ask, say = () => {}) {
  const out = {};
  for (const key of DISCORD_KEYS) {
    if (String(env[key.name] ?? '').trim()) continue;
    for (;;) {
      const v = (await ask(key.question, { secret: key.secret })).trim();
      const problem = discordKeyProblem(key, v);
      if (!problem) {
        out[key.name] = v;
        break;
      }
      say(`${problem}. Try again.`);
    }
  }
  return out;
}

// The same permissions as in docs/help/en/discord.md and discord-check (discordPermissionsSync.test.ts compares them)
export const DISCORD_BOT_PERMISSIONS = '326685953040';
export const discordInviteUrl = (clientId) => `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot&permissions=${DISCORD_BOT_PERMISSIONS}`;
export const discordRedirectUrl = (projectUrl) => `${projectUrl}/functions/v1/discord-link`;

// What the functions under /api read. Server-side only, so never with a VITE_ prefix.
const DISCORD_VERCEL_VARS = ['DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'DISCORD_MEMBER_ROLE_ID', 'DISCORD_FORUM_CHANNEL_ID', 'DISCORD_VOICE_CHANNEL_ID'];
// Not asked for, since the site works without them. Named at the end when they are missing, with what they turn on.
const DISCORD_OPTIONAL = {
  DISCORD_MEMBER_ROLE_ID: 'the role a member gets when linking a Discord account',
  DISCORD_FORUM_CHANNEL_ID: 'the forum channel for blog posts and newsletters',
  DISCORD_VOICE_CHANNEL_ID: 'the voice channel for events',
};
export const missingDiscordOptions = (env) => Object.entries(DISCORD_OPTIONAL)
  .filter(([key]) => !String(env[key] ?? '').trim()).map(([key, use]) => `${key} (${use})`);
export function buildDiscordVercelEnv(env) {
  return DISCORD_VERCEL_VARS.filter((key) => String(env[key] ?? '').trim())
    .map((key) => ({ key, value: env[key].trim(), type: 'encrypted', target: ['production'] }));
}

// Stripe events that stripe-webhook handles (see SESSION_EVENTS and the refund branch in the function)
export const STRIPE_WEBHOOK_EVENTS = [
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed', 'checkout.session.expired',
  'refund.created', 'charge.refunded',
];

// ── Arguments ───────────────────────────────────────────────────────────────

export function parseInstallArgs(argv) {
  const out = { config: undefined, ref: undefined, lang: undefined, dryRun: false, help: false, yes: false, confirm: undefined, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--yes') out.yes = true;
    else if (a === '--config' || a === '--ref' || a === '--lang' || a === '--confirm') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) out.unknown.push(`${a} (missing value)`);
      else {
        out[a.slice(2)] = v;
        i++;
      }
    } else out.unknown.push(a);
  }
  return out;
}

// Release = git tag (or branch). Strict: does not start with '-' (flags), no spaces or shell characters.
export function isValidRef(ref) {
  return typeof ref === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(ref) && !ref.includes('..');
}

// Major version from `supabase --version` (e.g. "3.2.0"); 0 when it cannot be read.
export function supabaseCliMajor(output) {
  const m = /(\d+)\.\d+\.\d+/.exec(String(output ?? ''));
  return m ? Number(m[1]) : 0;
}

// Flags that point a Supabase CLI command at the new project. CLI 3 targets the LOCAL stack by
// default for `db push` and replaced --project-ref with --remote for secrets and functions; CLI 2
// uses the linked project for `db push` and takes --project-ref. `kind`: 'dbPush' | 'project'.
export function supabaseTargetArgs(major, kind, ref) {
  if (kind === 'dbPush') return major >= 3 ? ['--remote'] : [];
  return major >= 3 ? [`--remote=${ref}`] : ['--project-ref', ref];
}

export function nodeMajor(version) {
  return Number(String(version).replace(/^v/, '').split('.')[0]);
}

// ── Configuration ───────────────────────────────────────────────────────────

const SECRET_KEY_RE = /token|secret|password|passwd|api[-_]?key|service[-_]?role/i;
const EMAIL_RE = /^[^\s'"\\<>(),;:@]+@[^\s'"\\<>(),;:@]+\.[^\s'"\\<>(),;:@]+$/;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function* walkKeys(obj, path = '') {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    yield [path ? `${path}.${k}` : k, k];
    yield* walkKeys(v, path ? `${path}.${k}` : k);
  }
}

// Normalizes and validates the install configuration. Returns { config, errors, warnings }.
// Secrets do not belong in the file (environment variables or a prompt), so every field name that
// looks like a secret is refused, so nobody writes a token into a file that ends up in git.
export function validateConfig(input) {
  const errors = [];
  const warnings = [];
  const c = input && typeof input === 'object' ? input : {};
  const site = c.site ?? {};
  const admin = c.admin ?? {};
  const sb = c.supabase ?? {};
  const vc = c.vercel ?? {};

  for (const [path, key] of walkKeys(c)) {
    if (SECRET_KEY_RE.test(key)) errors.push(`${path}: secrets must not be in the config file (use environment variables or the prompt)`);
  }

  let siteUrl = '';
  try {
    const u = new URL(String(site.url ?? ''));
    if (u.protocol !== 'https:') errors.push('site.url must start with https://');
    else if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) errors.push('site.url must be just an address (https://example.com), without a path or credentials');
    else siteUrl = u.origin;
  } catch {
    errors.push('site.url is missing or not a valid address (https://example.com)');
  }
  const siteName = String(site.name ?? '').trim();
  if (!siteName) errors.push('site.name is missing');
  else if (siteName.length > 80) errors.push('site.name is too long (at most 80 characters)');

  const adminEmail = String(admin.email ?? '').trim();
  if (!EMAIL_RE.test(adminEmail)) errors.push('admin.email is missing or not an email address');

  const projectRef = sb.projectRef == null || sb.projectRef === '' ? null : String(sb.projectRef);
  if (projectRef && !/^[a-z0-9]{20}$/.test(projectRef)) errors.push('supabase.projectRef must be the project\'s 20-character reference');
  const sbName = String(sb.projectName ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{1,63}$/.test(sbName)) errors.push('supabase.projectName is missing or has invalid characters (2-64 characters: letters, digits, spaces, - _)');
  const organization = String(sb.organization ?? '').trim();
  const region = String(sb.region ?? '').trim();
  if (!projectRef) {
    if (!organization) errors.push('supabase.organization is missing (the organization slug, shown in the Supabase dashboard address)');
    if (!/^[a-z]{2}-[a-z]+-\d$/.test(region)) errors.push('supabase.region is missing or has the wrong format (e.g. eu-north-1 for Stockholm)');
  }

  const vcName = String(vc.projectName ?? '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(vcName)) errors.push('vercel.projectName is missing or has invalid characters (lowercase letters, digits, . _ -)');
  const domain = vc.domain == null || vc.domain === '' ? null : String(vc.domain).trim().toLowerCase();
  if (domain && !HOST_RE.test(domain)) errors.push('vercel.domain must be a host name without https:// (e.g. courses.example.com)');
  const team = vc.team == null || vc.team === '' ? null : String(vc.team);
  if (team && !/^(team_[A-Za-z0-9]+|[a-z0-9][a-z0-9_-]*)$/.test(team)) errors.push('vercel.team must be a team id (team_…) or the team slug');

  const ref = c.ref == null || c.ref === '' ? null : String(c.ref);
  if (ref && !isValidRef(ref)) errors.push('ref (release) has invalid characters; give a git tag such as v1.0.0');
  const repo = c.repo == null || c.repo === '' ? null : String(c.repo);
  if (repo && !/^(https:\/\/[A-Za-z0-9._~/@:-]+|git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+)$/.test(repo)) errors.push('repo must be an https or git@ address of a git repository');

  // Languages besides English. null = keep what the code already has installed.
  let languages = null;
  if (c.languages != null) {
    if (!Array.isArray(c.languages) || c.languages.some((l) => typeof l !== 'string' || !/^[a-z]{2}$/.test(l))) errors.push('languages must be a list of two-letter codes, e.g. ["sv"] ([] = English only)');
    else languages = [...new Set(c.languages)].filter((l) => l !== 'en');
  }
  // A site in one language: that pack and no other is installed, and visitors are offered no other language.
  const onlyLanguage = c.onlyLanguage == null || c.onlyLanguage === '' ? null : c.onlyLanguage;
  if (onlyLanguage !== null) {
    const pack = onlyLanguage === 'en' ? [] : [onlyLanguage];
    if (typeof onlyLanguage !== 'string' || !/^[a-z]{2}$/.test(onlyLanguage)) errors.push('onlyLanguage (--lang) must be a two-letter code, e.g. "sv"');
    else if (languages?.some((l) => l !== onlyLanguage)) errors.push('languages names more languages than onlyLanguage. Leave one of them out.');
    else languages = pack;
  }

  let modules = null;
  if (c.modules != null) {
    if (typeof c.modules !== 'object' || Array.isArray(c.modules)) errors.push('modules must be an object { module: true|false }');
    else {
      modules = {};
      for (const [id, v] of Object.entries(c.modules)) {
        if (!MODULE_IDS.includes(id)) errors.push(`modules.${id}: unknown module (valid: ${MODULE_IDS.join(', ')})`);
        else if (typeof v !== 'boolean') errors.push(`modules.${id} must be true or false`);
        else modules[id] = v;
      }
    }
  }

  let tax = null;
  if (c.tax != null) {
    const t = c.tax;
    tax = {};
    if (t.country != null) {
      if (!/^[A-Za-z]{2}$/.test(String(t.country))) errors.push('tax.country must be a two-letter country code');
      else tax.country = String(t.country).toUpperCase();
    }
    if (t.rate != null) {
      if (typeof t.rate !== 'number' || !(t.rate >= 0 && t.rate <= 100)) errors.push('tax.rate must be a number 0-100');
      else tax.rate = t.rate;
    }
    for (const f of ['pricesIncludeTax', 'registered', 'useStripeTax']) {
      if (t[f] != null) {
        if (typeof t[f] !== 'boolean') errors.push(`tax.${f} must be true or false`);
        else tax[f] = t[f];
      }
    }
    if (t.name != null) {
      const names = typeof t.name === 'object' ? Object.entries(t.name) : [];
      if (typeof t.name.en !== 'string' || !names.every(([lang, name]) => /^[a-z]{2}$/.test(lang) && typeof name === 'string')) errors.push('tax.name must have "en", and may have other languages: { "en": "VAT", "sv": "moms" }');
      else tax.name = Object.fromEntries(names.map(([lang, name]) => [lang, name.trim().slice(0, 40)]));
    }
  }

  // Payment mode: own keys (default) or via a platform.
  // The secret is never here (field names with "secret" are refused above); it is read from STRIPE_PLATFORM_SECRET.
  const pay = c.payments ?? {};
  const payMode = pay.mode == null || pay.mode === '' ? 'keys' : pay.mode;
  let payments = { mode: 'keys', platform: null };
  if (payMode !== 'keys' && payMode !== 'platform') errors.push('payments.mode must be "keys" or "platform"');
  else if (payMode === 'platform') {
    const pl = pay.platform ?? {};
    const url = normalizePlatformUrl(pl.url);
    const installationId = String(pl.installationId ?? '').trim();
    if (!url) errors.push('payments.platform.url must be an https address without query, fragment or credentials');
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(installationId)) errors.push('payments.platform.installationId is missing or has invalid characters (letters, digits, _ -)');
    payments = { mode: 'platform', platform: { url: url ?? '', installationId } };
  }

  const integ = c.integrations ?? {};
  const config = {
    ref,
    repo,
    site: {
      url: siteUrl,
      name: siteName,
      // Without an owner the site and its legal pages would show the placeholder "Your Name"
      ownerName: String(site.ownerName ?? '').trim() || siteName,
      contactEmail: String(site.contactEmail ?? '').trim(),
    },
    admin: { email: adminEmail },
    supabase: {
      projectRef,
      projectName: sbName,
      organization,
      region,
      seed: sb.seed === true,
      assumePaidPlan: sb.assumePaidPlan === true,
    },
    vercel: { projectName: vcName, team, domain, deploy: vc.deploy !== false },
    languages,
    onlyLanguage,
    modules,
    tax,
    integrations: { stripeWebhook: integ.stripeWebhook === true, discord: integ.discord === true },
    payments,
  };
  if (config.site.contactEmail && !EMAIL_RE.test(config.site.contactEmail)) errors.push('site.contactEmail is not an email address');
  if (!ref) warnings.push('No release chosen (ref): the current checkout is installed. Give --ref <tag> for a specific release.');
  if (modules?.payments === false && config.integrations.stripeWebhook) warnings.push('integrations.stripeWebhook is on but the payments module is turned off.');
  if (payments.mode === 'platform' && config.integrations.stripeWebhook) warnings.push('integrations.stripeWebhook applies to own keys; in platform mode the platform receives Stripe\'s events and no webhook is created.');
  return { config, errors, warnings };
}

// Questions asked in interactive mode for missing fields. `ask(question, { secret, fallback })`
// is injected (readline in the CLI, a fake in the tests). Returns a new raw configuration.
// Who runs the site: shown in the footer, the privacy policy and the terms. Enter = the site's name.
export async function askOwnerName(ask, siteName) {
  const fallback = String(siteName ?? '').trim();
  const answer = await ask('Who runs the site, a person or a company (shown in the privacy policy and the terms)', { fallback });
  return answer.trim() || fallback;
}

// "sv, fr", "all" or the language's own name. `packs` = [{ code, name }].
export function parseLanguageAnswer(answer, packs) {
  const words = String(answer).trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (words.length === 1 && words[0] === 'all') return { languages: packs.map((p) => p.code), unknown: [] };
  const languages = [];
  const unknown = [];
  for (const w of words) {
    if (w === 'en' || w === 'english') continue;
    const pack = packs.find((p) => p.code === w || p.name.toLowerCase() === w);
    if (!pack) unknown.push(w);
    else if (!languages.includes(pack.code)) languages.push(pack.code);
  }
  return { languages, unknown };
}

// Asks until every language in the answer exists. Enter keeps what the code already has installed.
export async function askLanguages(ask, packs, { installed = [] } = {}) {
  const list = packs.map((p) => `${p.code} = ${p.name}`).join(', ');
  const keep = installed.length ? `Enter = ${installed.join(', ')}, "en" = English only` : 'Enter = English only';
  let question = `Languages besides English (${list}; several: ${packs.slice(0, 2).map((p) => p.code).join(', ')}; or all; ${keep})`;
  for (;;) {
    const answer = await ask(question, { fallback: '' });
    if (!answer.trim()) return [...installed];
    const { languages, unknown } = parseLanguageAnswer(answer, packs);
    if (!unknown.length) return languages;
    question = `There is no language pack for ${unknown.join(', ')}. Choose from ${list}, or all (${keep})`;
  }
}

// Asked first: with one language only there is nothing more to ask. Enter = no. Returns a code or null.
export async function askOnlyLanguage(ask, packs) {
  const list = [...packs.map((p) => `${p.code} = ${p.name}`), 'en = English'].join(', ');
  let question = `Should the site be in one language only? (${list}; Enter = no)`;
  for (;;) {
    const word = (await ask(question, { fallback: '' })).trim().toLowerCase();
    if (!word || word === 'no') return null;
    const code = word === 'english' ? 'en' : packs.find((p) => p.name.toLowerCase() === word)?.code ?? word;
    if (!unknownLanguage(code, packs)) return code;
    question = `There is no language pack for ${word}. Choose one of ${list}, or Enter for more than one language`;
  }
}

// The problem with a language that has no pack, or null. English is built in.
export function unknownLanguage(code, packs) {
  if (code === 'en' || packs.some((p) => p.code === code)) return null;
  return `There is no language pack for "${code}". The languages are: ${['en', ...packs.map((p) => p.code)].join(', ')}.`;
}

// What stays in English on a site in one language. Said before anything is installed.
export function onlyLanguageNotes(config, { pageLanguages, legalLanguages }) {
  const code = config.onlyLanguage;
  if (!code || code === 'en') return [];
  const notes = [];
  if (!pageLanguages.includes(code)) notes.push(`There are no ready-made block pages in "${code}". The built-in pages are shown instead, in that language, until you make your own in Admin → Pages.`);
  if (!legalLanguages.includes(code)) notes.push(`The templates for the privacy policy, the terms and the accessibility statement are not translated to "${code}" and are shown in English. Write your own in Admin → Pages.`);
  if (code !== 'sv') notes.push('What a buyer reads about the right of withdrawal, and the details about the seller in receipts, are in English.');
  if (config.supabase.seed) notes.push('The example course and the example page are in English.');
  return notes;
}

export async function fillConfigInteractively(raw, ask, { availableLanguages = [] } = {}) {
  const c = structuredClone(raw ?? {});
  c.site ??= {};
  c.admin ??= {};
  c.supabase ??= {};
  c.vercel ??= {};
  const need = async (obj, key, question, fallback) => {
    if (obj[key] == null || obj[key] === '') {
      const answer = (await ask(question, { fallback })).trim();
      obj[key] = answer || fallback || '';
    }
  };
  await need(c.site, 'url', 'Site address (https://example.com)');
  await need(c.site, 'name', 'Site name');
  if (!c.site.ownerName) c.site.ownerName = await askOwnerName(ask, c.site.name);
  await need(c.site, 'contactEmail', 'Contact email shown on the site (optional, Enter skips)', '');
  await need(c.admin, 'email', 'Email address of the first admin');
  await need(c.supabase, 'projectName', 'Supabase project name', slugify(c.site.name || 'openloam'));
  if (!c.supabase.projectRef) {
    await need(c.supabase, 'organization', 'Supabase organization slug');
    await need(c.supabase, 'region', 'Supabase region (e.g. eu-north-1)', 'eu-north-1');
  }
  await need(c.vercel, 'projectName', 'Vercel project name', slugify(c.site.name || 'openloam'));
  if (c.languages === undefined && !c.onlyLanguage && availableLanguages.length) {
    if (c.onlyLanguage === undefined) c.onlyLanguage = await askOnlyLanguage(ask, availableLanguages);
    if (!c.onlyLanguage) c.languages = await askLanguages(ask, availableLanguages);
  }
  if (c.integrations?.discord === undefined) {
    const answer = (await ask('Set up Discord? You need an app with a bot in the Discord Developer Portal (y/N)', { fallback: '' })).trim();
    c.integrations = { ...c.integrations, discord: /^y(es)?$/i.test(answer) };
  }
  if (c.ref === undefined) c.ref = (await ask('Release (git tag, Enter = current checkout)', { fallback: '' })).trim() || null;
  return c;
}

export function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'openloam';
}

// ── Secrets ─────────────────────────────────────────────────────────────────

export const CRON_SECRET_RE = /^[A-Za-z0-9_-]{16,}$/;

// 64 hex characters, never a line break (the format set-cron-secrets.sh requires)
export function generateCronSecret(bytes = randomBytes) {
  return Buffer.from(bytes(32)).toString('hex');
}

export function sha256Hex(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

// The first 12 characters of the SHA-256: printed instead of the secret
export function fingerprint(value) {
  return sha256Hex(value).slice(0, 12);
}

// Replaces known secrets with *** in text that is logged. Short values (< 8 characters) are skipped.
export function createRedactor() {
  const secrets = new Set();
  const redact = (text) => {
    let out = String(text);
    for (const s of secrets) out = out.split(s).join('***');
    return out;
  };
  redact.add = (...values) => {
    for (const v of values) if (typeof v === 'string' && v.length >= 8) secrets.add(v);
  };
  return redact;
}

// Content of an env file for `supabase secrets set --env-file`. Names and values are validated: a
// line break in a value (such as a pasted secret ending in \n) would otherwise give two entries.
export function envFileContent(map) {
  const lines = [];
  for (const [name, value] of Object.entries(map)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error(`Invalid secret name: ${name}`);
    if (name.startsWith('SUPABASE_')) throw new Error(`${name} is set by Supabase and must not be sent`);
    const v = String(value);
    if (v === '') throw new Error(`${name} is empty`);
    if (/[\r\n\0]/.test(v)) throw new Error(`${name} contains a line break or a null character`);
    lines.push(/^[A-Za-z0-9_\-.:/@+=,]+$/.test(v) ? `${name}=${v}` : `${name}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
  }
  return `${lines.join('\n')}\n`;
}

// Writes a secret file with mode 600 in its own temporary directory (0700) and returns a
// function that deletes both. `fsx` = { mkdtempSync, writeFileSync, rmSync, chmodSync }.
// Windows ignores modes; there the user profile's permissions protect the file.
export function writeSecretFile(fsx, tmpRoot, fileName, content) {
  const dir = fsx.mkdtempSync(`${tmpRoot}/l4e-setup-`);
  try {
    fsx.chmodSync(dir, 0o700);
  } catch { /* Windows */ }
  const path = `${dir}/${fileName}`;
  fsx.writeFileSync(path, content, { mode: 0o600 });
  try {
    fsx.chmodSync(path, 0o600);
  } catch { /* Windows */ }
  return { path, cleanup: () => fsx.rmSync(dir, { recursive: true, force: true }) };
}

// The edge function secrets that should exist: the script's own plus optional ones from the environment.
export function buildEdgeSecrets({ cronSecret, siteUrl, env, payments = null }) {
  if (!CRON_SECRET_RE.test(cronSecret ?? '')) throw new Error('CRON_SECRET has the wrong format');
  const out = { SITE_URL: siteUrl, CRON_SECRET: cronSecret };
  for (const name of OPTIONAL_EDGE_SECRETS) {
    const v = env[name];
    if (typeof v === 'string' && v.trim() !== '') out[name] = v.trim();
  }
  // Platform mode: address and installation id from the configuration, the secret from the
  // environment. Without the secret, requirePlatformSecret stops the install before anything is set.
  if (payments?.mode === 'platform') {
    out.STRIPE_PLATFORM_URL = payments.platform.url;
    out.STRIPE_PLATFORM_INSTALLATION_ID = payments.platform.installationId;
  } else {
    // Own keys: do not pass on a platform secret that happens to be in the environment.
    delete out.STRIPE_PLATFORM_SECRET;
    delete out.STRIPE_PLATFORM_SECRET_NEXT;
  }
  return out;
}

// Turnstile needs both keys. With only the secret, sign-in and the form for free downloads demand a token
// that no page can give, and nobody gets in. Returns the problem, or null.
export function turnstileProblem(env) {
  const given = (name) => String(env[name] ?? '').trim() !== '';
  return given('TURNSTILE_SECRET_KEY') && !given('VITE_TURNSTILE_SITE_KEY')
    ? 'TURNSTILE_SECRET_KEY is set but VITE_TURNSTILE_SITE_KEY is missing. Set both (the site must be built with the site key), or neither: with only the secret key nobody can sign in.'
    : null;
}

// The platform secret: at least 32 characters (the platform issues at least 32 random bytes, contract 8.1)
export function requirePlatformSecret(env) {
  const v = String(env.STRIPE_PLATFORM_SECRET ?? '').trim();
  if (!v) return 'STRIPE_PLATFORM_SECRET is missing (the secret from the platform; set it in the environment or at the hidden prompt).';
  if (v.length < 32 || /[\s]/.test(v)) return 'STRIPE_PLATFORM_SECRET has the wrong format (at least 32 characters, no spaces).';
  return null;
}

// Compares the wanted secrets with `supabase secrets list --output json` ([{ name, value }], where
// value is a SHA-256 digest, see docs/self-hosting.md). Only those that differ need to be set.
export function diffSecrets(desired, existing) {
  const digests = new Map();
  for (const row of Array.isArray(existing) ? existing : []) {
    const d = row?.value ?? row?.digest;
    if (row?.name && typeof d === 'string') digests.set(row.name, d.toLowerCase());
  }
  const toSet = [];
  const same = [];
  for (const [name, value] of Object.entries(desired)) {
    const d = digests.get(name);
    // The digest may be whole or shortened; compare on the shortest common prefix (≥ 12)
    const mine = sha256Hex(value);
    if (d && d.length >= 12 && mine.startsWith(d.slice(0, Math.min(d.length, 64)))) same.push(name);
    else toSet.push(name);
  }
  return { toSet, same };
}

// ── Supabase ────────────────────────────────────────────────────────────────

const INACTIVE = new Set(['INACTIVE', 'REMOVED', 'GOING_DOWN', 'PAUSING', 'PAUSED']);

export function activeProjects(projects, organization) {
  return projects.filter((p) => !INACTIVE.has(p.status) && (!organization || p.organization_slug === organization || p.organization_id === organization));
}

// Supabase Free allows two active free projects per user, counted across every organization
// where the user is owner or admin (not per organization: found in a real run). The plan
// cannot be read reliably from the project list, so the script counts every active project the
// token can see and stops at two. A paid plan is confirmed in the configuration
// (supabase.assumePaidPlan); otherwise a project has to be paused or deleted.
const FREE_LIMIT_ADVICE =
  'Supabase Free allows two active projects per user, counted across all organizations where you are owner or admin. Pause or delete one of them in the Supabase dashboard and run again, or set "assumePaidPlan": true in the configuration if your organizations have a paid plan.';

export function checkProjectLimit(projects, { assumePaidPlan = false } = {}) {
  const active = activeProjects(projects);
  if (active.length >= 2 && !assumePaidPlan) {
    return {
      ok: false,
      active: active.length,
      message: `You already have ${active.length} active projects (${active.map((p) => p.name).join(', ')}). ${FREE_LIMIT_ADVICE}`,
    };
  }
  return { ok: true, active: active.length, message: '' };
}

// The project list may not show every project that counts (for example in an organization where
// someone else made you admin), so Supabase can still refuse the creation. Its answer is a 400
// that mentions the limit; turn it into the same advice instead of a raw API error.
export function freeLimitMessage(error) {
  const status = error?.status;
  const body = String(error?.body ?? error?.message ?? '');
  if ((status === 400 || status === 402) && /maximum limits?|free projects/i.test(body)) {
    return `Supabase refused to create the project: the limit of active free projects is reached. ${FREE_LIMIT_ADVICE}`;
  }
  return null;
}

// Several projects with the same name are ambiguous: the script never guesses (teardown included)
// and requires supabase.projectRef.
export function findProject(projects, { ref, name, organization }) {
  if (ref) return projects.find((p) => p.id === ref || p.ref === ref) ?? null;
  const matches = projects.filter((p) => p.name === name && (!organization || p.organization_slug === organization || p.organization_id === organization));
  if (matches.length > 1) {
    throw new Error(`${matches.length} Supabase projects are named "${name}". Say which one with supabase.projectRef in the configuration (references: ${matches.map(projectRefOf).join(', ')}).`);
  }
  return matches[0] ?? null;
}

export const projectRefOf = (p) => p?.ref ?? p?.id ?? null;

export function pickKeys(list) {
  const get = (n) => (Array.isArray(list) ? list.find((k) => k.name === n)?.api_key : undefined);
  const anon = get('anon');
  const service = get('service_role');
  if (!anon || !service) throw new Error('The anon and service_role API keys were not found in the response from Supabase');
  return { anon, service };
}

export const projectUrlFor = (ref) => `https://${ref}.supabase.co`;

// TODO(uncertain field): the Management API has renamed the organization field
// (organization_id → organization_slug) and the region field (region → region_selection). We send
// the currently documented names; if they are wrong the API answers 400 and the error is shown as is.
export function createProjectBody({ name, organization, region, dbPass }) {
  return { name, organization_slug: organization, region, db_pass: dbPass };
}

export function isValidDbPassword(p) {
  return typeof p === 'string' && /^[A-Za-z0-9]{16,}$/.test(p);
}

// Auth settings we set. Merges the existing uri_allow_list with new addresses.
export function mergeAllowList(existing, wanted) {
  const set = new Set(String(existing ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  for (const w of wanted) set.add(w);
  return [...set].join(',');
}

// TODO(uncertain): which fields PATCH /v1/projects/{ref}/config/auth accepts may vary by
// plan. This one holds what the site cannot do without: site_url, uri_allow_list and
// mailer_autoconfirm (email confirmation on). Passwords and security emails: buildAccountSecurity.
export function buildAuthConfig({ siteUrl, allowList, existingAllowList }) {
  return {
    site_url: siteUrl,
    uri_allow_list: mergeAllowList(existingAllowList, allowList),
    mailer_autoconfirm: false,
  };
}

// The same rule as the site's own forms (src/lib/password.ts; installLib.test.ts compares them).
// The string is Supabase's own value for "Letters and digits"; the API accepts only its fixed choices.
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_LETTERS_AND_DIGITS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789';

// Emails from Supabase Auth to the account's owner. Phone and linked sign-in methods are not used by the site.
export const SECURITY_EMAIL_FIELDS = Object.freeze([
  'mailer_notifications_password_changed_enabled',
  'mailer_notifications_email_changed_enabled',
  'mailer_notifications_mfa_factor_enrolled_enabled',
  'mailer_notifications_mfa_factor_unenrolled_enabled',
]);

/**
 * Password rules and security emails, as separate changes, so that one Supabase refuses does not stop the other.
 * Holds only what is missing: a stricter password rule is never weakened. Not here: the texts of the emails
 * (refused on Free without custom SMTP) and leaked password protection (password_hibp_enabled, needs Pro).
 */
export function buildAccountSecurity(existing) {
  const password = {};
  if (!(Number(existing.password_min_length) >= PASSWORD_MIN_LENGTH)) password.password_min_length = PASSWORD_MIN_LENGTH;
  if (!existing.password_required_characters) password.password_required_characters = PASSWORD_LETTERS_AND_DIGITS;
  const emails = Object.fromEntries(SECURITY_EMAIL_FIELDS.filter((f) => existing[f] !== true).map((f) => [f, true]));
  return [
    { name: 'password rules', body: password },
    { name: 'security emails', body: emails },
  ];
}

// Turnstile: the secret key goes into Supabase Auth, the site key into Vercel (VITE_TURNSTILE_SITE_KEY)
export function buildCaptchaConfig(secret) {
  return { security_captcha_enabled: true, security_captcha_provider: 'turnstile', security_captcha_secret: secret };
}

export function buildSettingsRows(config) {
  const rows = [
    { key: 'site_url', value: config.site.url },
    { key: 'site_name', value: config.site.name },
  ];
  if (config.site.ownerName) rows.push({ key: 'owner_name', value: config.site.ownerName });
  if (config.site.contactEmail) rows.push({ key: 'contact_email', value: config.site.contactEmail });
  if (config.modules && Object.keys(config.modules).length) {
    const enabled = Object.fromEntries(MODULE_IDS.map((id) => [id, config.modules[id] !== false]));
    rows.push({ key: 'modules', value: JSON.stringify({ v: 1, enabled }) });
  }
  if (config.tax && Object.keys(config.tax).length) {
    const t = {
      v: 1,
      country: 'SE',
      name: { sv: 'moms', en: 'VAT' },
      rate: 25,
      pricesIncludeTax: true,
      registered: true,
      useStripeTax: true,
      ...config.tax,
    };
    rows.push({ key: 'tax_profile', value: JSON.stringify(t) });
  }
  return rows;
}

// The language settings of a site in one language. A migration has already saved default_language = 'en', so the
// value must be replaced, but never one that somebody has chosen: only an admin can, so it is written only while
// there is no admin (the first one is created in a later step). No row back ⇒ nothing was changed.
export function onlyLanguageSql(code) {
  if (!/^[a-z]{2}$/.test(code ?? '')) throw new Error('invalid language code');
  return `INSERT INTO public.admin_settings (key, value)
SELECT v.key, v.value FROM (VALUES ('default_language', '${code}'), ('languages', '${JSON.stringify({ v: 1, enabled: [code] })}')) AS v(key, value)
WHERE NOT EXISTS (SELECT 1 FROM public.profiles WHERE is_admin)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
RETURNING key;`;
}

// ── System pages in block form ───────────────────────────────────────

const escapeHtmlText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The generated system pages (scripts/setup/system-pages.json) with the owner's name filled in.
 * Strings under an `html` key get the name HTML-escaped; all other values are plain text that
 * React escapes when the page is drawn.
 */
export function fillSystemPages(file, ownerName) {
  if (!file || file.v !== 1 || !Array.isArray(file.pages) || typeof file.ownerPlaceholder !== 'string' || !file.ownerPlaceholder) {
    throw new Error('scripts/setup/system-pages.json is missing or has an unknown format');
  }
  const ph = file.ownerPlaceholder;
  const name = String(ownerName ?? '').trim();
  const fill = (value, key) => {
    if (typeof value === 'string') return value.split(ph).join(key === 'html' ? escapeHtmlText(name) : name);
    if (Array.isArray(value)) return value.map((v) => fill(v, key));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, k)]));
    return value;
  };
  return file.pages.map((p) => fill(p));
}

/**
 * One statement that publishes the system pages that are missing (same system_key and language
 * ⇒ left alone, so a rerun or a page admin has already built is never overwritten). The pages go
 * in as one jsonb literal; single quotes are doubled (standard_conforming_strings is on in
 * Supabase) and NUL characters are refused.
 */
export function systemPagesSql(pages) {
  const json = JSON.stringify(pages.map((p) => ({ slug: p.slug, lang: p.lang, title: p.title, system_key: p.system_key, blocks: p.blocks })));
  // JSON.stringify writes NUL as \u0000, which jsonb refuses: stop here with a clear message
  if (json.includes('\\u0000')) throw new Error('the system pages contain a NUL character');
  return `INSERT INTO public.pages (slug, lang, status, title, system_key, blocks)
SELECT p.slug, p.lang, 'published', p.title, p.system_key, p.blocks
FROM jsonb_to_recordset('${json.replace(/'/g, "''")}'::jsonb) AS p(slug text, lang text, title text, system_key text, blocks jsonb)
WHERE NOT EXISTS (SELECT 1 FROM public.pages x WHERE x.system_key = p.system_key AND x.lang = p.lang)
RETURNING system_key, lang;`;
}

// ── SQL via Management API ──────────────────────────────────────────────────

// The Vault entries cron.sql reads. The same queries as scripts/setup/set-cron-secrets.sh (keep in
// sync; installLib.test.ts checks the names). The values are strictly validated before they go into SQL.
export function vaultSecretsSql({ cronSecret, projectUrl }) {
  if (!CRON_SECRET_RE.test(cronSecret ?? '')) throw new Error('CRON_SECRET has the wrong format');
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(projectUrl ?? '')) throw new Error('project_url has the wrong format');
  return [
    `SELECT vault.create_secret('${cronSecret}', 'cron_secret') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_secret');`,
    `SELECT vault.update_secret(id, '${cronSecret}') FROM vault.secrets WHERE name = 'cron_secret';`,
    `SELECT vault.create_secret('${projectUrl}', 'project_url') WHERE NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'project_url');`,
    `SELECT vault.update_secret(id, '${projectUrl}') FROM vault.secrets WHERE name = 'project_url';`,
  ].join('\n');
}

export function makeAdminSql(email) {
  if (!EMAIL_RE.test(email ?? '')) throw new Error('Invalid email address');
  return `SELECT public.make_admin('${email}') AS admin_id;`;
}

export const SCHEMA_VERSION_SQL = `SELECT value FROM public.admin_settings WHERE key = 'schema_version'`;
export const SCHEMA_EXISTS_SQL = `SELECT to_regclass('public.admin_settings') IS NOT NULL AS present`;
export const CRON_JOBS_SQL = `SELECT jobname, schedule, active, (command ~* 'bearer\\s+[''"]?[0-9a-f]{32,}') AS plain, coalesce(substring(command from '/functions/v1/([a-z0-9-]+)'), '') AS fn FROM cron.job ORDER BY jobname`;
export const VAULT_SQL = `SELECT name, length(decrypted_secret) AS length, left(encode(sha256(convert_to(decrypted_secret, 'UTF8')), 'hex'), 12) AS fp FROM vault.decrypted_secrets WHERE name IN ('cron_secret','project_url')`;

// The Management API's rows ({ jobname, schedule, active, plain, fn }) may hold t/f or true/false
const truthy = (v) => v === true || v === 't' || v === 'true';
export function normalizeCronRows(rows) {
  return (rows ?? []).map((r) => ({ jobname: r.jobname, schedule: r.schedule, active: truthy(r.active), plain: truthy(r.plain), fn: r.fn }));
}
export function normalizeVaultRows(rows) {
  return Object.fromEntries((rows ?? []).map((r) => [r.name, { length: Number(r.length), fp: r.fp }]));
}

// ── Vercel ──────────────────────────────────────────────────────────────────

// Environment variables for Production. Only public VITE_ values (the anon key is public by design);
// never the service role or other secrets. VITE_TURNSTILE_SITE_KEY is a public site key.
export function buildVercelEnv({ supabaseUrl, anonKey, config, turnstileSiteKey }) {
  const host = new URL(config.site.url).host;
  const vars = {
    VITE_SUPABASE_URL: supabaseUrl,
    VITE_SUPABASE_ANON_KEY: anonKey,
    VITE_SITE_URL: config.site.url,
    VITE_SITE_NAME: config.site.name,
    VITE_SITE_DOMAIN: host,
  };
  if (config.site.ownerName) vars.VITE_OWNER_NAME = config.site.ownerName;
  if (config.site.contactEmail) vars.VITE_CONTACT_EMAIL = config.site.contactEmail;
  if (turnstileSiteKey) vars.VITE_TURNSTILE_SITE_KEY = turnstileSiteKey;
  return Object.entries(vars).map(([key, value]) => ({ key, value, type: 'encrypted', target: ['production'] }));
}

export function vercelProjectBody(config) {
  // No nodeVersion: POST /v11/projects refuses it (400); Vercel reads engines.node from package.json.
  return { name: config.vercel.projectName, framework: 'vite', buildCommand: 'npm run build', outputDirectory: 'dist' };
}

// The last non-empty line on stdout from `vercel deploy` is the deployment URL
export function parseDeployUrl(stdout) {
  const line = String(stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
  return /^https:\/\/[A-Za-z0-9.-]+$/.test(line) ? line : null;
}

// ── Stripe ──────────────────────────────────────────────────────────────────

export function stripeWebhookUrl(projectUrl) {
  return `${projectUrl}/functions/v1/stripe-webhook`;
}

// Stripe key: restricted (`rk_…`, recommended) or secret (`sk_…`), test or live.
// No call to Stripe; only a format check. `kind` is null when the format is not recognized
// (such as `pk_…` or `whsec_…` pasted in the wrong place).
export function classifyStripeKey(key) {
  const m = /^(rk|sk)_(test|live)_[A-Za-z0-9_]{8,}$/.exec(String(key ?? '').trim());
  if (!m) return { valid: false, kind: null, mode: null };
  return { valid: true, kind: m[1] === 'rk' ? 'restricted' : 'secret', mode: m[2] };
}

// ── Stripe Connect via a platform (contract docs/stripe-platform-contract.md) ──

// The same rule as normalizePlatformUrl in supabase/functions/_shared/platformClient.ts (keep in sync):
// https only, no credentials, no query or fragment, no trailing slash.
export function normalizePlatformUrl(raw) {
  if (raw == null || raw === '') return null;
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname) return null;
  return u.origin + u.pathname.replace(/\/+$/, '');
}

// Signature for calls to the platform (contract 8.1): v1 = HMAC_SHA256(secret, "${t}.${METHOD}.${path}.${sha256hex(body)}").
// The same as signRequest in _shared/platformSignature.ts; installLib.test.ts runs the test vectors against both.
export function platformRequestSignature(secret, t, method, path, body = '') {
  const bodyHash = createHash('sha256').update(body, 'utf8').digest('hex');
  return createHmac('sha256', secret).update(`${t}.${method}.${path}.${bodyHash}`, 'utf8').digest('hex');
}

export function platformPingHeaders({ installationId, secret, now = Date.now() }) {
  const t = Math.floor(now / 1000);
  return {
    'X-Platform-Installation': installationId,
    'X-Platform-Signature': `t=${t},v1=${platformRequestSignature(secret, t, 'GET', '/v1/ping')}`,
    Accept: 'application/json',
  };
}

export const stripeConnectWebhookUrl = (projectUrl) => `${projectUrl}/functions/v1/stripe-connect-webhook`;

// Interprets the response from GET /v1/ping (8.2). Gives { ok, status, detail }; the platform name is
// shortened and the webhook address is compared with the installation's (optional field).
export function interpretPing({ status, body, projectUrl }) {
  if (status === 401 || status === 403) return { ok: false, detail: `the platform refused (${status}): check the installation id and STRIPE_PLATFORM_SECRET, and that the computer's clock is right` };
  if (status < 200 || status >= 300 || !body || typeof body !== 'object') return { ok: false, detail: `the platform answered ${status}` };
  const name = typeof body.platform_name === 'string' ? body.platform_name.slice(0, 100) : 'the platform';
  const expected = stripeConnectWebhookUrl(projectUrl);
  if (typeof body.webhook_url === 'string' && body.webhook_url !== expected) {
    return { ok: false, detail: `${name} answers, but has the webhook address ${body.webhook_url.slice(0, 200)} registered instead of ${expected}` };
  }
  return { ok: true, detail: `${name} answers` };
}

export const STRIPE_SECRET_KEY_WARNING =
  'STRIPE_SECRET_KEY is a full secret key (sk_…). Recommended: create a restricted key (rk_…) with only the permissions the app needs (docs/self-hosting.md, section 10).';

// ── Plan (--dry-run) ────────────────────────────────────────────────────────

// One or two sentences per step for the person installing: what happens and whether it
// takes time. Printed when the step starts and in --dry-run, so both describe the steps the same
// way. Static text only: never put configuration values or secrets here.
export const STEP_DESCRIPTIONS = Object.freeze({
  preflight: 'Checking that the tools and tokens the installation needs are available. Nothing is changed yet.',
  source: 'Getting the code to install: the chosen release, or the folder you run the script from.',
  languages: 'Choosing which languages the site has. English is always included; others come from the language-packs folder.',
  project: 'Creating the Supabase project (database, login and file storage) or finding the one you named. A new project can take a few minutes to start.',
  schema: 'Creating the database tables, security rules and, if you asked for it, the example course. This takes a minute or two.',
  auth: 'Setting the site address and the login rules in Supabase Auth: email confirmation, password rules and security emails.',
  secrets: 'Saving the server settings the backend functions need, such as the site address and a generated cron secret. Only changed values are written.',
  functions: 'Uploading the backend functions (payments, email, reminders and more) to Supabase. This takes a few minutes.',
  cron: 'Scheduling the nightly jobs (course reminders and event reminders) and storing their secret in the Supabase Vault.',
  settings: 'Filling in the site settings (name, contact details, modules). Values that already exist are kept.',
  pages: 'Publishing the start page, the module pages and the legal pages (privacy, terms, accessibility) as block pages in the installed languages (English and Swedish exist), so you can edit them in Admin → Pages. Pages that already exist are left alone.',
  vercel: 'Creating the Vercel project, setting its environment variables and publishing the website. The build takes a few minutes.',
  admin: 'Creating the first admin account and emailing a link to choose a password.',
  captcha: 'Turning on the bot check (Cloudflare Turnstile) for sign-up, login and password reset.',
  stripe: 'Connecting payments: a webhook in Stripe, or a check against the payment platform.',
  discord: 'Connecting Discord: its keys are saved in the steps above, and two things are left for you in Discord.',
  verify: 'Checking the installation: that nothing private can be read without logging in, that the functions start and that the nightly jobs exist.',
  manual: 'Things the script cannot do for you; they are listed at the end.',
});

/** The description of a step, or '' for an unknown id. */
export function stepDescription(id) {
  return Object.prototype.hasOwnProperty.call(STEP_DESCRIPTIONS, id) ? STEP_DESCRIPTIONS[id] : '';
}

// Ordered list of the steps, without running anything. The same order as install-run.mjs.
export function buildPlan(config, { env = {} } = {}) {
  const sb = config.supabase;
  const steps = [];
  const add = (id, title, details = []) => steps.push({ id, title, description: stepDescription(id), details });
  add('preflight', 'Check prerequisites', [
    `Node >= ${MIN_NODE_MAJOR}, the tools git${config.ref ? '' : ' (only with --ref)'}, supabase${config.vercel.deploy ? ', vercel (or npx)' : ''}`,
    'Token: SUPABASE_ACCESS_TOKEN' + (config.vercel.deploy ? ', VERCEL_TOKEN' : '') + ', SUPABASE_DB_PASSWORD (environment or prompt)',
  ]);
  add('source', config.ref ? `Fetch release ${config.ref}` : 'Use the current checkout', config.ref ? ['git clone --depth 1 --branch <ref> into a temporary directory'] : ['Warning: no release chosen (--ref)']);
  add('languages', config.onlyLanguage ? `Language: only ${config.onlyLanguage}` : config.languages ? `Languages: ${['en', ...config.languages].join(', ')}` : 'Languages: as in the code', ['Writes languages.json and the generated language files' + (config.ref ? ' in the fetched release' : ' in the current checkout')]);
  add('project', sb.projectRef ? `Use the Supabase project ${sb.projectRef}` : `Create or reuse the Supabase project "${sb.projectName}"`, [
    ...(sb.projectRef ? [] : [`Organization ${sb.organization}, region ${sb.region}`, 'Checks the Free limit of two active projects per user (all organizations)']),
    'Fetches the API keys (anon, service_role) into memory',
  ]);
  add('schema', 'Database schema', ['supabase link + supabase db push' + (sb.seed ? ' --include-seed (only if the schema is missing)' : ''), 'Skipped if admin_settings.schema_version is already the latest migration']);
  add('auth', 'Auth settings', ['site_url and redirect URLs, email confirmation on', `Passwords: at least ${PASSWORD_MIN_LENGTH} characters with letters and digits (a stricter rule is kept)`, 'Security emails on: password or email address changed, authenticator added or removed']);
  add('secrets', 'Edge function secrets', ['CRON_SECRET is generated (64 hex characters), SITE_URL + optional secrets from the environment', 'Written to a temporary file (600) that is deleted', 'Only those that differ are set (compared by digest)']);
  add('functions', 'Deploy edge functions', ['supabase functions deploy --yes (verify_jwt per function from supabase/config.toml)']);
  add('cron', 'Vault and cron jobs', ['cron_secret and project_url in Vault', 'scripts/setup/cron.sql (+ cron-discord.sql if Discord is configured)', 'The fingerprint is printed, never the value']);
  add('settings', 'Site settings in admin_settings', ['Only sets what is missing: ' + buildSettingsRows(config).map((r) => r.key).join(', '), ...(mailProviderRow(env) ? ['mail_provider follows MAIL_PROVIDER'] : []), ...(config.onlyLanguage ? [`default_language and languages: only ${config.onlyLanguage} (not if the site already has an admin)`] : [])]);
  add('pages', 'System pages in block form', [`Start page, module pages and legal pages (${config.onlyLanguage ? `only in ${config.onlyLanguage}, if they exist` : 'English, and Swedish if installed'}), published from scripts/setup/system-pages.json`, 'Pages that already exist are left alone']);
  if (config.vercel.deploy) {
    add('vercel', `The Vercel project "${config.vercel.projectName}"`, [
      'Creates the project (Vite) if missing, environment variables for Production (VITE_*, no secrets' + (config.integrations.discord ? ', and the Discord values for the site\'s own server functions, stored encrypted)' : ')'),
      config.vercel.domain ? `Domain ${config.vercel.domain}` : 'No custom domain (the vercel.app address is used)',
      'vercel deploy --prod',
    ]);
  }
  add('admin', `First admin (${config.admin.email})`, ['Creates the user without a password, public.make_admin, sends a password link by email']);
  if (env.TURNSTILE_SECRET_KEY) add('captcha', 'Turn on Cloudflare Turnstile in Supabase Auth', ['The secret key is sent to the Auth settings', 'It is also an edge function secret, for the free download form']);
  if (config.payments?.mode === 'platform') {
    add('stripe', `Stripe via platform (${config.payments.platform.url})`, [
      `Installation id ${config.payments.platform.installationId}; STRIPE_PLATFORM_SECRET from the environment or a hidden prompt`,
      'Signed GET /v1/ping; no Stripe webhook (the platform forwards the events)',
      'Then connect Stripe in Admin → Payments → Payment settings',
    ]);
  } else if (config.integrations.stripeWebhook) add('stripe', 'Stripe webhook', ['Creates a webhook to stripe-webhook if missing; Stripe shows the signing secret only when it is created']);
  if (config.integrations.discord) add('discord', 'Discord', ['Bot token, client id, client secret and server id from the environment or a prompt (the secrets are hidden)', 'Stored with the edge function secrets' + (config.vercel.deploy ? ', and for the site\'s own server functions in Vercel (without VITE_)' : ''), 'The redirect address and the link that invites the bot are printed at the end']);
  add('verify', 'Check', ['Leak test, edge functions start, schema_version, cron jobs and Vault (scripts/setup/verify-install.mjs + database queries)']);
  add('manual', 'Printed as manual steps', ['DNS, email service (Resend or Brevo: account, domain, key), ' + (config.integrations.discord ? 'the redirect address and the bot invitation in Discord' : 'Discord app and bot') + ', Stripe account/keys']);
  return steps;
}
