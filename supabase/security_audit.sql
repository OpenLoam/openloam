-- ============================================================
-- Security audit (read only) — run in the Supabase SQL Editor.
-- Complements Dashboard → Advisors → Security Advisor.
-- One row per finding. An empty result for a check = nothing to report.
-- Run after every migration that creates tables, functions, views or policies.
-- ============================================================

-- 1. Tables in public WITHOUT RLS (critical: everything readable/writable via the anon key)
SELECT '1 CRITICAL: RLS off' AS check_name, c.relname::text AS object, '' AS detail
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity

UNION ALL
-- 2. SECURITY DEFINER functions anon may run (bypasses RLS!)
--    Expected: is_admin, get_event_signup_count, validate_coupon (coupon on the course/service page before sign-in),
--    get_course_outline (only titles/order in published courses)
SELECT '2 anon runs SECURITY DEFINER', p.oid::regprocedure::text,
       CASE WHEN p.prosrc ILIKE '%is_admin%' OR p.prosrc ILIKE '%auth.uid()%'
            THEN 'has an auth check' ELSE 'NO auth check in the code' END
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND p.prorettype <> 'trigger'::regtype
  AND has_function_privilege('anon', p.oid, 'EXECUTE')

UNION ALL
-- 3. SECURITY DEFINER functions all signed-in users may run without an auth check
--    Expected: the same public functions as under item 2 (except is_admin)
SELECT '3 authenticated runs SECDEF without a check', p.oid::regprocedure::text, ''
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND p.prorettype <> 'trigger'::regtype
  AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND p.prosrc NOT ILIKE '%is_admin%' AND p.prosrc NOT ILIKE '%auth.uid()%'

UNION ALL
-- 4. SECURITY DEFINER without a fixed search_path (lint 0011)
SELECT '4 SECDEF without search_path', p.oid::regprocedure::text, ''
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prosecdef
  AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) cfg WHERE cfg LIKE 'search_path=%')

UNION ALL
-- 5. Views in public that are not security_invoker (bypass RLS, lint 0010)
SELECT '5 view bypasses RLS', c.relname::text, ''
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
  AND NOT coalesce(c.reloptions::text[] @> ARRAY['security_invoker=true'], false)

UNION ALL
-- 6. Write policies that are completely open (USING/WITH CHECK true, lint 0024)
SELECT '6 open write policy', tablename || ' / ' || policyname,
       cmd || ' roles=' || array_to_string(roles, ',')
FROM pg_policies
WHERE schemaname = 'public' AND cmd <> 'SELECT'
  AND (coalesce(qual, '') = 'true' OR coalesce(with_check, '') = 'true')

UNION ALL
-- 7. Policies that trust user_metadata (the user can change it themselves, lint 0015)
SELECT '7 policy uses user_metadata', tablename || ' / ' || policyname, ''
FROM pg_policies
WHERE coalesce(qual, '') || coalesce(with_check, '') ILIKE '%user_metadata%'

UNION ALL
-- 8. All non-admin write policies on sensitive tables (review manually;
--    policies are OR:ed — a single overly generous one is enough to open the table)
SELECT '8 review write policy', tablename || ' / ' || policyname,
       cmd || ' | ' || coalesce(with_check, qual, '')
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('enrollments', 'profiles', 'payments', 'event_signups',
                    'service_purchases', 'service_bookings', 'reflections',
                    'coupons', 'campaign_leads', 'discord_user_roles', 'reviews',
                    -- the instructor role: course content and comments are now also written by non-admins
                    'courses', 'modules', 'lessons', 'cohorts', 'course_resources',
                    'reflection_comments',
                    -- the instructor's own public page
                    'instructor_pages')
  AND cmd <> 'SELECT'
  AND coalesce(qual, '') || coalesce(with_check, '') NOT ILIKE '%is_admin%'

UNION ALL
-- 10. Policies that trust the legacy column profiles.role (the column has been removed since
--     20261127100000; kept as protection against a policy with role = 'admin' being reintroduced)
SELECT '10 policy uses profiles.role', tablename || ' / ' || policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND coalesce(qual, '') || coalesce(with_check, '') ILIKE '%role = %admin%'

UNION ALL
-- 11. Columns in profiles that signed-in users may change (should only be "safe" fields)
SELECT '11 profiles writable column', column_name::text, privilege_type::text
FROM information_schema.column_privileges
WHERE table_schema = 'public' AND table_name = 'profiles'
  AND grantee = 'authenticated' AND privilege_type IN ('INSERT', 'UPDATE')

UNION ALL
-- 12. Columns anon/signed-in users may NOT read (should be empty). Add rows
--     here when a column is hidden with column privileges.
SELECT '12 CRITICAL: hidden column readable', h.tbl || '.' || h.col, r.rolname::text
FROM (VALUES ('campaigns', 'freebie_file_url'), ('design_mcp_keys', 'key_hash'), ('events', 'location_url'),
             ('services', 'booking_url'), ('services', 'cal_link_company'), ('courses', 'coaching_cal_url')) AS h(tbl, col)
CROSS JOIN (VALUES ('anon'::name), ('authenticated'::name)) AS r(rolname)
WHERE has_column_privilege(r.rolname, 'public.' || h.tbl, h.col, 'SELECT')

UNION ALL
-- 9. Storage: buckets and policies on storage.objects
SELECT '9 bucket', id::text, CASE WHEN public THEN 'PUBLIC' ELSE 'private' END
FROM storage.buckets
UNION ALL
SELECT '9 storage policy', policyname::text,
       cmd || ' roles=' || array_to_string(roles, ',') || ' | ' || coalesce(qual, with_check, '')
FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'

UNION ALL
-- 13. SECURITY DEFINER functions anon/signed-in users may run that have a uuid IN parameter
--     whose name ends in user_id, admin_id or uid (p_user_id, p_admin_id, target_user_id …).
--     Permission is always decided by auth.uid()/is_admin(), never by a parameter the caller
--     passes in themselves. A hit is only a candidate: approve it in
--     scripts/health/audit-baseline.tsv only once the function body has been reviewed.
--     OUT columns in RETURNS TABLE (e.g. user_id) do not count, only IN/INOUT/VARIADIC.
--     Approved: get_all_reflections_for_admin(p_admin_id) and get_reflections_for_lesson(…, p_user_id)
--     (the parameter is ignored since 20261126120000), delete_user(target_user_id) (the parameter is
--     the target of the deletion, permission is checked with auth.uid() in the body).
SELECT '13 SECDEF with an id parameter', p.oid::regprocedure::text,
       'parameter: ' || string_agg(a.name, ', ' ORDER BY a.i)
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
CROSS JOIN LATERAL unnest(p.proargnames) WITH ORDINALITY AS a(name, i)
WHERE n.nspname = 'public' AND p.prosecdef
  AND p.prorettype <> 'trigger'::regtype
  AND (has_function_privilege('anon', p.oid, 'EXECUTE')
       OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  AND coalesce(p.proargmodes[a.i], 'i') IN ('i', 'b', 'v')
  AND coalesce(p.proallargtypes[a.i], p.proargtypes[a.i - 1]) = 'uuid'::regtype
  AND a.name ~ '(user_id|admin_id|uid)$'
GROUP BY p.oid, p.oid::regprocedure::text

UNION ALL
-- 14. Table privileges beyond SELECT/INSERT/UPDATE/DELETE for anon, authenticated or PUBLIC
--     (TRUNCATE, TRIGGER, MAINTAIN, REFERENCES). TRUNCATE is not stopped by RLS.
--     Expected result after 20261129100000: no rows.
SELECT '14 extra table privilege', c.oid::regclass::text,
       coalesce(nullif(r.rolname, ''), 'PUBLIC') || ': ' || string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL aclexplode(c.relacl) a
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND (a.grantee = 0 OR r.rolname IN ('anon', 'authenticated'))
  AND a.privilege_type IN ('TRUNCATE', 'TRIGGER', 'MAINTAIN', 'REFERENCES')
GROUP BY c.oid, r.rolname

UNION ALL
-- 15. Sequence privileges beyond USAGE/SELECT for anon, authenticated or PUBLIC.
--     UPDATE allows setval(), and RLS does not protect sequences.
--     Expected result after 20261129160000: no rows.
SELECT '15 extra sequence privilege', c.oid::regclass::text,
       coalesce(nullif(r.rolname, ''), 'PUBLIC') || ': ' || string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL aclexplode(c.relacl) a
LEFT JOIN pg_roles r ON r.oid = a.grantee
WHERE n.nspname = 'public' AND c.relkind = 'S'
  AND (a.grantee = 0 OR r.rolname IN ('anon', 'authenticated'))
  AND a.privilege_type NOT IN ('USAGE', 'SELECT')
GROUP BY c.oid, r.rolname

ORDER BY 1, 2;
