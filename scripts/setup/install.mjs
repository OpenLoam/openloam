// Installs a new OpenLoam site: Supabase project, schema, edge functions, cron jobs, the first
// admin and Vercel, with one command. The public variant for self-hosters.
//
//   export SUPABASE_ACCESS_TOKEN=…   # Supabase -> Account -> Access Tokens
//   export VERCEL_TOKEN=…            # Vercel -> Account Settings -> Tokens
//   export SUPABASE_DB_PASSWORD=…    # at least 16 characters, letters and digits only; save it
//   npm run setup -- --config install.json --ref v1.0.0
//   npm run setup -- --dry-run --config install.json      # shows the plan, does nothing
//   npm run setup                                         # interactive (asks for what is missing)
//
// Flags: --config <file>, --ref <git tag>, --lang <code>, --dry-run, --help. Config: scripts/setup/install.example.json.
// Secrets are only read from the environment (or hidden prompts) and are never printed or saved,
// except in a temporary file with mode 600 that is deleted. The script can be rerun: finished steps
// are skipped. Exit 0 = done, 1 = a step failed, 2 = wrong usage or configuration.

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { askDiscordKeys, buildPlan, EXPERIMENTAL_WARNING, fillConfigInteractively, onlyLanguageNotes, parseInstallArgs, unknownLanguage, validateConfig } from './install-lib.mjs';
import { legalLanguages, packChoices } from '../lang/lib.mjs';
import { manualSteps, runInstall } from './install-run.mjs';
import { createAsk, realDeps } from './install-node.mjs';

const HELP = `${EXPERIMENTAL_WARNING}

Usage: npm run setup -- [--config <file>] [--ref <tag>] [--lang <code>] [--dry-run]
  --config <file> install configuration (JSON), see scripts/setup/install.example.json
  --ref <tag>     git tag to install (otherwise the current checkout, with a warning)
  --lang <code>   a site in this language only, e.g. sv (it is also the default language)
  --dry-run       print the plan without doing anything
Environment: SUPABASE_ACCESS_TOKEN, VERCEL_TOKEN, SUPABASE_DB_PASSWORD (+ optional RESEND_API_KEY or BREVO_API_KEY with MAIL_PROVIDER=brevo, STRIPE_*, TURNSTILE_SECRET_KEY with VITE_TURNSTILE_SITE_KEY, DISCORD_*)
  Discord: "integrations": { "discord": true } in the configuration; the keys come from the environment or a prompt.
  Stripe via a platform: "payments": { "mode": "platform", "platform": { "url", "installationId" } } in the configuration
  and STRIPE_PLATFORM_SECRET in the environment (or a hidden prompt).`;

const args = parseInstallArgs(process.argv.slice(2));
if (args.help) {
  console.log(HELP);
  process.exit(0);
}
if (args.unknown.length) {
  console.error(`Unknown argument: ${args.unknown.join(' ')}\n${HELP}`);
  process.exit(2);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const interactive = !args.config && Boolean(process.stdin.isTTY);
const ask = createAsk();

let raw = {};
if (args.config) {
  try {
    raw = JSON.parse(readFileSync(resolve(args.config), 'utf8'));
  } catch (e) {
    console.error(`Could not read the configuration ${args.config}: ${e.message}`);
    process.exit(2);
  }
} else if (!interactive) {
  console.error('No --config given and no terminal to ask in.\n' + HELP);
  process.exit(2);
}
if (args.ref) raw.ref = args.ref;
const packs = packChoices(root);
function checkLanguage(code) {
  const problem = code ? unknownLanguage(code, packs) : null;
  if (!problem) return;
  console.error(problem);
  process.exit(2);
}
if (args.lang) {
  // The flag decides over the file's languages
  raw.onlyLanguage = args.lang.toLowerCase();
  delete raw.languages;
}
// Before any question, so that nobody answers them all for a language that does not exist
checkLanguage(raw.onlyLanguage);
if (interactive) raw = await fillConfigInteractively(raw, ask, { availableLanguages: packs });

const { config, errors, warnings } = validateConfig(raw);
if (errors.length) {
  console.error(`The configuration has errors:\n- ${errors.join('\n- ')}`);
  process.exit(2);
}
warnings.push(...onlyLanguageNotes(config, {
  pageLanguages: JSON.parse(readFileSync(resolve(root, 'scripts/setup/system-pages.json'), 'utf8')).pages.map((p) => p.lang),
  legalLanguages: legalLanguages(root),
}));
for (const w of warnings) console.error(`Warning: ${w}`);

const env = { ...process.env };
if (args.dryRun) {
  console.log('Plan (--dry-run, nothing is done):');
  buildPlan(config, { env }).forEach((s, i) => {
    console.log(`${i + 1}. ${s.title}`);
    if (s.description) console.log(`   ${s.description}`);
    for (const d of s.details) console.log(`     - ${d}`);
  });
  process.exit(0);
}

// Platform mode: the secret from the platform is asked for hidden if it is not in the environment.
if (config.payments.mode === 'platform' && !env.STRIPE_PLATFORM_SECRET && process.stdin.isTTY) {
  env.STRIPE_PLATFORM_SECRET = (await ask('The secret from the platform (STRIPE_PLATFORM_SECRET)', { secret: true })).trim();
}
// Missing tokens are asked for hidden whenever there is a terminal, also with --config (setup.command
// writes install.json and relies on this). Without a terminal they must be in the environment.
if (process.stdin.isTTY) {
  for (const [name, q] of [['SUPABASE_ACCESS_TOKEN', 'Supabase access token'], ['VERCEL_TOKEN', 'Vercel token'], ['SUPABASE_DB_PASSWORD', 'Database password (at least 16 characters, letters/digits only)']]) {
    if (!env[name] && (name !== 'VERCEL_TOKEN' || config.vercel.deploy)) env[name] = (await ask(q, { secret: true })).trim();
  }
}

if (config.integrations.discord && process.stdin.isTTY) Object.assign(env, await askDiscordKeys(env, ask, (m) => console.error(m)));

const result = await runInstall({ config, env, deps: realDeps({ cwd: root }) });
if (!result.ok) process.exit(1);
console.log(`\nDone. Supabase project ${result.ctx.ref}${result.ctx.deploymentUrl ? `, Vercel: ${result.ctx.deploymentUrl}` : ''}.\n`);
console.log(manualSteps(config, result).join('\n'));
