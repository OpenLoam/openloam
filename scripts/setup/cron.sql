-- Cron jobs that call edge functions (pg_cron + pg_net, secrets in Supabase Vault).
-- Run ONCE on a NEW installation, after `supabase db push` and after the Vault entries
-- exist (scripts/setup/set-cron-secrets.sh). Can be run again: jobs with the same name are overwritten,
-- nothing is duplicated.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/setup/cron.sql
--
-- Can also be pasted into Dashboard -> SQL Editor.
--
-- On an installation that already has jobs with these names they are overwritten. Change the jobs of a
-- site in use only deliberately, see docs/self-hosting.md -> Cron jobs.
--
-- Secrets: the job command contains neither address nor key, only lookups in Vault
-- (project_url, cron_secret) when the job runs. Never write a value in here.
-- The schedule is UTC. The same value as the edge function secret CRON_SECRET must be in Vault.
--
-- check-discord-comments (only with Discord) is in cron-discord.sql.

DO $setup$
DECLARE
  j record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'cron_secret')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'project_url') THEN
    RAISE EXCEPTION 'Vault is missing cron_secret and/or project_url. Run scripts/setup/set-cron-secrets.sh first.';
  END IF;

  FOR j IN
    SELECT * FROM (VALUES
      ('drip-reminder-hourly',      '0 * * * *',    'drip-reminder'),
      ('inactivity-reminder-daily', '0 8 * * *',    'inactivity-reminder'),
      ('send-event-reminder',       '*/15 * * * *', 'send-event-reminder'),
      ('retention-purge-daily',     '30 3 * * *',   'retention-purge'),
      ('email-automations-hourly',  '10 * * * *',   'email-automations'),
      ('send-scheduled-emails',     '*/5 * * * *',  'send-scheduled-emails')
    ) AS t(jobname, schedule, fn)
  LOOP
    PERFORM cron.schedule(
      j.jobname,
      j.schedule,
      format($cmd$
        SELECT net.http_post(
          url     := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/%s',
          headers := jsonb_build_object('Content-Type', 'application/json',
                       'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')),
          body    := '{}'::jsonb,
          timeout_milliseconds := 30000)
      $cmd$, j.fn)
    );
  END LOOP;
END
$setup$;
