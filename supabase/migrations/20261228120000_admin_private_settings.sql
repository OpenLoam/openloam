-- Settings that only admin may read. `admin_settings` is public, since the pages need it, so the address and
-- the Discord channel for notices to admin are moved to a table of their own.
--
-- The rows that exist are moved with their values. A constraint keeps them from being saved in the public table again.

CREATE TABLE IF NOT EXISTS public.admin_private_settings (
  key        text PRIMARY KEY CHECK (key IN ('admin_email', 'discord_admin_channel_id')),
  value      text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_private_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_private_settings_select ON public.admin_private_settings;
CREATE POLICY admin_private_settings_select ON public.admin_private_settings
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
DROP POLICY IF EXISTS admin_private_settings_insert ON public.admin_private_settings;
CREATE POLICY admin_private_settings_insert ON public.admin_private_settings
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
DROP POLICY IF EXISTS admin_private_settings_update ON public.admin_private_settings;
CREATE POLICY admin_private_settings_update ON public.admin_private_settings
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

REVOKE ALL ON TABLE public.admin_private_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.admin_private_settings TO authenticated;
GRANT ALL ON TABLE public.admin_private_settings TO service_role;

COMMENT ON TABLE public.admin_private_settings IS
  'Settings that only admin and the edge functions read. Everything else is in admin_settings, which is public.';

INSERT INTO public.admin_private_settings (key, value, updated_at)
SELECT key, value, coalesce(updated_at, now()) FROM public.admin_settings WHERE key IN ('admin_email', 'discord_admin_channel_id')
ON CONFLICT (key) DO NOTHING;
DELETE FROM public.admin_settings WHERE key IN ('admin_email', 'discord_admin_channel_id');

ALTER TABLE public.admin_settings DROP CONSTRAINT IF EXISTS admin_settings_not_private;
ALTER TABLE public.admin_settings ADD CONSTRAINT admin_settings_not_private
  CHECK (key NOT IN ('admin_email', 'discord_admin_channel_id'));

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261228120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
