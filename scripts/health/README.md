# Nightly health check

The workflow `.github/workflows/health-check.yml` runs every night at 02:45 UTC, and can be started by hand under Actions → Health check → Run workflow. Every call to production only reads, and the database connection is forced to be read-only.

**On an error or a warning** an issue is created with the label `health-check` and the whole report, so that GitHub emails you. If the error is still there the next night, a comment is added to the same issue. When everything is green again the issue is closed. The report is also in the run's summary and as an artifact (`health-report`, 14 days).

The checks of the site, the edge functions, the leak test and the schema version are in `lib.mjs` and shared with `scripts/setup/verify-install.mjs`, which checks a new installation (see `docs/self-hosting.md`). Change them in `lib.mjs`.

## Checks

| Step | What | Fails when |
|---|---|---|
| Tests / Build | `npm run test`, `npm run build` | a test or the build fails (lint is not included; it runs on every PR) |
| The site | `/`, `/kurser`, `/villkor`, `/tillganglighet`, `/api/rss`, `/sitemap.xml`, `/robots.txt` | not 200 (rss and the sitemap may be 503 when the site is locked, the sitemap 404 in demo mode), or `/sitemap.xml` is not a sitemap. Warning when `/robots.txt` does not name the site's sitemap |
| Edge functions | a CORS request (OPTIONS) to every folder in `supabase/functions/` | 5xx: the function does not start (import or syntax error, `EarlyDrop`) |
| Leak test (anon) | `select … limit 1` with the anon key against **all** tables and views in `public` | a table that is not in `public-tables.txt` returns rows, or a filter there (such as unpublished courses) finds something. Also: a key in `admin_settings` that looks like a secret |
| Schema version | `admin_settings.schema_version` (anon) compared with the timestamp of the latest file in `supabase/migrations/` | the value is missing or differs: a migration has not been run in production (see `supabase/README.md`) |
| Cron jobs and Vault | `checkCron` in `lib.mjs` (shared with `scripts/setup/verify-install.mjs`), through `SUPABASE_DB_URL` in a read-only session (`PG*` variables, never the URL as an argument): the jobs in `scripts/setup/cron.sql` exist, are active and have the right schedule; `check-discord-comments` (`cron-discord.sql`) is only required when Discord is set up (`DISCORD_GUILD_ID` or `admin_settings.discord_guild_id`; the report says which); the Vault entries `cron_secret` and `project_url`; no job command holds a key in plain text; no two jobs for the same function; 401/403/timeout in `net._http_response` in the last 24 hours (an empty table gives no warning) | **error:** no job at all for a function, a job switched off, a key in plain text, two jobs, 401/403/timeout in the last 24 hours. **Warning:** a job or Vault entry with another name than in `cron.sql`, or another schedule (older installations can have other names until they are moved, see `docs/self-hosting.md`, Cron jobs). **Skipped** (warning) without `SUPABASE_DB_URL` |
| Security Advisor | Supabase Management API | findings of level `ERROR` (`WARN` is only listed) |
| External APIs | Discord (the bot reaches the server), Stripe (the read key works) | the key is invalid or the bot has been removed. Skipped when the secret is missing |
| GitHub Actions | the latest finished run on `main` of `deploy-edge-functions.yml` and `supabase-backup.yml` (with `GITHUB_TOKEN` and `actions: read`) | the run failed. A red deploy leaves the old versions running, and the edge function check above does not notice. **The backup check is skipped** (a line of information, no warning) when `supabase-backup.yml` is not in the repo (the API answers 404, for example for self-hosters) or when `HEALTH_BACKUP_WORKFLOW` is `off` |
| Security audit | `supabase/security_audit.sql` compared with `audit-baseline.tsv` | new rows compared with the baseline, or a table without RLS (never accepted through the baseline). Check 13 lists SECURITY DEFINER functions that anon or signed-in users may run and that have a uuid parameter ending in `user_id`, `admin_id` or `uid`: permission is always decided by `auth.uid()`/`is_admin()`, never by a parameter. Intended hits are in the baseline: `get_all_reflections_for_admin` and `get_reflections_for_lesson` (the parameter is ignored since `20261126120000`) and `delete_user` (`target_user_id` is the target, the caller is checked with `auth.uid()`). A new hit ⇒ review the function's body; if it trusts the parameter, fix it instead of accepting it |
| Instructor test | `instructor-check.sh`: a database test without signing in. As the test account (the role `authenticated` + a JWT claim, in a transaction that is always rolled back) it reads `enrollments`, `lesson_progress`, the reflection RPCs, `get_my_participants` and `course_instructors`, and requires that nothing from other people's courses is visible | **error:** the test account is an admin, or lacks the instructor role or the link to a course (then the test proves nothing), or something from other courses is visible, or `get_my_participants` opens someone else's course. **Warning:** there are no rows in other courses to read (then 0 proves nothing). **Skipped** (warning in the report) without `HEALTH_INSTRUCTOR_ID` or `SUPABASE_DB_URL` |
| Rendering | Chromium opens five pages | a JS error or an empty page (Vercel answers 200 even when the bundle crashes). Console errors only give a warning |
| Accessibility (axe) | `axe-check.mjs`: axe-core (WCAG 2.1 A/AA) in the same Chromium step, on the public pages (home, courses, services, blog, about, community, contact, privacy, terms, accessibility, sign-in, sign-up, forgotten password) and the first published course, service and blog post (keys `/kurser/:slug` etc.), and on `/utbildare` and the first instructor page when one is turned on | **only warns:** a pair of page + rule that is not in `axe-baseline.tsv`. The job does not turn red, but the issue is opened or commented with "warning" in the heading. Pairs that disappear give no warning |

**Not included (yet):** signing in (Turnstile stops automated sign-in in production), Resend (reading needs a key with full access), Cal.com.

## Setup

Under Settings → Secrets and variables → Actions:

| Name | Type | Required | Comment |
|---|---|---|---|
| `SUPABASE_PROJECT_ID` | secret | yes | already there (edge function deploy) |
| `SUPABASE_ANON_KEY` | **variable** | yes | the same value as `VITE_SUPABASE_ANON_KEY`: public, so a variable. Only the key itself (starts with `eyJ`), not `VITE_SUPABASE_ANON_KEY=…`; a wrong key gives an error in the leak test's control |
| `SITE_URL` | variable | **yes** | the site's public address, for example `https://example.com`. Without it the job stops at once with an error |
| `SUPABASE_DB_URL` | secret | no | the database's connection string (session pooler). Without it the audit is skipped and the leak test takes its list of tables from the migrations |
| `SUPABASE_ACCESS_TOKEN` | secret | no | already there. Needed for the Security Advisor |
| `DISCORD_BOT_TOKEN` | secret | no | the same as in Supabase. The server's ID is read from `admin_settings` (or the variable `DISCORD_GUILD_ID`) |
| `HEALTH_BACKUP_WORKFLOW` | variable | no | file name of the backup workflow. Empty ⇒ `supabase-backup.yml` (skipped with a line of information if the file does not exist). `off`, `none`, `false`, `no` or `-` ⇒ no backup check. Any other value ⇒ that workflow file is checked, and a missing one gives a warning (HTTP 404) |
| `STRIPE_READONLY_KEY` | secret | no | create a **restricted** key in Stripe (Developers → API keys → Create restricted key) with only *Read* on Prices. Never put the ordinary secret key here |

## Instructor test

Verifies that an instructor cannot read other courses. The test account never signs in: the script sets the role `authenticated` and the JWT claim `sub` in a transaction, so RLS and the functions' `auth.uid()` work as for a real sign-in. It only reads, and the transaction always ends with `ROLLBACK`. The existing secret `SUPABASE_DB_URL` is enough.

**Before the first run (done by you, once):**

1. Create an ordinary account for the test (sign up with an email address, or use a test account you have) and make it an instructor on an **unpublished test course**. The account must **not** be an admin. In the Supabase SQL Editor (where `set_instructor()` does not work: it requires a signed-in admin, and the SQL Editor has no `auth.uid()`):

   ```sql
   update public.profiles set is_instructor = true where id = '<uuid of the test account>';
   insert into public.course_instructors (course_id, user_id) values ('<uuid of the test course>', '<uuid of the test account>');
   ```
2. Add the repository variable (Settings → Secrets and variables → Actions → **Variables**) `HEALTH_INSTRUCTOR_ID` = the test account's uuid. It is not a secret, but the uuid is not written in the code or the documentation.

For the test to prove anything there must be data in **other** courses than the test course: at least one enrollment, one row of lesson progress and one reflection with the visibility `admin` (an ordinary production database has them). Without such data the result is a **warning** (the issue is opened or commented), not green. Without the variable the test is skipped with a warning in the report.

To run it locally against `supabase start` (no `psql` needed): make a small shell script that calls `docker exec -i supabase_db_<project> psql -U postgres "$@"` and point to it with `HEALTH_PSQL=<the script> HEALTH_INSTRUCTOR_ID=<uuid> bash scripts/health/instructor-check.sh`. `HEALTH_PSQL` is never used against production.

## The baseline of the security audit

The audit also lists things that are intended (public buckets, profile columns that can be written, expected public functions), so it is compared with an approved baseline instead of requiring an empty result. The first run fails with "No baseline yet". To create it:

1. Download the artifact `health-report` from the run and review `audit-current.tsv` row by row (the same checks as in `supabase/security_audit.sql`).
2. Commit it as `scripts/health/audit-baseline.tsv`.

Or locally: `SUPABASE_DB_URL='…' bash scripts/health/security-audit.sh --update-baseline` (requires `psql`).

After a migration that changes policies or grants on purpose, the next night fails with the new rows. Review them and update the baseline in the same PR as the migration.

## The baseline of axe (accessibility)

`axe-baseline.tsv` lists known errors as pairs of **page + rule** (the columns `impact`, `nodes` and `help` are only information). Only pairs that are missing in the file give a warning. More hits for a rule that is already there do not, and neither do pairs that disappear: the report names them so that you can remove them.

**To update it** (after a fix, or to accept a new error):

1. Download the artifact `health-report` and look in `axe-current.tsv` (today's errors) and `axe-details.json` (every element, with colours and contrast for `color-contrast`).
2. Commit it as `scripts/health/axe-baseline.tsv`, or run locally:

   ```bash
   npm install --no-save playwright@1.55.0 @axe-core/playwright@4.14.0 axe-core@4.14.0 && npx playwright install chromium
   SITE_URL=https://example.com SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/health/axe-check.mjs --update-baseline
   ```

   Without `--update-baseline` the script only compares. It refuses to write the baseline if a page could not be checked.

**Locked mode:** `SiteLockGate` redirects all public pages to the temporary start page. The script therefore rewrites the answer to the `site_lock` question to unlocked **in its own browser** (the curtain is only in the frontend, nothing changes in the database) and checks the real pages. If the site is locked, the temporary start page is also checked under the key `/ (locked)`; when the lock is removed that pair disappears without a warning.

The version of axe-core is pinned in the workflow. A new version can add rules ⇒ update the baseline in the same PR as the version.

## A new public table

Add it to `public-tables.txt`, with a filter if only some rows should be visible (such as `is_published=eq.false`). Otherwise the leak test warns the next night.
