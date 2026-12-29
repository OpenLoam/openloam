-- Instructors see reviews for their own courses. Read only.
-- Added next to the existing policies (OR:ed): reviews_admin (everything for admin),
-- reviews_select (own rows or published) plus insert/update of own drafts.
-- Only submitted (`pending`) and approved (`approved`): drafts are the author's unfinished
-- text, and hidden (`hidden`) ones admin has rejected (the maintainer's decision 2026-11-28).
-- Service reviews (service_id, course_id IS NULL) never match my_course_ids().
-- No write policy: approve/hide/delete stays admin-only. GRANT SELECT already exists
-- for authenticated (the init migration).

DROP POLICY IF EXISTS "Utbildare läser omdömen i egna kurser" ON public.reviews;
CREATE POLICY "Utbildare läser omdömen i egna kurser" ON public.reviews
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_instructor())
    AND course_id = ANY ((SELECT public.my_course_ids())::uuid[])
    AND status IN ('pending', 'approved')
  );

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261128110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
