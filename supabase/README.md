# Database

`migrations/20261121100000_init.sql` is the base schema: everything a new installation needs, from zero. Section 1 is a dump of the schema `public`; section 2 is what such a dump leaves out (extensions, the trigger on `auth.users`, the media bucket with its policies, default privileges, cron jobs).

## New installation

1. Create a Supabase project and link it: `supabase link --project-ref <ref>`.
2. Run the schema and the example data: `supabase db push --include-seed`. The seed (`seed.sql`) adds a published free course, a block page (`/en/page/example`) and the theme "Ljus & luftig" (a saved theme is not overwritten). Only on a new, empty project and only the first time; delete the example course and page before you launch, and never run it against an existing production site. Leave out `--include-seed` if you don't want them.
3. Sign up for an account on the site and make it an admin: `bash scripts/make-admin.sh you@example.com --remote` (or `SELECT public.make_admin('you@example.com');` in the SQL Editor). Only `service_role`/`postgres` can call the function, so no visitor can get there first and take the admin role.
4. Add the cron jobs that call edge functions (below).

Locally, `supabase start` runs the schema and the seed. `supabase db reset` does it again.

### Cron jobs that call edge functions

The base schema only creates the jobs that run plain SQL (`process-campaign-lifecycle`, `process-scheduled-blog-posts`). The jobs below need the project's URL and a secret, so they are added for each installation in the SQL Editor. Keep the secrets in Vault, not in the job's command (everyone who can read `cron.job` sees it).

**Create the secret without a line break** and save it in your password manager *before* you paste the value anywhere else (`pbcopy` is macOS):

```bash
openssl rand -hex 32 | tr -d '\n' | pbcopy
```

The same value belongs in two places: the edge function secret `CRON_SECRET` and the Vault entry `cron_secret`. If they differ (a line break is enough), the functions answer 401.

```sql
SELECT vault.create_secret('<the same value as the edge function secret CRON_SECRET>', 'cron_secret');
SELECT vault.create_secret('https://<ref>.supabase.co', 'project_url');

SELECT cron.schedule('drip-reminder-hourly', '0 * * * *', $$
  SELECT net.http_post(
    url     := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/drip-reminder',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 30000)
$$);
-- The same pattern (CRON_SECRET as bearer) for inactivity-reminder ('0 8 * * *'), send-event-reminder
-- and check-discord-comments ('0 * * * *', only with Discord).
```

**Always set `timeout_milliseconds`.** The default in `net.http_post` is 5,000 ms, which cuts off functions that send email or call Discord before they are done (the error is `Timeout of 5000 ms reached`).

**Check that the secrets are the same without showing the value.** Run in the SQL Editor:

```sql
SELECT length(decrypted_secret) AS length,
       left(encode(extensions.digest(decrypted_secret, 'sha256'), 'hex'), 12) AS fingerprint
FROM vault.decrypted_secrets WHERE name = 'cron_secret';
```

Compare with Digest in `supabase secrets list --project-ref <ref>` or in Dashboard → Edge Functions → Secrets. Digest is a SHA-256 hash of the value, so the first 12 characters should be the same. If they are not, the secrets differ, usually because of a line break.

**Troubleshooting.** `net._http_response` shows the status code and answer of the latest calls:

```sql
SELECT id, status_code, content, error_msg, created
FROM net._http_response ORDER BY created DESC LIMIT 10;
```

- `401` with `Ej behörig.` = wrong secret (Vault and `CRON_SECRET` differ).
- `Timeout of 5000 ms reached` = `timeout_milliseconds` is missing or too short.

The SQL Editor only shows the result of the *last* query when several are run at once; run the checks one at a time.

**Changing `CRON_SECRET`:** update both places (the edge function secret and the Vault entry, for example with `SELECT vault.update_secret((SELECT id FROM vault.secrets WHERE name = 'cron_secret'), '<new value>');`). No new deploy is needed: an unchanged function is skipped ("No change found"), and new instances read the new value.

## New migrations

- Name `YYYYMMDDHHMMSS_description.sql`. Follow the database security rules in `CLAUDE.md`.
- **Every migration ends by setting its schema version:**
  ```sql
  INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '<the file's timestamp>')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  ```
  Otherwise `src/test/migrations.test.ts` fails. The nightly health check compares the value in production with the latest migration in the repo, and warns when a migration has not been run.
- Generate the types again after a schema change: `supabase gen types typescript --local > src/integrations/supabase/types.ts` (with `supabase start` running).

## Database tests

`supabase/tests/*.sql` check access rules (RLS, grants) and rules enforced in the database. All of them passed 2026-12-24 with every migration. Run them after a schema change, against a **fresh local database**, never production:

```bash
dir=$(mktemp -d)
cp -R supabase "$dir/"
sed -i.bak -e 's/^project_id = .*/project_id = "dbtest"/' -e 's/= 5432\([0-9]\)$/= 5532\1/' "$dir/supabase/config.toml"
supabase db start --workdir "$dir"                       # all migrations and the seed, about 10 s
npm run test:db -- --container supabase_db_dbtest        # a few seconds
supabase stop --no-backup --project-id dbtest            # removes only this database
```

The copy with its own project id and ports leaves a `supabase start` you already have running untouched. Add test names at the end to run only some of them: `npm run test:db -- --container supabase_db_dbtest certificates gallring`.

The script (`scripts/db-tests/`) runs every file, also after a failure, and ends with a summary (exit code 1 if anything failed). A file fails on an SQL error, when it prints no `OK …`, or when it isn't one transaction that is rolled back. The script refuses anything but a local container started by the Supabase CLI that has the latest migration and no user accounts.

**New test:** start with `BEGIN;`, end with `ROLLBACK;`, and let every check either `RAISE NOTICE 'OK …'` or `RAISE EXCEPTION`. The only psql commands allowed are `\set` and `\gset`. If a test fails, find out what the rule is meant to be before changing anything: a test is only changed when the test itself is wrong.

## An installation older than the base schema

A site whose database was made before `20261121100000_init.sql` already has its contents, but not its line in the migration history. **Never run `supabase db push` against such a database before the history is repaired.** Do it once, with the consent of the site's owner:

```bash
supabase migration repair --status reverted <each older version that `supabase migration list` shows>
supabase migration repair --status applied 20261121100000
supabase migration list   # the base schema should now be listed both locally and remotely
```

`make_admin()` (section 3 of the base schema) can be missing there. It is only needed to make the first admin.
