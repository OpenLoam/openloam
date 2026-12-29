-- The cron job for Discord comments. Run only if the installation uses Discord
-- (after cron.sql). Same rules as cron.sql: no secrets, can be run again.
--
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f scripts/setup/cron-discord.sql

DO $setup$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'cron_secret')
     OR NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'project_url') THEN
    RAISE EXCEPTION 'Vault is missing cron_secret and/or project_url. Run scripts/setup/set-cron-secrets.sh first.';
  END IF;

  PERFORM cron.schedule(
    'check-discord-comments',
    '0 * * * *',
    $cmd$
      SELECT net.http_post(
        url     := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url') || '/functions/v1/check-discord-comments',
        headers := jsonb_build_object('Content-Type', 'application/json',
                     'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret')),
        body    := '{}'::jsonb,
        timeout_milliseconds := 30000)
    $cmd$
  );
END
$setup$;
