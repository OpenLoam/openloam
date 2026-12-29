-- #390 (participant admin stage 1): a course of their own per instructor.
--
-- 1. courses.listed: a published course that is not listed is reached via its link (course page, purchase, enrollment)
--    but is not shown in the catalogue, the course block or the home page's course section. Existing courses
--    are listed. Copies for instructors are created unlisted (set by the frontend). Not a business column:
--    admin and the course's instructors may change it via existing UPDATE policies.
-- 2. courses.source_course_id: the course the copy was made from (admin "Copy to instructor"
--    or the instructor's own duplication). Only metadata for admin; grants no permissions.
--    An instructor may only point to a course they are linked to themselves, and cannot change
--    the value afterwards (trigger below). Service role (auth.uid() IS NULL) and admin are let through.

-- ── 1. Columns ───────────────────────────────────────────────────────────────
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS listed boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.courses.listed IS
  'Visas i den publika katalogen (/kurser, kursblock, startsidan). false = nås bara via länk (#390).';

ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS source_course_id uuid REFERENCES public.courses(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.courses.source_course_id IS
  'Kursen som denna kopierades från (#390). Metadata för admin, ger ingen behörighet.';

CREATE INDEX IF NOT EXISTS courses_source_course_id_idx ON public.courses (source_course_id);

-- ── 2. Protection for source_course_id ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.check_course_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.source_course_id IS DISTINCT FROM OLD.source_course_id THEN
      RAISE EXCEPTION 'Otillåtet: källkursen kan bara ändras av admin.'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- INSERT: only an own course (active instructor with a link) may be the source.
  IF NEW.source_course_id IS NOT NULL
     AND NOT (NEW.source_course_id = ANY (public.my_course_ids())) THEN
    RAISE EXCEPTION 'Otillåtet: källkursen måste vara en av dina egna kurser.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_course_source() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.check_course_source() TO service_role;

DROP TRIGGER IF EXISTS courses_check_source ON public.courses;
CREATE TRIGGER courses_check_source
  BEFORE INSERT OR UPDATE OF source_course_id ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.check_course_source();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261211150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
