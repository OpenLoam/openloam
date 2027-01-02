-- Which roles can or must use two-step login, who has it, and a reset for somebody who lost their authenticator.
-- Builds on 20270101100000.

-- One row, a column per role. Not in admin_settings, which is public: whether the admins of a site must use
-- two-step login is nobody else's business. Nobody writes here directly, only set_two_step_policy().
CREATE TABLE IF NOT EXISTS public.two_step_policy (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  admin       text NOT NULL DEFAULT 'optional' CHECK (admin IN ('optional', 'required')),
  instructor  text NOT NULL DEFAULT 'optional' CHECK (instructor IN ('off', 'optional', 'required')),
  participant text NOT NULL DEFAULT 'off' CHECK (participant IN ('off', 'optional')),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.two_step_policy (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.two_step_policy ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS two_step_policy_select ON public.two_step_policy;
CREATE POLICY two_step_policy_select ON public.two_step_policy FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
REVOKE ALL ON TABLE public.two_step_policy FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.two_step_policy TO authenticated;
GRANT ALL ON TABLE public.two_step_policy TO service_role;

-- Who reset whose authenticators. Goes with the account, and after a year.
CREATE TABLE IF NOT EXISTS public.two_step_resets (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reset_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS two_step_resets_user ON public.two_step_resets (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS two_step_resets_by ON public.two_step_resets (reset_by);
ALTER TABLE public.two_step_resets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS two_step_resets_select ON public.two_step_resets;
CREATE POLICY two_step_resets_select ON public.two_step_resets FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
REVOKE ALL ON TABLE public.two_step_resets FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.two_step_resets TO authenticated;
GRANT ALL ON TABLE public.two_step_resets TO service_role;

-- The strictest of a person's roles applies. Internal.
CREATE OR REPLACE FUNCTION public._two_step_required(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p CROSS JOIN public.two_step_policy t
     WHERE p.id = p_user
       AND ((p.is_admin AND t.admin = 'required') OR (p.is_instructor AND t.instructor = 'required')));
$$;
REVOKE ALL ON FUNCTION public._two_step_required(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._two_step_required(uuid) TO service_role;

-- As before, and now also false for somebody whose role requires an authenticator they have not set up.
CREATE OR REPLACE FUNCTION public._login_confirmed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR NOT (EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified')
              OR public._two_step_required(auth.uid()));
$$;
REVOKE ALL ON FUNCTION public._login_confirmed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._login_confirmed() TO service_role;

-- New: `setup_needed` (the role requires an authenticator and there is none), `required`, and `can_set_up`
-- (one of the person's roles may use it; everyone is a participant).
CREATE OR REPLACE FUNCTION public.my_access() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (
    SELECT public._login_confirmed() AS confirmed,
           public._two_step_required(auth.uid()) AS required,
           EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified') AS has_factor,
           COALESCE((SELECT p.is_admin FROM public.profiles p WHERE p.id = auth.uid()), false) AS adm,
           COALESCE((SELECT p.is_instructor FROM public.profiles p WHERE p.id = auth.uid()), false) AS ins
  )
  SELECT jsonb_build_object(
    'is_admin', public.is_admin(),
    'is_instructor', me.ins AND me.confirmed,
    'code_needed', auth.uid() IS NOT NULL AND NOT me.confirmed AND me.has_factor,
    'setup_needed', auth.uid() IS NOT NULL AND NOT me.confirmed AND NOT me.has_factor,
    'required', me.required,
    'can_set_up', me.adm OR (me.ins AND t.instructor <> 'off') OR t.participant <> 'off'
  ) FROM me CROSS JOIN public.two_step_policy t;
$$;
REVOKE ALL ON FUNCTION public.my_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_access() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_two_step_policy(p_admin text, p_instructor text, p_participant text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.two_step_policy (id, admin, instructor, participant, updated_at)
  VALUES (true, p_admin, p_instructor, p_participant, now())
  ON CONFLICT (id) DO UPDATE SET admin = EXCLUDED.admin, instructor = EXCLUDED.instructor,
    participant = EXCLUDED.participant, updated_at = EXCLUDED.updated_at;
  -- Nobody can lock themselves out: whoever requires it of their own role has logged in with a code.
  IF NOT public._login_confirmed() THEN
    RAISE EXCEPTION 'Log in with an authenticator before requiring one' USING ERRCODE = 'P0001', HINT = 'two_step_own_first';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_two_step_policy(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_two_step_policy(text, text, text) TO authenticated, service_role;

-- Admins and instructors, and anybody else who has an authenticator or had one reset.
CREATE OR REPLACE FUNCTION public.get_two_step_status()
RETURNS TABLE (user_id uuid, name text, email text, is_admin boolean, is_instructor boolean,
               authenticators integer, last_reset_at timestamptz, last_reset_by text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT p.id, p.name, p.email, COALESCE(p.is_admin, false), COALESCE(p.is_instructor, false), f.n, r.created_at, r.by_name
    FROM public.profiles p
    CROSS JOIN LATERAL (SELECT count(*)::integer AS n FROM auth.mfa_factors m WHERE m.user_id = p.id AND m.status = 'verified') f
    LEFT JOIN LATERAL (
      SELECT x.created_at, COALESCE(NULLIF(b.name, ''), b.email) AS by_name
        FROM public.two_step_resets x LEFT JOIN public.profiles b ON b.id = x.reset_by
       WHERE x.user_id = p.id ORDER BY x.created_at DESC LIMIT 1) r ON true
   WHERE p.is_admin OR p.is_instructor OR f.n > 0 OR r.created_at IS NOT NULL
   ORDER BY COALESCE(p.is_admin, false) DESC, COALESCE(p.is_instructor, false) DESC, lower(COALESCE(NULLIF(p.name, ''), p.email));
END $$;
REVOKE ALL ON FUNCTION public.get_two_step_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_two_step_status() TO authenticated, service_role;

-- Removes somebody's authenticators and logs them out everywhere. Only the edge function reset-two-step-login
-- calls it: that checks the admin and tells the person by email. Gives the number removed; 0 = nothing was done.
CREATE OR REPLACE FUNCTION public.reset_two_step_login(p_target uuid, p_by uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  DELETE FROM auth.mfa_factors WHERE user_id = p_target AND status = 'verified';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RETURN 0; END IF;
  DELETE FROM auth.sessions WHERE user_id = p_target;
  DELETE FROM public.two_step_resets WHERE created_at < now() - interval '1 year';
  INSERT INTO public.two_step_resets (user_id, reset_by) VALUES (p_target, p_by);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.reset_two_step_login(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reset_two_step_login(uuid, uuid) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20270101110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
