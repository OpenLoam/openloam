# Self-hosting OpenLoam

> **Status: early version.** Steps marked **unverified** have not been tested end to end on a fresh installation. See [Known gaps](#known-gaps-and-what-does-not-work-yet).

One installation is one site: one Supabase project plus one Vercel project, for one course creator.

## 1. What you need

- The code: clone the repository, see the [README](../README.md#quick-start-local-development). All commands below are run in that folder.
- A [Supabase](https://supabase.com) project. Choose an EU region if your users are in the EU.
- A [Vercel](https://vercel.com) project (the `/api` functions and `vercel.json` rewrites are Vercel specific). Check Vercel's terms: the free Hobby plan is not for commercial use.
- Node.js 22.12 or later (see `.nvmrc`; `package.json` declares `engines`) and npm, the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started), and optionally Deno (to run the edge function tests).
- A domain name.
- Optional services, see [section 10](#10-optional-integrations): Resend or Brevo (one of them is needed for any email), Stripe, Discord, Cal.com, Cloudflare Turnstile, Bunny Stream.

## Quick install with the setup script (experimental)

> **⚠️ Experimental:** the setup script has completed one real installation (December 2026: macOS, Supabase Free, Vercel Hobby). Other combinations have only been tested against mocks. If anything goes wrong, or you want full control, follow the manual steps in sections 2 to 6 below, which are the fallback. The open questions are listed under [Known gaps](#known-gaps-and-what-does-not-work-yet). The same warning is shown by `npm run setup -- --help`.

`npm run setup` does sections 2 to 6 below in one command: Supabase project, schema, auth settings, edge function configuration and publishing, cron jobs, the start page, the module pages and the legal pages (privacy policy, terms, accessibility statement) in block form (English and Swedish, editable in Admin → Pages; the legal pages use a live template block that follows your settings, so they update themselves when you turn on payments or an integration), the first admin and the Vercel project. The manual sections stay as a fallback and as a reference for what the script does. It works on Supabase Free and needs no Pro feature. Free allows two active projects **per user**, counted across all organizations where you are owner or admin: with two active projects already (for example a production site and an old test), pause or delete one before you start. The script stops with a clear message in that case.

You need Node.js 22.12+, git, the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and, to publish the site, a Vercel token. The Vercel CLI is used through `npx` if it is not installed.

**Easiest, on a Mac:** double-click `setup.command` in the project folder (elsewhere: `bash setup.command`). It checks Node and the Supabase CLI, asks a few questions the first time (site name, project name, your email, the Supabase organization, who runs the site, whether it should be in one language only, and otherwise which languages it has besides English) and saves them in `install.json`, shows the plan and then runs the script, which asks for the tokens and the database password without showing them. It installs the current checkout with the example course, payments turned off and the `<project name>.vercel.app` address. Run it again after an interruption; `teardown.command` deletes the test installation. The first time, macOS may refuse to open a downloaded `.command` file: right-click it and choose Open, or allow it under System Settings -> Privacy & Security.

To choose every setting yourself:

```bash
cp scripts/setup/install.example.json install.json     # edit it; install.json is git-ignored and holds no secrets
export SUPABASE_ACCESS_TOKEN=…     # Supabase -> Account -> Access Tokens
export VERCEL_TOKEN=…              # Vercel -> Account Settings -> Tokens
export SUPABASE_DB_PASSWORD=…      # 16+ letters/digits; save it, you need it for later upgrades
# optional: RESEND_API_KEY (or BREVO_API_KEY and MAIL_PROVIDER=brevo), FROM_EMAIL, STRIPE_SECRET_KEY, TURNSTILE_SECRET_KEY (+ VITE_TURNSTILE_SITE_KEY), DISCORD_* …

npm run setup -- --config install.json --ref v1.0.0 --dry-run   # print the plan, do nothing
npm run setup -- --config install.json --ref v1.0.0
```

- **Release:** `--ref <git tag>` clones exactly that tag into a temporary directory and takes the schema, edge functions and cron files from it. `v1.0.0` above, and `ref` in the example config, stand for a tag that exists. Without `--ref` (and without `ref` in the config) the current checkout is installed, with a warning.
- **One language only:** `--lang sv` (or `"onlyLanguage": "sv"` in the config) installs that language pack and no other, makes it the default language and offers visitors no other. English stays in the code, since missing texts are shown in it, but visitors cannot choose it until you turn it on in Admin → Settings. The ready-made pages are published in that language only; for a language that has none, the built-in pages are shown. The script tells you before it starts what is still in English. The language settings are only written while the site has no admin, so running it again never changes a choice you have made.
- **Interactive:** `npm run setup` without `--config` asks for what is missing (secrets are typed hidden).
- **Re-runnable:** every step checks whether it is done (existing project, `schema_version`, secret digests, existing user and settings) and is skipped, so after an interruption you run the same command again. A new `CRON_SECRET` is generated on each run unless you set one; Vault and the edge function secret are always written together, and the final check compares their fingerprints. Rows in `admin_settings` are only inserted when missing, so your edits in the admin are never overwritten. The one exception is `mail_provider`, which follows `MAIL_PROVIDER` whenever you pass that variable.
- **Secrets** are read from the environment (or hidden prompts), are never printed (only fingerprints) and never go on a command line. The edge function secrets go through a temporary file with mode 600 that is deleted afterwards. The config file may not contain tokens, keys or passwords (the script refuses it). Only public `VITE_*` values go to Vercel, and with Discord turned on also the bot token and the Discord ids, encrypted and without the `VITE_` prefix, so they never reach the browser.
- **First admin:** the account is created without a password, made admin with `make_admin`, and a password-reset mail is sent. On Supabase's default mail sender this can be slow or limited; use "Forgot password" on the site if it does not arrive.
- **Not automated (printed at the end):** DNS for your domain, the email service (Resend or Brevo: account, verified domain and key, see [section 7](#7-email)), the Stripe account and keys. With `STRIPE_SECRET_KEY` set and `"integrations": { "stripeWebhook": true }` the script can create the Stripe webhook and store its signing secret (Stripe only shows it at creation). It accepts a restricted key (`rk_test_…`/`rk_live_…`, recommended, see [Stripe: use a restricted key](#stripe-use-a-restricted-key)) or a full secret key (`sk_…`, which gives a warning); other formats (`pk_…`, `whsec_…`) are rejected and the Stripe step is skipped. Supabase Free has no daily backups: see [section 9](#9-backups).
- **Discord:** create an app with a bot in the [Discord Developer Portal](https://discord.com/developers/applications) and set `"integrations": { "discord": true }`. The script reads `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `DISCORD_GUILD_ID` (the server id) from the environment, or asks for them without showing the secrets, and checks their form. It saves them as edge function secrets, saves the bot token and the server id in Vercel too, for the site's own server functions, and adds the Discord cron job. Three ids are optional and only read from the environment: `DISCORD_MEMBER_ROLE_ID` (the role a member gets when linking a Discord account), `DISCORD_FORUM_CHANNEL_ID` (blog posts and newsletters) and `DISCORD_VOICE_CHANNEL_ID` (events). The script names the ones that are missing. At the end it prints the redirect address to add in the portal and the link that invites the bot with the right permissions.
- **Check:** at the end it runs the checks of [Verifying an installation](#verifying-an-installation) plus the cron and Vault checks.

**Tearing down a test installation:** `npm run setup:teardown -- --config install.json --dry-run` lists what would be deleted. Without `--dry-run` it deletes the Supabase project and the Vercel project named in the config after you type the Supabase project name (or pass `--confirm <name>`). This cannot be undone.

Open points: the Management API's field names and the Auth settings that can be changed may differ by plan or version. `supabase db push` needs a network path to the database (on Free the direct host is IPv6 only; the CLI uses the pooler when the project is linked). "Leaked password protection" is a Pro feature and is not set. If Supabase refuses the password rules or the security emails, the script prints a warning and goes on: set them by hand as in [Auth settings](#auth-settings-dashboard-not-sql).

## 2. Supabase project and database

1. Create the project in the Supabase dashboard and note the project reference, the project URL, the anon key and the service role key (Project Settings -> API). The service role key is private; never put it in a `VITE_*` variable.
2. Link it and apply the schema:

   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   supabase db push --include-seed
   ```

   `supabase/migrations/20261121100000_init.sql` is the base schema: tables, RLS policies, grants, functions, the extensions `pgcrypto`, `uuid-ossp`, `pg_net` and `pg_cron`, the trigger that creates a profile for each new user, the `media` Storage bucket and two cron jobs. Later migrations in the same folder are applied after it and add two more. `--include-seed` adds `supabase/seed.sql`: a published free example course, an example block page (`/en/page/example`), both in English, and a theme (a theme you have already saved is not overwritten). Use the flag only on a new, empty project and only the first time, delete the example course and page before launch, and never run it against an existing production database. Leave it out if you do not want the examples.
3. Run `supabase/security_audit.sql` in the SQL Editor after any schema change and check Dashboard -> Advisors -> Security Advisor.

### Auth settings (dashboard, not SQL)

Set the Auth Site URL and redirect URLs to your site's domain (password reset links depend on it). For CAPTCHA see [Turnstile](#10-optional-integrations).

`npm run setup` turns on the first three of these. On a site installed by hand, or before the script did this, set them yourself:

| Setting | Choose | Where in the dashboard |
|---|---|---|
| Email confirmation | On | Authentication -> Sign In / Providers -> Email |
| Password rules | At least 8 characters, **Letters and digits**. The site's own forms ask for the same. | Same place |
| Security emails | On for **Password changed**, **Email address changed**, and **Verification method added** and **removed** | Authentication -> Email Templates, under the security notifications |
| Leaked password protection | On, if you have Supabase Pro | Authentication -> Sign In / Providers -> Email |
| Email OTP expiry | 3600 s or less | Same place |
| Rate limits | Sensible for your number of participants | Authentication -> Rate Limits |

Also turn on MFA for your own Supabase account and enforce SSL for the database.

**Stricter password rules on a site that is already running:** people with a weaker password can still log in with it. The rule applies the next time they choose one.

**Security emails** tell the owner of an account that something important was changed, so that they can react if it was not them. Two things to know:

- Supabase's built-in email service only sends to members of your Supabase organization. Participants get these emails, like the other login emails, only when you have set up [your own email service for Supabase Auth](#7-email) (custom SMTP).
- The texts are Supabase's own, in English. You can change them under Authentication -> Email Templates. On Supabase Free, projects created on or after 3 June 2026 need custom SMTP for that too.

When you run the script again it turns the security emails back on if you have turned them off. It never weakens a stricter password rule.

### Two-step login for admins and instructors

Admins and instructors can turn on two-step login under **My profile**: after the password they enter a code from an authenticator app. It uses Supabase's TOTP factors, which are on by default in hosted projects (**Authentication -> Sign In / Providers -> Multi-Factor**) and work on Supabase Free. Under **Admin -> Settings -> Two-step login** you choose for each role whether it is off, optional or required. The default is optional for admins and instructors and off for participants. You can only require it of a role you have yourself after logging in with a code.

Ask everyone who turns it on, and yourself first, to add a second authenticator on another device. There are no recovery codes.

**Somebody has lost their authenticator.** Make sure that it really is them, and not someone who has their password. Then choose **Reset** next to their name in the same place. They are logged out everywhere, get an email about it, and log in with only the password until they have set it up again.

**The only admin has lost theirs.** Nobody else can reset it on the site. Run this in the SQL Editor with your address, then log in and set it up again:

```sql
DELETE FROM auth.mfa_factors
WHERE user_id = (SELECT id FROM auth.users WHERE email = 'name@example.com');
```

### Auth email templates (links on your own domain)

Supabase's default mails link to `<project-ref>.supabase.co/auth/v1/verify?token=...` while the sender is your own domain. Corporate mail filters (for example Microsoft 365) often treat that mismatch as phishing, and link scanners can "click" the link and use up the one-time token. The templates in `supabase/templates/` link to your own site instead: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>&next=<path>`. The page asks the visitor to press a button before the token is verified, so scanners cannot consume it.

1. Set **Authentication -> URL Configuration -> Site URL** to your public site URL (no trailing slash). The links are built from it. Keep your redirect URLs there too.
2. In **Authentication -> Email Templates** paste the HTML (and set the subject) for each template:

   | Dashboard template | File | `type` |
   |---|---|---|
   | Confirm sign up | `supabase/templates/confirmation.html` | `signup` |
   | Reset password | `supabase/templates/recovery.html` | `recovery` |
   | Change email address | `supabase/templates/email_change.html` | `email_change` |
   | Magic link | `supabase/templates/magic_link.html` | `magiclink` |
   | Invite user | `supabase/templates/invite.html` | `invite` |

3. The templates say the link is valid for 1 hour. Auth's **Email OTP expiry** (Authentication -> Providers -> Email, 3600 s, keep it at one hour or less) decides the real lifetime; if you change it, change the sentence in the templates to match.
4. With the Supabase CLI (local development or self-hosted config) `supabase/config.toml` already references the files under `[auth.email.template.*]`. The cloud dashboard cannot read them, so pasting is manual.
5. **Language:** Supabase has one template per mail type, so each template contains both Swedish and English and picks one from the user's metadata: `"sv"` or no value at all gives Swedish, every other language gives English. The sign-up form stores `preferred_language` in the user metadata (part of the default-language setting). Users created before that only have the language in `profiles`, so their mails stay Swedish. The subject lines are bilingual ("Svenska / English"), because a language condition in the subject did not pick the language reliably in a local test.

The route `/auth/confirm` is open also when the site is locked. It accepts only the types above; `next` must be an internal path, otherwise the default is used (`/app` for sign up, `/nytt-losenord` for password reset).

### Storage

The `media` bucket (public, so image URLs work without a policy; an admin can list, upload and delete everything, an instructor only in their own folder) is created by the base schema. No other bucket is needed. Do not put paid course material there: the URLs are public.

Images are stripped of metadata (EXIF including GPS position, XMP, IPTC, PNG text chunks) in the browser before upload, losslessly and keeping the orientation (JPEG, PNG, WebP; GIF is left as is). AVIF, HEIC, TIFF and BMP are first re-encoded in the browser to JPEG (WebP if the image has transparency), with the rotation applied to the pixels; if the browser cannot decode the format (HEIC in Chrome/Firefox), the upload is refused with an error asking for JPEG, PNG or WebP. Other file types are not cleaned: PDF and Office documents can carry author names and similar metadata, which would be a possible follow-up. Images uploaded before this change are not touched, and uploads made directly against the Storage API bypass the cleaning.

### Cron jobs

The migrations schedule five SQL-only jobs: `process-campaign-lifecycle` and `process-scheduled-blog-posts` (every minute), and the nightly cleanups `stripe-events-prune`, `freebie-claim-attempts-prune` and `event-confirmation-sends-prune`. The jobs that call edge functions need your project URL and a shared value, so they are set up in a second step from files in the repository. Both values live in Vault, never in the job command or in the repository.

| Job | Function | Schedule (UTC) | Notes |
|---|---|---|---|
| `drip-reminder-hourly` | `drip-reminder` | `0 * * * *` | Reminders about drip-scheduled modules that unlock. |
| `inactivity-reminder-daily` | `inactivity-reminder` | `0 8 * * *` | Once a day. Schedule it only once: two jobs for the same function send duplicate emails. |
| `send-event-reminder` | `send-event-reminder` | `*/15 * * * *` | Sends the 24 h reminder (window 23-25 h before start) and the 1 h reminder (window 50-70 min). The 1 h window is 20 minutes wide, so the job must run at least every 20 minutes. `event_reminder_sent` prevents duplicates. |
| `retention-purge-daily` | `retention-purge` | `30 3 * * *` | Data retention: deletes leads without activity (default 24 months) and mail/reminder logs (`sent_emails`, `drip_reminder_sent`, `event_reminder_sent`; default 12 months; `inactivity_reminder_sent` is kept because it limits each person to one inactivity reminder per course) and strips everything but the block (email address and time) from unsubscribed leads. The periods are set in Admin -> Settings (`admin_settings.retention`). It also deletes event sign-ups 12 months after the event and service bookings 3 years after the booked time (fixed periods). A single event that was moved later counts from its current date, so an old event that is reused with a new date keeps its old sign-ups too. A booking without a time counts from the request, or from a later purchase of the same service by the same person; one with neither date is kept. Sign-ups that belong to a purchase are kept. The response lists the number of rows per table, including what was kept (`event_signups_kept_as_purchase`, `event_signups_kept_moved_event`, `service_bookings_without_date`). **Purchase records** (`payments`, `service_purchases`, `enrollment_invoices`, sign-ups that belong to a purchase, `instructor_statements`, `instructor_fees`) are only deleted when an admin has switched it on under Admin -> Settings -> Old purchase records (`admin_settings.purchase_retention`, 7 years or more after the end of the calendar year); a missing or broken setting deletes nothing. The count there can also be read in the SQL Editor with `SELECT * FROM public._purchase_purge_counts(7);`. Nights that deleted something are listed in `purchase_purge_log`. When you upgrade an existing site, run `supabase/retention_preview.sql` (read-only) before the migration `20261225140000` to see how many rows are due for deletion. Each run takes at most 10,000 rows per table; the rest go the following nights. |
| `email-automations-hourly` | `email-automations` | `10 * * * *` | Automatic emails (Admin -> Mailings). Sends nothing until an admin switches a rule on. |
| `send-scheduled-emails` | `send-scheduled-emails` | `*/5 * * * *` | Sends scheduled mailings (Admin -> Mailings) and campaign emails whose time has come. Nothing more than six hours late is sent. |
| `check-discord-comments` | `check-discord-comments` | `0 * * * *` | Only if you use Discord (`cron-discord.sql`). |

All seven use `CRON_SECRET` as bearer, and every call sets `timeout_milliseconds := 30000`: the default in `net.http_post` is 5,000 ms, which aborts functions that send email or call Discord before they finish (`Timeout of 5000 ms reached`).

**On a new installation**, once the schema is applied (section 2) and with `psql` installed:

```bash
export SUPABASE_DB_URL='postgresql://…'                      # session pooler or direct connection
export PROJECT_URL='https://<your-project-ref>.supabase.co'
export CRON_SECRET="$(openssl rand -hex 32 | tr -d '\n')"    # no trailing newline; save it in your password manager first

bash scripts/setup/set-cron-secrets.sh                                           # 1. writes Vault: cron_secret, project_url
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/setup/cron.sql             # 2. the six jobs
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/setup/cron-discord.sql     # 3. only with Discord
```

Set the same value as the `CRON_SECRET` edge function secret (Dashboard -> Edge Functions -> Secrets, or the CLI). If the two differ (a stray newline is enough), the functions answer 401. The scripts are idempotent: run them again and jobs with the same name are replaced, nothing is duplicated. `set-cron-secrets.sh` prints only the length and a fingerprint, never the value, and passes the values to `psql` on stdin. `cron.sql` and `cron-discord.sql` can also be pasted into the SQL Editor. Run `node scripts/setup/verify-install.mjs` afterwards (see [Verifying an installation](#verifying-an-installation)).

**If the project already has these jobs**, `cron.sql` replaces the ones with the same name. For jobs under other names, or with the secret in plain text: list them with `SELECT jobname, schedule FROM cron.job;` (do not select `command` when sharing the output), and replace them one at a time with the `cron.schedule(...)` call from `cron.sql`. `verify-install.mjs` with `SUPABASE_DB_URL` flags any job that has a key in clear text.

**Jobs outside the database.** If you call the functions from an external scheduler, those jobs show up neither in `cron.job` nor in the repository. Do not schedule the same function in both places, or reminders are triggered twice, and remember them when you rotate `CRON_SECRET`.

**Check that the two values match without showing them.** Run in the SQL Editor:

```sql
SELECT length(decrypted_secret) AS length,
       left(encode(extensions.digest(decrypted_secret, 'sha256'), 'hex'), 12) AS fingerprint
FROM vault.decrypted_secrets WHERE name = 'cron_secret';
```

Compare with the Digest in `supabase secrets list --project-ref <ref>` or in Dashboard -> Edge Functions -> Secrets. The Digest is a SHA-256 hash of the value (checked 2026-11-28), so the first 12 characters should match. If they differ, the two values are not the same, usually because of a trailing newline.

**Troubleshooting.** `net._http_response` shows the status code and response of recent calls:

```sql
SELECT id, status_code, content, error_msg, created
FROM net._http_response ORDER BY created DESC LIMIT 10;
```

- `401` with `Ej behörig.` = wrong secret (Vault and `CRON_SECRET` differ).
- `Timeout of 5000 ms reached` = `timeout_milliseconds` is missing or too short.

The SQL Editor only shows the result of the *last* statement when several are run at once; run the check queries one at a time.

**Rotating `CRON_SECRET`:** update both places (the edge function secret and the Vault entry, e.g. `SELECT vault.update_secret((SELECT id FROM vault.secrets WHERE name = 'cron_secret'), '<new value>');`). No redeploy is needed: an unchanged function is skipped ("No change found"), and new instances read the new value.

### Verifying an installation

`scripts/setup/verify-install.mjs` checks a new or existing installation. It is read-only: it never writes to the database or to disk. It reuses the checks of the nightly health check (`scripts/health/lib.mjs`).

```bash
SITE_URL=https://your-site.example \
SUPABASE_URL=https://<ref>.supabase.co \
SUPABASE_ANON_KEY=<anon key> \
SUPABASE_DB_URL=postgresql://… \
CRON_SECRET=… \
node scripts/setup/verify-install.mjs [--discord] [--no-db]
```

`SUPABASE_DB_URL` and `CRON_SECRET` are optional (they add the database checks and the fingerprint comparison). The script checks that the site answers, that every edge function starts (a CORS `OPTIONS` request gives no 5xx), that the anon key cannot read any private table (the public ones are listed in `scripts/health/public-tables.txt`) or see a secret-looking key in `admin_settings`, and that `admin_settings.schema_version` equals the newest migration in the repository. With `SUPABASE_DB_URL` (read-only session) it also checks that the cron jobs from `cron.sql` exist with the right schedule and are active, that Vault has `cron_secret` and `project_url`, that no job has a key in clear text, and it warns about recent 401 or timeout answers in `net._http_response`. `--discord` also requires `check-discord-comments`; `--no-db` skips the database checks. Exit code 0 means all green (warnings allowed).

## 2b. Default language

New installations show the site in **English** to visitors who have not chosen a language. The other installed languages are in the language switcher. Change it in **Admin -> Settings -> Default language** (`admin_settings.default_language`, a language code such as `en` or `sv`; a missing or broken value means English). Every public page has its language first in the address (`/en/courses`, `/sv/courses`), and the address always decides. `/` sends the visitor on to their language: the one of the page they came from in the same tab, then their own choice (cookie `lang`), then the browser language if the site offers it, then the default language. The signed-in pages, the login and password pages and the unsubscribe pages have no language in the address; there the language saved on the profile comes first. Addresses without a language from before this (`/kurser`, `/courses`) redirect permanently. Missing translation keys fall back to English. The migration `20261209130000_default_language.sql` sets the value to `sv` only when the row is missing and the `courses` table already has rows (an existing installation); otherwise `en`. Emails follow the recipient's saved language, otherwise the default language.

Also set the Vercel variable `VITE_DEFAULT_LANGUAGE` (default `en`) to the same value. It sets the static `<html lang>` that crawlers and link previews see, and the language of a first visit before the setting has been loaded.

A blog post has the language it is written in first in its address (`/en/blog/my-post`), also in RSS, link previews and the sitemap. A post, course or page in a language that you have turned off gets the default language's address instead.

### Installing and removing languages

English is always included. Other languages are packs in `language-packs/`; `languages.json` lists the ones the site has. A new copy of the code has English only. Swedish, French, Spanish and German are ready to add; no native speaker has read the French, Spanish and German ones yet.

```bash
npm run lang:list
npm run lang:add sv
npm run lang:remove sv
```

Commit the changed files, then deploy the site **and** the edge functions. Removing a language takes away its interface texts, emails and help pages; courses and pages written in it stay. The legal texts are built in, in Swedish and English; other languages show the English version unless the pack has its own (see `language-packs/README.md`).

With the setup script: `"languages": ["sv"]` in the config file (`[]` = English only), or answer the question. Without `ref` the script changes these files in your own checkout; commit them if you deploy from git later. How to translate: [`language-packs/README.md`](../language-packs/README.md).

## 3. Tax profile (do this early)

Prices, checkout and price display read one **tax profile** per installation instead of a hard-coded Swedish VAT. The default is the Swedish behaviour (country SE, VAT 25 %, prices include tax, seller registered), so a Swedish install needs no action. Anywhere else, set it before you create any paid course or service, in **Admin -> Payments -> Payment settings** (the Payments tab is shown while the payments module is on):

- the seller's country, the tax name per language (moms, VAT, IVA, sales tax) and the standard rate (e.g. 25, 13, 0);
- whether prices are entered including or excluding tax;
- whether the seller is tax registered. Off, or a rate of 0, means no tax is added or shown.

It is stored as JSON in `admin_settings.tax_profile` (`v: 1`; a missing or broken value falls back to the Swedish default). This is a single standard rate, not a tax engine: no reverse charge and no rate per buyer country. Checkout asks Stripe to calculate tax (`automatic_tax`, i.e. Stripe Tax) whenever tax applies. The default mode, **prices including tax**, always gives the right total: the price is the total. The mode **prices excluding tax** requires Stripe Tax to be configured with registrations on your Stripe account; Stripe then calculates the tax itself and the profile's rate is only used for displaying prices. Broader Stripe Tax support is not built.

There are two modes for the checkout, chosen with the checkbox **Let Stripe Tax calculate the tax at checkout** (`useStripeTax` in the profile, default **on**, so existing installs behave as before):

- **On (Stripe Tax).** Checkout sends `automatic_tax` and `tax_behavior`. Stripe Tax must be enabled on your Stripe account (Stripe Dashboard -> Tax). Stripe Tax Basic costs 0.5 % per transaction with Checkout (checked 2026-11-29), on top of Stripe's regular fees. Prices including tax need no registrations to give the right total; prices excluding tax need tax registrations for your country in Stripe Tax.
- **Off.** No `automatic_tax` and no `tax_behavior` are sent. The price is charged exactly as stated and the rate is only used to display prices and receipts. Use this if you do not want Stripe Tax (for example to avoid the 0.5 % fee) and enter prices including tax. The combination Stripe Tax off + prices excluding tax (while tax applies) is **blocked**: the admin page refuses to save it, and a stored profile with it is read as Stripe Tax on, because the customer would otherwise see net price plus tax but be charged only the net price. If no tax should be charged, mark the seller as not registered or set the rate to 0.

**Not verified (open question):** what Stripe does with `automatic_tax.enabled = true` when Stripe Tax has not been activated on the account (error, or silently no tax). It has not been tested against a Stripe test account, so do not rely on either outcome; activate Stripe Tax before leaving the mode on.

## 4. First admin user

There is no admin at first. Admin rights live in `profiles.is_admin`, and a trigger (`prevent_self_role_escalation`) stops logged-in users from granting it to themselves, so it cannot be set from the website or the REST API.

1. Open your site and register an account normally (confirm the email if confirmation is on).
2. Make the account admin with the helper function `public.make_admin(email)`. Only `service_role` and `postgres` may call it, so it works in the Supabase SQL Editor but not for visitors:

   ```sql
   SELECT public.make_admin('you@example.com');
   ```

   From a terminal with the CLI linked: `bash scripts/make-admin.sh you@example.com --remote` (omit `--remote` against a local stack). It fails with a "no profile" error (error code `P0002`; the message is currently in Swedish: "Ingen profil med e-post …") if the account has not been registered yet.
3. Reload the site. The admin panel is at `/admin`.
4. In **Admin -> Settings**, enter the site URL, contact details and which modules you want.

### Instructors (optional)

Besides admins, you can give selected people the **instructor** role. An instructor can create and edit course content, see the participants of the courses they are connected to, read the reviews of those courses, add participants to them, email their participants and create or sync their Discord channels. They cannot change prices, and have no access to payments, newsletters and campaigns, site settings or other people's courses. The role has two parts and both are needed: the flag `profiles.is_instructor`, and a row in `course_instructors` per course (several instructors can share a course). Only an admin can grant either; a user can never set it on their own account (the same trigger as for `is_admin` stops it).

In the admin: turn on **Team mode** under Admin -> Settings, tick **Instructor** for the person under Admin -> Users, and link them to a course under Admin -> Courses. Turning team mode off only hides these controls; it does not withdraw the role.

You can also do it in the Supabase SQL Editor. The helper `public.set_instructor(user, true/false)` checks that the *caller* is a logged-in admin, so it does **not** work in the SQL Editor (no logged-in user there, it answers `Unauthorized`). Update the column directly instead:

```sql
-- grant the role (the person must have registered first)
UPDATE public.profiles SET is_instructor = true WHERE email = 'teacher@example.com';

-- connect them to a course
INSERT INTO public.course_instructors (course_id, user_id)
SELECT '<course uuid>', id FROM public.profiles WHERE email = 'teacher@example.com';

-- withdraw the role (their course links stay, but they lose all access to those courses
-- until the role is given back)
UPDATE public.profiles SET is_instructor = false WHERE email = 'teacher@example.com';
```

A course an instructor creates themselves is connected to them automatically, and starts unpublished and free (price, free flag and Discord fields are admin only). If an instructor deletes their account, only the link row disappears; the courses stay. Admins keep sole access to everything else.

An instructor can turn on a public page about themselves (Admin -> Instructor pages). It is off by default, shows only what the instructor writes there plus their published and listed courses, and disappears when the role or the account is removed.

## 5. Edge functions and their configuration

Deploy all functions (the workflow `.github/workflows/deploy-edge-functions.yml` does the same on a push to `main` that changes them; it needs the GitHub secrets `SUPABASE_PROJECT_ID` and `SUPABASE_ACCESS_TOKEN`):

```bash
supabase functions deploy --project-ref <ref> --yes
```

Gateway JWT verification is set per function in `supabase/config.toml` (`[functions.<name>] verify_jwt = false`), and the CLI reads it on deploy. It is off for the functions that are not called with a Supabase JWT and check the caller themselves: `stripe-webhook`, `stripe-connect-webhook` and `cal-webhook` (signature), the seven cron functions (`CRON_SECRET` as bearer), `discord-link` and `stripe-connect` (signed OAuth state, otherwise the user's session), `confirm-newsletter` (the token in the link), `design-mcp` (a personal key) and several functions that verify the user's session themselves. All other functions keep gateway verification on.

### Secrets

Set with `supabase secrets set NAME=value --project-ref <ref>` or in Dashboard -> Edge Functions -> Secrets. `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.

| Name | Needed for |
|---|---|
| `SITE_URL` | **Required for email** unless `admin_settings.site_url` is set (Admin -> Settings). Without it, mail functions refuse to send rather than link to the wrong domain. |
| `RESEND_API_KEY` | All email (welcome, receipts, reminders, newsletters, campaigns) when Resend is used. |
| `BREVO_API_KEY` | The same email when Brevo is used. Requires `MAIL_PROVIDER=brevo`. |
| `DEMO_MODE` | Optional. `true` stops all outgoing email (logged instead) and is meant only for a demo site's own project; pair it with `VITE_DEMO_MODE=true` on Vercel (banner and `noindex`). Never set it on a real installation. |
| `MAIL_PROVIDER` | Optional: `resend` (the default) or `brevo`. Any other value makes every send fail. |
| `FROM_EMAIL`, `SENDER_NAME`, `SITE_NAME`, `OWNER_NAME`, `LOGO_URL`, `CONTACT_EMAIL`, `BOOKING_URL` | Optional fallbacks for email branding; values saved in the admin win. |
| `STRIPE_SECRET_KEY` (preferably a restricted `rk_…` key, see [section 10](#stripe-use-a-restricted-key)), `STRIPE_WEBHOOK_SECRET` | Paid courses, services and events (`create-*-checkout-session`, `create-refund`, `stripe-webhook`). |
| `STRIPE_PLATFORM_URL`, `STRIPE_PLATFORM_INSTALLATION_ID`, `STRIPE_PLATFORM_SECRET` (+ `_NEXT` during rotation) | Only for payments via a platform (Stripe Connect), see [section 10](#stripe-own-keys-or-via-a-platform). |
| `CRON_SECRET` | `drip-reminder`, `inactivity-reminder`, `send-event-reminder`, `retention-purge`, `email-automations`, `send-scheduled-emails`, `check-discord-comments`. Without it those calls are rejected. Store the same value in Vault as `cron_secret` (see [Cron jobs](#cron-jobs)). |
| `CAL_WEBHOOK_SECRET` | `cal-webhook`. |
| `OPEN_BADGES_PRIVATE_KEY`, `OPEN_BADGES_OLD_PUBLIC_KEYS` | Optional: course certificates as digital badges (`open-badges`), see [Open Badges](#open-badges). |
| `TURNSTILE_SECRET_KEY` | Optional: CAPTCHA on the campaign freebie form, see [section 10](#10-optional-integrations). |
| `BLOG_IMAGE_FETCH` | Optional: `on` lets an admin fetch missing images from the old site when importing a WordPress blog. Off by default. |
| `DISCORD_BOT_TOKEN` | Discord functions and event notifications. |
| `DISCORD_GUILD_ID` | Discord server ID. Can instead be saved in Admin -> Connections (`admin_settings.discord_guild_id`). |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | `discord-link` (users connect their Discord account via OAuth, scope `identify`). |
| `DISCORD_MEMBER_ROLE_ID` | Optional: the member role id (same value as the Vercel variable). Lets account deletion remove the member role; without it only module roles are removed, and `discord-check` leaves the member role out. |
| `DISCORD_INVITE_URL`, `DISCORD_VOICE_URL` | Optional: invite link in event emails and fallback link for events without a location. |
| `DISCORD_BOT_NAME` | Optional display name for the bot in emails. |

Functions: `admin-notify`, `blog-import-fetch-image`, `cal-webhook`, `check-discord-comments`, `claim-campaign-freebie`, `confirm-newsletter`, `create-checkout-session`, `create-event-checkout-session`, `create-instructor-statement`, `create-invoice-order`, `create-refund`, `create-service-checkout-session`, `delete-account`, `design-mcp`, `discord-assign-module-role`, `discord-check`, `discord-create-structure`, `discord-link`, `discord-remove-enrollment-role`, `discord-sync-structure`, `drip-reminder`, `email-automations`, `enroll-participants`, `inactivity-reminder`, `open-badges`, `retention-purge`, `save-reflection`, `send-campaign-email`, `send-email`, `send-event-confirmation`, `send-event-reminder`, `send-participant-email`, `send-scheduled-emails`, `send-welcome-email`, `site-mcp`, `stripe-connect`, `stripe-connect-webhook`, `stripe-webhook`, `unsubscribe`.

## 6. Vercel and environment variables

1. Import the repository into Vercel. Framework preset: Vite. Build command `npm run build`, output `dist`. `vercel.json` handles SPA rewrites and security headers.
2. Set environment variables for **Production**. `.env.example` documents every variable. The essentials:

   | Variable | Notes |
   |---|---|
   | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Required. The anon key is public by design; protection comes from RLS. Also read server-side by `/api`, so set them for Production, not only for the build. |
   | `VITE_SITE_URL`, `VITE_SITE_NAME`, `VITE_SITE_DOMAIN` | Titles, canonical links, Open Graph and RSS. They also fill the meta tags in `index.html` and the sitemap address in `robots.txt` at build time. |
   | `VITE_OWNER_NAME`, `VITE_CONTACT_EMAIL` (optional: phone, organisation number, address, social links) | Footer and legal pages. |
   | `VITE_OG_IMAGE_URL`, `VITE_LOGO_URL`, `VITE_FAVICON_URL`, `VITE_SITE_TAGLINE` | Optional branding. Without a logo the site name is shown as a wordmark; the default share image and favicon are neutral (`public/og-default.png`, `public/favicon.svg`). Logo and favicon can also be set in Admin -> Design. |
   | `VITE_SOURCE_URL` | Optional. Target of the "Powered by OpenLoam" link in the footer. |
   | `VITE_BOOKING_URL`, `VITE_CAL_EMBED_URL`, `VITE_CAL_ORIGIN` | Optional Cal.com. |
   | `VITE_HELP_BASE_URL`, `VITE_SUPPORT_EMAIL` | Optional. Base URL (https) of the shared help site for the "?" per admin tab, and the address for the "Contact support" link. Unset = nothing is shown. |
   | `VITE_GA_ID` | Optional Google Analytics, loaded only after cookie consent. Empty means no analytics and no cookie banner. |
   | `VITE_TURNSTILE_SITE_KEY` | Optional CAPTCHA. |
   | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL`, `VITE_DISCORD_GUILD_ID`, `VITE_DISCORD_BOT_NAME` | Optional Discord links in the UI. |
   | `VITE_FEED_DESCRIPTION` | Optional RSS description. |
   | `VITE_DEMO_MODE` | Optional. `true` shows a demo banner and adds `noindex` (meta tag, and `X-Robots-Tag` from `/api/og` and `/api/rss`); there is no sitemap. Only for a demo site; unset means no change. |

   Server-side variables for the `/api` Discord functions (never give them a `VITE_` prefix): `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `DISCORD_FORUM_CHANNEL_ID`, `DISCORD_VOICE_CHANNEL_ID`, `DISCORD_MEMBER_ROLE_ID`, `INTERNAL_API_SECRET`.
3. Add your domain in Vercel and point DNS at it.
4. Optional: submit `https://<your domain>/sitemap.xml` in Google Search Console and Bing Webmaster Tools. The sitemap uses the **Website URL** under Admin -> Settings, otherwise `VITE_SITE_URL`; keep the two the same.

### Releasing from a tag (optional)

Instead of following `main`, you can run a released tag. The workflow
`.github/workflows/release-deploy.yml` (run manually, input `tag`) checks that
the tag is on `main`, runs the Deno tests, publishes the edge functions from the
tag's commit and moves the `release` branch to it. In Vercel, set Settings ->
Git -> Production Branch to `release`; `main` then only gets preview builds.
Rolling back means running the workflow with an older tag and `allow_rollback`
ticked. Required secrets: `SUPABASE_PROJECT_ID` and `SUPABASE_ACCESS_TOKEN`, plus
`RELEASE_PUSH_TOKEN` (needed whenever workflow files differ between tags, in
practice almost always). Turn off the deploy from `main` so the two do not
disagree.
Details: [releasing.md](releasing.md#deploying-a-release). Migrations are still
applied by you with `supabase db push`.

## 7. Email

All mail goes through one email service, Resend (the default) or Brevo. Create an account, verify your sending domain with the DNS records the service shows, create an API key and set these edge function secrets (section 5):

| | Resend | Brevo |
|---|---|---|
| Secrets | `RESEND_API_KEY` | `BREVO_API_KEY` and `MAIL_PROVIDER=brevo` |
| Free plan, mails per day | 100 | 300 |

Also set `SITE_URL` and `FROM_EMAIL` (or the sender settings in the admin). The daily limit covers all mail together, so any campaign to more recipients will hit it. Without a key, mail functions answer 503 `integration_not_configured`; the rest of the site keeps working (a signup or lead is still saved).

**Tell the site which service you use.** The browser cannot read the secrets, so the admin takes the name from `admin_settings.mail_provider` (`resend` or `brevo`; missing or invalid means `resend`). The setup script writes it when `MAIL_PROVIDER` is set. Otherwise choose it in Admin -> Connections -> **Integrations**. The built-in privacy page also names the service you choose here. The choice is only information: it does not switch service.

**Supabase Auth's own mail** (email confirmation, password reset, security emails) does not go through these functions. Supabase's built-in service only sends to members of your Supabase organization, so set up custom SMTP before participants sign up. You can send it through Brevo's SMTP relay (`smtp-relay.brevo.com`, port 587) with the custom SMTP settings under Authentication in the Supabase dashboard. It then shares Brevo's daily limit with all other mail.

**Known gaps with Brevo:**

- The Brevo adapter is tested against mocks only, not with a real account. In particular, it is not verified that the unsubscribe header (`List-Unsubscribe`) in newsletters and campaigns reaches the recipient unchanged. Test this before a real mailing.

## 8. Upgrading

**Get told about new versions.** Nothing warns you automatically: OpenLoam does not contact your site and does not send information about it anywhere. On GitHub, choose **Watch -> Custom** in the repository and tick **Releases**. Security fixes are always a release. A fix only helps you once you have upgraded and applied its migrations.

- **Code:** pull the new version, redeploy Vercel (automatic if connected to Git) and redeploy the edge functions (the commands in section 5).
- **Languages:** if `languages.json` or a `*.generated.ts` file conflicts, keep your own `languages.json` and run `npm run lang:generate`; it rebuilds the others.
- **Database:** new migrations are plain files in `supabase/migrations/` named `YYYYMMDDHHMMSS_description.sql`. Apply with `supabase db push`. Each migration writes its timestamp to `admin_settings.schema_version`, so you can compare the database with the repository. Read new migrations before applying them and take a backup first (Supabase Pro has daily backups; the free plan has none, so make your own `supabase db dump`).
- Never run `supabase db push` against a database whose migration history does not match the repository.

### Upgrading and rolling back

Full rules for maintainers are in [releasing.md](releasing.md#upgrading-and-rolling-back). In short:

- **Before:** take a backup (a `supabase db dump` plus a copy of the Storage buckets, or Point-in-Time Recovery if your plan has it) and read the `### Breaking` parts of the changelog between your version and the new one. Write down the tag you run now.
- **Migrations follow expand/contract:** new columns and tables are added in one release, and what is removed goes in a later release. So you can roll the frontend and edge functions back one version without rolling back the database. You can skip releases when upgrading, but read the Breaking section of every release you skip and apply any manual steps in order. Roll back at most one release.
- **Frontend:** promote an earlier Vercel deployment, or point your release branch at the previous tag if you deploy from one.
- **Edge functions:** check out the previous tag and deploy the functions again (section 5).
- **Database:** fix forward with a new migration if you can. Restore from backup only as a last resort: everything written since the backup is lost (signups, enrollments, progress, settings), and payments made at Stripe in that time must be reconciled by hand.

### Updating an existing installation: meeting links

Two migrations hide the meeting and booking links from the public. Run them **with the deploy in between**, otherwise events, services and courses don't load until the new version is live:

1. Run `20261225120000_meeting_links.sql`. The old version of the site works as before.
2. Deploy the new version of the site and the edge functions, and check that it is live.
3. Run `20261225120100_hide_meeting_links.sql`. Tabs that were open before the deploy need to be reloaded.

To go back to the older version of the site afterwards, first run `GRANT SELECT ON public.events, public.services, public.courses TO anon, authenticated;`. The links are then public again.

A new installation runs all migrations first and needs none of this.

## 9. Backups

The free Supabase plan has no backups and pauses projects after a week of inactivity. The project does not include a backup job, so set up your own. A complete backup has two parts:

- **The database**, including the user accounts. With the project linked (section 2):

  ```bash
  supabase db dump -f roles.sql --role-only
  supabase db dump -f schema.sql
  supabase db dump -f data.sql --use-copy --data-only
  ```

- **The files in Storage.** They are not part of the dump. Copy the `media` bucket, for example with `rclone` against Supabase's S3-compatible endpoint (Project Settings -> Storage).

Run it on a schedule, keep the copies encrypted and outside Supabase (they contain personal data), and test a restore into an empty project before you need one. Edge function secrets and Vercel variables are in neither part: keep them in a password manager.

## 10. Optional integrations

None of these is required. Admin -> Connections has an **Integrations** card showing what is configured. Keys such as those for Stripe and email cannot be read by the browser, so they show as "checked on the server". Modules that depend on an integration are marked "Requires configuration" but are never switched off automatically.

| Integration | What it enables | Without it |
|---|---|---|
| **Resend** or **Brevo** | All outgoing email, see [section 7](#7-email) | Mail functions return 503 `integration_not_configured`; the rest of the site works. |
| **Stripe** | Paid courses, services, events, coupons, refunds | Free courses and events and booking requests still work. Checkout functions return 503. Create a Stripe webhook to `https://<ref>.supabase.co/functions/v1/stripe-webhook` for the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.created` and `charge.refunded`, and set its signing secret as `STRIPE_WEBHOOK_SECRET`; without it the webhook rejects every call. Use test keys first. You can also switch the payments module off to hide prices and buy buttons. |
| **Discord** | Community page links, account linking, member role, per-course channels and roles, blog and newsletter posts, event notifications | Discord links, buttons and the Discord parts of the community page are hidden. See the setup below. |
| **Cal.com** | Booking embed; webinar signups become campaign leads | Booking links are hidden. For leads, add a webhook per event type pointing at the `cal-webhook` function URL with `?campaign=<campaign-slug>`; the signing secret is `CAL_WEBHOOK_SECRET`. |
| **Bunny Stream** | Protected video for paid lessons | The app needs no key: paste Bunny links or iframe code into a lesson (`src/lib/videoEmbed.ts`) and add your domain to the video library's allowed-domain list. YouTube works for public material only. **Not tested with a real Bunny library.** |
| **Cloudflare Turnstile** | CAPTCHA on signup, login, password reset and the campaign freebie form | CAPTCHA is hidden. Set `VITE_TURNSTILE_SITE_KEY` in Vercel, the secret key in Supabase (Authentication -> Bot and Abuse Protection) **and** the same secret as the edge function secret `TURNSTILE_SECRET_KEY` (checked by `claim-campaign-freebie`). The setup script does all three, and stops if you give it the secret key without the site key: then nobody could sign in. Without the edge function secret the freebie form works without CAPTCHA. |
| **Open Badges** | Course certificates as signed digital badges, plus a LinkedIn link | The buttons are hidden; certificates and PDFs work as usual. See [Open Badges](#open-badges). |
| **Google Analytics** | Analytics after cookie consent | No analytics and no cookie banner. |

### Open Badges

Course certificates can also be downloaded as badges that other services can check (Open Badges 3.0). The feature is off until there is a signing key. The site's address **and name** must be set first and be the final ones (Admin -> Settings, or the secrets `SITE_URL` and `SITE_NAME`): both are written into every badge and cannot be changed in badges already downloaded. Until both are set the buttons stay hidden and nothing is signed, even with a key.

1. Make a key. The script writes it to a file only you can read, outside the repository, and never shows it:

   ```bash
   node scripts/setup/badge-key.mjs --out ~/badge-key.env
   ```
2. Set the values in the file as edge function secrets, the same way as the others in [section 5](#secrets) (the Supabase CLI also accepts the file with `--env-file`).
3. Open `https://<your-site>/badges/keys`. It should list one key. A 404 or the site's own start page means that `/badges/*` is not passed on: on Vercel `vercel.json` and `api/badges.ts` do it, any other host must send `/badges/<path>` to `https://<ref>.supabase.co/functions/v1/open-badges/<path>`.
4. Delete the file. If the key is lost, make a new one as below.

**Changing the key:** run the script with `--rotate https://<your-site>`. It adds the public keys that the site publishes now, so that badges already downloaded can still be checked. Set both values. If the key has leaked, do not use `--rotate`, and remove `OPEN_BADGES_OLD_PUBLIC_KEYS`: badges signed with the old key then stop verifying, and participants download new ones.

**Switching off:** remove `OPEN_BADGES_PRIVATE_KEY`. To let downloaded badges be checked afterwards, make a file with `--rotate` first and set only `OPEN_BADGES_OLD_PUBLIC_KEYS` from it.

**Changing domain:** keep the old domain redirecting to the new one, otherwise badges with the old address can no longer be checked.

**Withdrawn certificates:** the site stops giving out the badge at once, but a badge that was already downloaded still has a valid signature. The certificate's page, linked from the badge, shows what applies now.

### Stripe: use a restricted key

`STRIPE_SECRET_KEY` does not have to be your full secret key (`sk_…`). A **restricted key** (`rk_test_…` / `rk_live_…`) with only the permissions below is safer: if it leaks, it cannot read your customers or change your account. The app accepts both kinds everywhere (functions, the setup script and the health check do not look at the prefix). The setup script warns when it gets an `sk_…` key.

> **Not tested in Stripe's test mode - verify.** The permission list below comes from reading the code (every Stripe call in `supabase/functions/`, `api/` and `scripts/`), not from a run against Stripe. Create the key in test mode first, make a test purchase, a refund and an expired checkout, and add any permission Stripe reports as missing (the error names it).

Steps:

1. Stripe Dashboard -> Developers -> API keys -> **Create restricted key** (switch to test mode first).
2. Give it a name such as `openloam-edge-functions`. Leave every permission at **None**, then set the ones in the table.
3. Create the key, copy it and store it as the edge function secret `STRIPE_SECRET_KEY` (section 5, Secrets), or export it before `npm run setup`.
4. Repeat in live mode when test mode works. Revoke any `sk_…` key you used before.

| Stripe permission (Dashboard name) | Access | Needed by |
|---|---|---|
| Checkout Sessions | Write | `stripe.checkout.sessions.create` in `create-checkout-session`, `create-service-checkout-session`, `create-event-checkout-session` and `create-instructor-statement`; `checkout.sessions.expire` in the last two |
| Charges and Refunds (Refunds) | Write | `stripe.refunds.create({ payment_intent })` in `create-refund` (only when an admin refunds through Stripe) |
| PaymentIntents | Read (Write is not needed; Stripe may require it together with refunds, verify) | `create-refund` refunds a payment intent |
| Webhook Endpoints | Write | **Only the setup script** (`scripts/setup/install-api.mjs`: lists and creates the webhook). Remove this permission, or use a separate key, once the webhook exists |
| Tax (Tax Calculations / Tax Settings) | Read, verify | Only with Stripe Tax on (`automatic_tax` in the three checkout functions, section 3). Probably covered by Checkout Sessions; if Stripe refuses the session, add it |
| Prices | Read | **Not this key.** The nightly health check uses a separate `STRIPE_READONLY_KEY` (`scripts/health/checks.mjs`, `GET /v1/prices`) with only read on Prices |

No other Stripe resource is used. In particular there are no Customers, Coupons, Promotion codes, Products or Prices calls: prices are sent inline (`price_data`), and coupons are handled in the database. `stripe-webhook` only verifies the signature locally (`STRIPE_WEBHOOK_SECRET`) and makes no Stripe API call, so it needs no permission, but it still requires the `STRIPE_SECRET_KEY` variable to be set.

### Stripe: own keys or via a platform

A site takes payments in one of two modes:

| Mode | What you set | Who receives Stripe's events |
|---|---|---|
| **Own keys** (default) | `STRIPE_SECRET_KEY` (preferably a restricted key, see above) and `STRIPE_WEBHOOK_SECRET` | Your own webhook, `stripe-webhook` |
| **Via a platform** (Stripe Connect) | `STRIPE_PLATFORM_URL`, `STRIPE_PLATFORM_INSTALLATION_ID` and `STRIPE_PLATFORM_SECRET`, all issued by the platform. Add `STRIPE_PLATFORM_SECRET_NEXT` while the secret is rotated. | The platform, which forwards them to `stripe-connect-webhook` |

- Use **one mode at a time**. With a platform configured, connect Stripe in **Admin → Payments → Payment settings** (or in the setup guide's payment step). Then choose **Use for new purchases**. From then on, new purchases go through the platform to the connected account. Purchases made earlier keep their mode: refunds always follow the account the payment was made on.
- If the platform does not respond while it is active, purchases fail with "payment temporarily unavailable". They never switch to your own keys silently.
- With the setup script: set `"payments": { "mode": "platform", "platform": { "url": "https://…", "installationId": "…" } }` in the config, and put `STRIPE_PLATFORM_SECRET` in the environment. The script asks for it hidden if it is missing, and stops before changing anything if it is still missing. The script sets the three secrets, makes a signed `GET /v1/ping` and creates no Stripe webhook of its own. The secret never belongs in the config file.
- What a platform must implement is described in [`docs/stripe-platform-contract.md`](stripe-platform-contract.md).

### Discord setup

Every site needs its own bot. Follow the step-by-step guide in [docs/help/en/discord.md](help/en/discord.md) ([Swedish](../language-packs/sv/help/discord.md)): creating the bot, the secrets and variables, the redirect URI, an invite link with the right permissions, the role order, the cron job and common errors. Afterwards, **Admin -> Connections -> Check Discord** (edge function `discord-check`, admin only, read-only) reports what is still wrong. It sees the Supabase secrets, not the Vercel variables.

## Known gaps and what does not work yet

What is missing or untested in this version.

- **Setup script (experimental).** It has completed one real installation, on Supabase Free and Vercel Hobby. Paid plans, Stripe and other combinations are not tried. Open questions:
  1. Supabase Management API: `region_selection` and the CAPTCHA fields in `PATCH /config/auth` (`security_captcha_*`) are unverified.
  2. The format of `supabase secrets list --output json` is assumed to be `[{name, value(sha256)}]`. If it differs, all secrets are re-set on every run (harmless, but not idempotent).
  3. The Free plan cannot be read from the API, so the script stops when the token can see two active projects in any organization (Supabase's limit is per user, confirmed in a real run); override with `supabase.assumePaidPlan: true`. If Supabase still refuses the creation because of the limit, the script shows the same advice instead of the raw API error.
  4. Vercel: where the aliases are in the project response is assumed. An installed Vercel CLI older than 47.2.2 (the oldest Vercel accepts deployments from) is replaced by `vercel@69` through npx.
  5. Seed only runs when the schema is missing entirely. If the first `db push` fails halfway, seed is skipped on a re-run.
  6. Older tags without `scripts/setup/verify-install.mjs` cannot be verified by the `verify` step.
  7. `supabase/security_audit.sql` is not run automatically; run it yourself after installing.

- **Some Swedish remains outside the interface.** Some older error answers from the server and the text in the older database functions are in Swedish. The pages translate the answers by their code.
- **Hiding is not access control.** Locked mode, turned-off modules, team mode and the drip schedule only hide things in the user interface; published data can still be read through the REST API. The `media` bucket is public and `admin_settings` is readable by anyone. See [SECURITY.md](../SECURITY.md#hiding-is-not-access-control), which also explains how to report a vulnerability.
- **License.** OpenLoam is AGPL-3.0 with additional terms under section 7(b): keep the "Powered by OpenLoam" notice and source code link in your footer or About page (see `LICENSE`). Name and logo: see `TRADEMARKS.md`.
- **A fresh install is only partly verified.** The base schema and seed are checked against a local `supabase start` (see `supabase/README.md`), and one complete installation has been made with the setup script. The manual steps in this guide have not been followed from start to finish.
- **Cron jobs that call edge functions** are set up from `scripts/setup/cron.sql` (section 2). The schedules match the reference installation, but a complete install from scratch has not been tested.
- **Mail provider:** Resend and Brevo are implemented. For what is untested or missing with Brevo, see [section 7](#7-email).
- **Backups are up to you** (section 9).
- **The nightly health check** (`.github/workflows/health-check.yml`) is optional and fails until its variables are set, see `scripts/health/README.md`. Disable the workflow in GitHub Actions if you do not use it.
