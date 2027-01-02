-- Two-step login (an authenticator app) for admins and instructors.
--
-- It is voluntary. But once an account has a verified authenticator, the password alone gives no admin or
-- instructor rights: the session must have been confirmed with a code (`aal2` in the token). The rule is in
-- the functions that every policy and RPC asks, so it also holds for direct calls to the API. What a person
-- reads about themselves as a participant does not depend on it.

-- True when the session is confirmed with a code, or the account has no authenticator to confirm with.
-- Internal: called by the functions below, which run as the owner.
CREATE OR REPLACE FUNCTION public._login_confirmed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified');
$$;
REVOKE ALL ON FUNCTION public._login_confirmed() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._login_confirmed() TO service_role;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT p.is_admin AND public._login_confirmed() FROM public.profiles p WHERE p.id = auth.uid()),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_instructor() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT (p.is_instructor OR p.is_admin) AND public._login_confirmed() FROM public.profiles p WHERE p.id = auth.uid()),
    false
  );
$$;

-- Requires the instructor role to be active, as before, and now also a confirmed login.
CREATE OR REPLACE FUNCTION public.my_course_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(array_agg(ci.course_id), '{}'::uuid[])
  FROM public.course_instructors ci
  JOIN public.profiles p ON p.id = ci.user_id
  WHERE ci.user_id = auth.uid()
    AND p.is_instructor
    AND public._login_confirmed();
$$;

-- The caller's own rights right now, for the site, the edge functions and /api. `code_needed` = the account has
-- an authenticator and this session has not been confirmed with it. Takes no parameters: only about the caller.
CREATE OR REPLACE FUNCTION public.my_access() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'is_admin', public.is_admin(),
    'is_instructor', COALESCE((SELECT p.is_instructor FROM public.profiles p WHERE p.id = auth.uid()), false)
                     AND public._login_confirmed(),
    'code_needed', auth.uid() IS NOT NULL AND NOT public._login_confirmed()
  );
$$;
REVOKE ALL ON FUNCTION public.my_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_access() TO authenticated, service_role;

-- Older functions read profiles.is_admin themselves. They ask is_admin() from now on. Only that condition is
-- changed, in the version the database has, so that nothing else in them is put back to an older text.
DO $$
DECLARE
  c_own CONSTANT text := 'exists\s*\(\s*select\s+1\s+from\s+(public\.)?profiles(\s+(as\s+)?_adm)?\s+where\s+(\w+\.)?id\s*=\s*auth\.uid\(\)\s+and\s+(\w+\.)?is_admin\s*=\s*true\s*\)';
  r record;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosrc ~* c_own
  LOOP
    EXECUTE regexp_replace(pg_get_functiondef(r.oid), c_own, 'public.is_admin()', 'gi');
  END LOOP;
END $$;

-- The same for the older policies. ALTER POLICY keeps the name, the command and the roles.
ALTER POLICY "Admin full access discord user roles" ON public.discord_user_roles USING ((SELECT public.is_admin()));
ALTER POLICY "Admin kan se alla samtycken" ON public.consents USING ((SELECT public.is_admin()));
ALTER POLICY "Admin kan se skickade mejl" ON public.sent_emails USING ((SELECT public.is_admin()));
ALTER POLICY "Admin ser alla betalningar" ON public.payments USING ((SELECT public.is_admin()));
ALTER POLICY "Admins can delete signups" ON public.event_signups USING ((SELECT public.is_admin()));
ALTER POLICY "Admins can view all signups" ON public.event_signups USING ((SELECT public.is_admin()));
ALTER POLICY "Admins can manage events" ON public.events USING ((SELECT public.is_admin()));
ALTER POLICY admin_all_campaign_actions_log ON public.campaign_actions_log USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
ALTER POLICY admin_all_campaign_emails ON public.campaign_emails USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
ALTER POLICY admin_all_campaign_items ON public.campaign_items USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
ALTER POLICY admin_all_campaigns ON public.campaigns USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
ALTER POLICY admin_only ON public.discord_channel_watch USING ((SELECT public.is_admin()));
ALTER POLICY admin_read_campaign_leads ON public.campaign_leads USING ((SELECT public.is_admin()));
ALTER POLICY "Admin kan ladda upp" ON storage.objects WITH CHECK (bucket_id = 'media' AND (SELECT public.is_admin()));
ALTER POLICY "Admin kan radera" ON storage.objects USING (bucket_id = 'media' AND (SELECT public.is_admin()));

-- The instructor's own page: the role itself is still required (is_instructor() is also true for admins).
ALTER POLICY instructor_pages_insert_own ON public.instructor_pages
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_instructor())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid())));
ALTER POLICY instructor_pages_update_own ON public.instructor_pages
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_instructor())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_instructor())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid())));

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20270101100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
