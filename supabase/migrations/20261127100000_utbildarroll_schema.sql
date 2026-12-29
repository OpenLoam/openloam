-- Roles step 3: schema for instructors. No RLS policies for course content
-- yet (that is the next step) — this only adds the role, the link table, helper functions,
-- protective triggers and indexes. See docs/utredning-roller.md section 4.
--
-- Deviation from the investigation: instead of courses.owner_id the link table
-- course_instructors is used, so that several instructors can run the same course.

-- ── 1. Role flag on profiles ────────────────────────────────────────────────
-- No GRANT UPDATE on the column ⇒ the user cannot change it via the REST API.
-- Admin grants the role via set_instructor() (below), service_role/SQL Editor directly.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_instructor boolean NOT NULL DEFAULT false;

-- ── 2. The trigger protecting the roles: new name, without the legacy column role ───
CREATE OR REPLACE FUNCTION public.prevent_self_role_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.is_admin IS DISTINCT FROM OLD.is_admin
      OR NEW.is_instructor IS DISTINCT FROM OLD.is_instructor)
     AND auth.uid() IS NOT NULL          -- a signed-in end user (not service role/SQL Editor)
     AND NOT public.is_admin() THEN      -- who is not an admin themselves
    RAISE EXCEPTION 'Otillåtet: is_admin/is_instructor kan inte ändras av användaren.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.prevent_self_role_escalation() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.prevent_self_role_escalation() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.prevent_self_role_escalation() TO service_role;

DROP TRIGGER IF EXISTS protect_is_admin ON public.profiles;
DROP TRIGGER IF EXISTS protect_profile_roles ON public.profiles;
CREATE TRIGGER protect_profile_roles
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_role_escalation();

DROP FUNCTION IF EXISTS public.prevent_self_admin_escalation();

-- ── 3. Remove the legacy column profiles.role ───────────────────────────────
-- No policy, view or function reads it any more (reviewed): make_admin wrote
-- it, and the trigger above has dropped it. make_admin is rewritten without role; it
-- keeps its guard (only service_role/postgres, never a signed-in session).
CREATE OR REPLACE FUNCTION public.make_admin(p_email text) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  -- Called from within a signed-in session (JWT with sub) ⇒ deny, even for admin:
  -- admin rights are granted via the admin UI, not via this function.
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_id FROM public.profiles WHERE lower(email) = lower(trim(p_email));
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Ingen profil med e-post %. Registrera kontot på sajten först.', p_email
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.profiles SET is_admin = true WHERE id = v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.make_admin(text) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.make_admin(text) TO service_role;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS role;

-- ── 4. course_instructors: which instructors run which courses ─────────────
CREATE TABLE IF NOT EXISTS public.course_instructors (
  course_id  uuid NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id)
);

CREATE INDEX IF NOT EXISTS course_instructors_user_id_idx
  ON public.course_instructors (user_id);

ALTER TABLE public.course_instructors ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.course_instructors FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.course_instructors TO authenticated;
GRANT ALL ON TABLE public.course_instructors TO service_role;

-- Only admin adds/removes (no UPDATE policy: the row has no columns to change).
DROP POLICY IF EXISTS "Admin läser utbildarkopplingar" ON public.course_instructors;
CREATE POLICY "Admin läser utbildarkopplingar" ON public.course_instructors
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Utbildare läser sina egna kopplingar" ON public.course_instructors;
CREATE POLICY "Utbildare läser sina egna kopplingar" ON public.course_instructors
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Admin lägger till utbildarkopplingar" ON public.course_instructors;
CREATE POLICY "Admin lägger till utbildarkopplingar" ON public.course_instructors
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin tar bort utbildarkopplingar" ON public.course_instructors;
CREATE POLICY "Admin tar bort utbildarkopplingar" ON public.course_instructors
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- ── 5. Helper functions ─────────────────────────────────────────────────────
-- is_instructor() = "may write course content": instructor OR admin.
CREATE OR REPLACE FUNCTION public.is_instructor() RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT is_instructor OR is_admin FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

-- All course ids the caller is an instructor for. Used as
-- course_id = ANY ((SELECT public.my_course_ids())) in policies (one lookup per statement).
-- Requires the instructor role to be active: if the role is revoked (set_instructor(…, false))
-- the list is empty and access ends everywhere, without every policy having to remember
-- to also ask is_instructor(). The links remain, so access comes back
-- if the role is granted again (the maintainer's decision 2026-11-27, #154 question 6).
CREATE OR REPLACE FUNCTION public.my_course_ids() RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(ci.course_id), '{}'::uuid[])
  FROM public.course_instructors ci
  JOIN public.profiles p ON p.id = ci.user_id
  WHERE ci.user_id = auth.uid()
    AND p.is_instructor;
$$;

CREATE OR REPLACE FUNCTION public.owns_course(p_course uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  -- Without a signed-in user (auth.uid() IS NULL) the answer is always false.
  SELECT auth.uid() IS NOT NULL AND p_course = ANY (public.my_course_ids());
$$;

-- Admin grants/revokes the role. Course links are not touched (the courses remain), but
-- my_course_ids()/owns_course() give nothing for a revoked instructor.
CREATE OR REPLACE FUNCTION public.set_instructor(p_user uuid, p_value boolean) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.profiles SET is_instructor = COALESCE(p_value, false) WHERE id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingen profil med id %', p_user USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_instructor(), public.my_course_ids(),
  public.owns_course(uuid), public.set_instructor(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_instructor(), public.my_course_ids(),
  public.owns_course(uuid), public.set_instructor(uuid, boolean) TO authenticated, service_role;

-- ── 6. The creator becomes instructor for their course ─────────────────────
-- Applies to new courses, imports and duplicates. Admin does not become instructor automatically,
-- and without a signed-in user (service_role, SQL Editor, seed) nothing is done.
CREATE OR REPLACE FUNCTION public.add_creator_as_instructor() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_instructor AND NOT is_admin
  ) THEN
    INSERT INTO public.course_instructors (course_id, user_id)
    VALUES (NEW.id, auth.uid())
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.add_creator_as_instructor() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.add_creator_as_instructor() TO service_role;

DROP TRIGGER IF EXISTS courses_add_creator_as_instructor ON public.courses;
CREATE TRIGGER courses_add_creator_as_instructor
  AFTER INSERT ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.add_creator_as_instructor();

-- ── 7. Protected columns on courses ─────────────────────────────────────────
-- Price, free flag and Discord link belong to admin. An instructor's course is free
-- (is_free = true is the column default) and can be published without a price.
--  * UPDATE of a protected column by a non-admin ⇒ error (42501), so that an attempt is visible.
--  * INSERT by a non-admin ⇒ the protected columns are forced to their defaults
--    instead of being denied. Reason: import and duplication send price
--    and Discord ID from the source course, and must work for instructors without
--    leaking price or Discord link onward. Nothing can be set via insert.
-- Service role/SQL Editor (auth.uid() IS NULL) and admin are unaffected.
CREATE OR REPLACE FUNCTION public.protect_course_commerce_columns() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_free := true;
    NEW.price_cents := 0;
    NEW.currency := 'SEK';
    NEW.coaching_price_cents := 0;
    NEW.discord_category_id := NULL;
    NEW.discord_structure_created_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.is_free IS DISTINCT FROM OLD.is_free
     OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.coaching_price_cents IS DISTINCT FROM OLD.coaching_price_cents
     OR NEW.discord_category_id IS DISTINCT FROM OLD.discord_category_id
     OR NEW.discord_structure_created_at IS DISTINCT FROM OLD.discord_structure_created_at THEN
    RAISE EXCEPTION 'Otillåtet: pris, gratisflagga och Discord-koppling kan bara ändras av admin.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_course_commerce_columns() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_course_commerce_columns() TO service_role;

DROP TRIGGER IF EXISTS courses_protect_commerce_columns ON public.courses;
CREATE TRIGGER courses_protect_commerce_columns
  BEFORE INSERT OR UPDATE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.protect_course_commerce_columns();

-- ── 8. Indexes that upcoming policies need ──────────────────────────────────
-- cohorts(course_id) already exists (idx_cohorts_course_id).
CREATE INDEX IF NOT EXISTS modules_course_id_idx ON public.modules (course_id);
CREATE INDEX IF NOT EXISTS lessons_module_id_idx ON public.lessons (module_id);
CREATE INDEX IF NOT EXISTS enrollments_course_id_idx ON public.enrollments (course_id);
CREATE INDEX IF NOT EXISTS course_resources_course_id_idx ON public.course_resources (course_id);

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261127100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
