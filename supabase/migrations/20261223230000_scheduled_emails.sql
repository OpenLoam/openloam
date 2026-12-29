-- Scheduled mailings (Admin → Email), and campaign emails that really go out at their time.
-- Both are sent by the edge function send-scheduled-emails, called every fifth minute (scripts/setup/cron.sql).
-- Until now campaign_emails.send_at was only stored; nothing sent the emails.

-- ── 1. Scheduled mailings ───────────────────────────────────────────────────────
-- The same content as the form in Admin → Email. Recipients and consent are worked out when it is sent.
CREATE TABLE IF NOT EXISTS public.scheduled_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE SET NULL,
  send_at timestamptz NOT NULL,
  subject text NOT NULL CHECK (btrim(subject) <> ''),
  html text NOT NULL CHECK (btrim(html) <> ''),
  subject_en text NOT NULL DEFAULT '',
  html_en text NOT NULL DEFAULT '',
  recipient_type text NOT NULL CHECK (recipient_type IN ('all', 'all_including_leads', 'course', 'campaign_leads')),
  -- CASCADE, not SET NULL: without its course or campaign the mailing would go to a wider group.
  course_id uuid REFERENCES public.courses(id) ON DELETE CASCADE,
  campaign_id uuid REFERENCES public.campaigns(id) ON DELETE CASCADE,
  -- They end up in the mail's From header (same rule as validFromEmail in _shared/mailing.ts).
  from_name text NOT NULL DEFAULT '' CHECK (from_name !~ '[\r\n]'),
  from_email text NOT NULL DEFAULT '' CHECK (from_email = '' OR from_email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  email_type text NOT NULL CHECK (email_type IN ('kursinfo', 'kursaktiviteter', 'nykurser', 'marknadsforing', 'nyheter')),
  -- Set by the sender only (not in the column grants below).
  -- 'sending' that never becomes anything else: the run was cut off, so nobody knows who got it. Never repeated.
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  claimed_at timestamptz,
  succeeded integer NOT NULL DEFAULT 0,
  failed integer NOT NULL DEFAULT 0,
  error text,
  CHECK ((recipient_type = 'course') = (course_id IS NOT NULL)),
  CHECK (campaign_id IS NULL OR recipient_type = 'campaign_leads')
);
CREATE INDEX IF NOT EXISTS scheduled_emails_pending ON public.scheduled_emails (send_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS scheduled_emails_course ON public.scheduled_emails (course_id);
CREATE INDEX IF NOT EXISTS scheduled_emails_campaign ON public.scheduled_emails (campaign_id);
CREATE INDEX IF NOT EXISTS scheduled_emails_created_by ON public.scheduled_emails (created_by);

ALTER TABLE public.scheduled_emails ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin reads scheduled emails" ON public.scheduled_emails;
DROP POLICY IF EXISTS "Admin schedules emails" ON public.scheduled_emails;
DROP POLICY IF EXISTS "Admin changes waiting emails" ON public.scheduled_emails;
DROP POLICY IF EXISTS "Admin removes scheduled emails" ON public.scheduled_emails;
CREATE POLICY "Admin reads scheduled emails" ON public.scheduled_emails
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin schedules emails" ON public.scheduled_emails
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admin changes waiting emails" ON public.scheduled_emails
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin()) AND status = 'pending') WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admin removes scheduled emails" ON public.scheduled_emails
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()) AND (status <> 'sending' OR claimed_at < now() - interval '1 hour'));

GRANT SELECT, DELETE ON public.scheduled_emails TO authenticated;
GRANT INSERT (send_at, subject, html, subject_en, html_en, recipient_type, course_id, campaign_id, from_name, from_email, email_type),
      UPDATE (send_at, subject, html, subject_en, html_en, recipient_type, course_id, campaign_id, from_name, from_email, email_type)
  ON public.scheduled_emails TO authenticated;
GRANT ALL ON public.scheduled_emails TO service_role;

-- ── 2. What is due ──────────────────────────────────────────────────────────────
-- Same reading as parseModuleSettings in src/modules/settings.ts: only an explicit false in a valid
-- setting (v = 1) switches a module off; missing or broken means on. Keep in sync.
CREATE OR REPLACE FUNCTION public._module_on(p_modules text, p_id text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  v := p_modules::jsonb;
  RETURN NOT COALESCE(v -> 'v' = '1'::jsonb AND v #> ARRAY['enabled', p_id] = 'false'::jsonb, false);
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;

-- One reading of the module setting, also for the automatic emails (20261223190000).
CREATE OR REPLACE FUNCTION public._email_automations_on(p_modules text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT public._module_on(p_modules, 'automations') $$;

-- Reserves what is due (at most p_limit of each kind) by setting 'sending', so that two runs never send the same email.
--   * A module that is off sends nothing.
--   * Nothing more than 6 hours late is sent: "starts in an hour" must not arrive the next day, and
--     campaign emails from before this migration must never go out. They stay 'pending' and are shown as missed.
--   * Campaigns that are drafts or cancelled send nothing.
CREATE OR REPLACE FUNCTION public.claim_scheduled_emails(p_limit integer DEFAULT 1)
RETURNS TABLE (kind text, id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_modules text := (SELECT value FROM admin_settings WHERE key = 'modules');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 1), 0), 20);
BEGIN
  IF _module_on(v_modules, 'newsletter') THEN
    RETURN QUERY
    UPDATE scheduled_emails s SET status = 'sending', claimed_at = now()
     WHERE s.id = ANY (ARRAY(
       SELECT d.id FROM scheduled_emails d
        WHERE d.status = 'pending' AND d.send_at <= now() AND d.send_at > now() - interval '6 hours'
        ORDER BY d.send_at LIMIT v_limit FOR UPDATE SKIP LOCKED))
    RETURNING 'mailing'::text, s.id;
  END IF;
  IF _module_on(v_modules, 'campaigns') THEN
    RETURN QUERY
    UPDATE campaign_emails e SET status = 'sending'
     WHERE e.id = ANY (ARRAY(
       SELECT d.id FROM campaign_emails d JOIN campaigns c ON c.id = d.campaign_id
        WHERE d.status = 'pending' AND d.send_at <= now() AND d.send_at > now() - interval '6 hours'
          AND c.status NOT IN ('draft', 'cancelled')
          AND btrim(d.subject) <> '' AND btrim(d.html_body) <> ''
        ORDER BY d.send_at LIMIT v_limit FOR UPDATE OF d SKIP LOCKED))
    RETURNING 'campaign'::text, e.id;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._module_on(text, text), public.claim_scheduled_emails(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._module_on(text, text), public.claim_scheduled_emails(integer) TO service_role;

-- ── 3. Saving a campaign keeps the identity of its waiting emails ───────────────
-- Before, every save deleted the waiting emails and created them again from the form. Now that they are
-- really sent, an email that went out while the form was open would have been created again and sent twice.
-- With an id: changed only if it is still waiting. Without: new. Waiting emails that are not in the form are removed.
CREATE OR REPLACE FUNCTION public.sync_campaign_emails(p_campaign_id uuid, p_emails jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  DELETE FROM public.campaign_emails
  WHERE campaign_id = p_campaign_id AND status = 'pending'
    AND id NOT IN (SELECT (el->>'id')::uuid FROM jsonb_array_elements(p_emails) AS el WHERE el->>'id' IS NOT NULL);

  UPDATE public.campaign_emails ce SET
    subject = (el->>'subject')::text,
    subject_en = el->>'subject_en',
    html_body = COALESCE(el->>'html_body', ''),
    html_body_en = el->>'html_body_en',
    send_at = (el->>'send_at')::timestamptz,
    recipient_type = COALESCE(el->>'recipient_type', 'all')::text,
    purpose = CASE WHEN el->>'purpose' = 'info' AND COALESCE(el->>'recipient_type', 'all') = 'campaign_leads'
                   THEN 'info' ELSE 'marketing' END
  FROM jsonb_array_elements(p_emails) AS el
  WHERE ce.id = (el->>'id')::uuid AND ce.campaign_id = p_campaign_id AND ce.status = 'pending';

  INSERT INTO public.campaign_emails (campaign_id, subject, subject_en, html_body, html_body_en, send_at, recipient_type, purpose)
  SELECT
    p_campaign_id,
    (el->>'subject')::text,
    el->>'subject_en',
    COALESCE(el->>'html_body', ''),
    el->>'html_body_en',
    (el->>'send_at')::timestamptz,
    COALESCE(el->>'recipient_type', 'all')::text,
    -- 'info' only for leads; everything else (including unknown values) becomes marketing.
    CASE WHEN el->>'purpose' = 'info' AND COALESCE(el->>'recipient_type', 'all') = 'campaign_leads'
         THEN 'info' ELSE 'marketing' END
  FROM jsonb_array_elements(p_emails) AS el
  WHERE el->>'id' IS NULL;
END;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223230000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
