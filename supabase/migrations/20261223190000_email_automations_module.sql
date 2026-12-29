-- automatic emails become a module of their own (admin_settings.modules, id `automations`).
-- Off stops the sending here in the database, not only in the admin UI, and does not depend on the
-- module for manual mailings (`newsletter`).

-- Same reading as parseModuleSettings in src/modules/settings.ts: only an explicit false in a valid
-- setting (v = 1) switches the module off; missing or broken means on. Keep in sync.
CREATE OR REPLACE FUNCTION public._email_automations_on(p_modules text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
  v := p_modules::jsonb;
  RETURN NOT COALESCE(v -> 'v' = '1'::jsonb AND v #> '{enabled,automations}' = 'false'::jsonb, false);
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END;
$$;

-- As in 20261223170000, plus the check of the module.
CREATE OR REPLACE FUNCTION public.claim_email_automations(p_limit integer DEFAULT 100)
RETURNS TABLE (log_id uuid, automation_id uuid, trigger_type text, template_id uuid, user_id uuid, email text,
               unsubscribe_token uuid, preferred_language text, ref_id uuid, starts_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE v_room integer;
BEGIN
  IF NOT _email_automations_on((SELECT value FROM admin_settings WHERE key = 'modules')) THEN RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('email_automations'));
  v_room := LEAST(GREATEST(COALESCE(p_limit, 100), 0), 500, GREATEST(_email_automations_limit() - _email_automations_used(), 0));
  IF v_room = 0 THEN RETURN; END IF;

  RETURN QUERY
  WITH due AS (
    SELECT * FROM _email_automations_due() ORDER BY due_at, user_id LIMIT v_room
  ), claimed AS (
    INSERT INTO email_automation_log AS l (automation_id, user_id, ref_id, ref_date)
    SELECT d.automation_id, d.user_id, d.ref_id, d.ref_date FROM due d
    ON CONFLICT (automation_id, user_id, ref_id, ref_date)
      DO UPDATE SET status = 'sending', attempts = l.attempts + 1, updated_at = now()
      WHERE l.status = 'failed'
    RETURNING l.id, l.automation_id, l.user_id, l.ref_id, l.ref_date
  )
  SELECT c.id, a.id, a.trigger_type, a.template_id, p.id, p.email, p.unsubscribe_token, p.preferred_language, c.ref_id, d.starts_at
    FROM claimed c
    JOIN email_automations a ON a.id = c.automation_id
    JOIN profiles p ON p.id = c.user_id
    JOIN due d ON d.automation_id = c.automation_id AND d.user_id = c.user_id AND d.ref_id = c.ref_id AND d.ref_date = c.ref_date;
END;
$$;

-- Switching the module on again never reaches back either: every rule that is on starts anew, so what
-- fell due while the module was off is not sent. Off and on is what makes the trigger on
-- email_automations set enabled_at.
CREATE OR REPLACE FUNCTION public.email_automations_module_switched_on() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_was boolean := true;
  v_is boolean := true;
  v_ids uuid[];
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.key = 'modules' THEN v_was := _email_automations_on(OLD.value); END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.key = 'modules' THEN v_is := _email_automations_on(NEW.value); END IF;
  END IF;
  IF v_is AND NOT v_was THEN
    SELECT array_agg(id) INTO v_ids FROM email_automations WHERE enabled;
    UPDATE email_automations SET enabled = false WHERE id = ANY (v_ids);
    UPDATE email_automations SET enabled = true WHERE id = ANY (v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER email_automations_module
  AFTER INSERT OR UPDATE OR DELETE ON public.admin_settings
  FOR EACH ROW EXECUTE FUNCTION public.email_automations_module_switched_on();

REVOKE EXECUTE ON FUNCTION public._email_automations_on(text), public.email_automations_module_switched_on(),
  public.claim_email_automations(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._email_automations_on(text), public.claim_email_automations(integer) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223190000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
