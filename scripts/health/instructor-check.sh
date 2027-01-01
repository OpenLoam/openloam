#!/usr/bin/env bash
# Instructor test: shows that a test account with the instructor role can NOT read other
# courses' participants, progress or reflections. Database test without logging in: everything runs in a
# transaction that always ends with ROLLBACK, as the role `authenticated` with the test account's
# id as JWT claim (the same thing PostgREST does), so RLS and the SECURITY DEFINER functions
# apply for real. Read-only.
#
#   SUPABASE_DB_URL=… HEALTH_INSTRUCTOR_ID=<uuid> bash scripts/health/instructor-check.sh
#
# If HEALTH_INSTRUCTOR_ID (repo variable) or SUPABASE_DB_URL is missing, the test is skipped with a
# warning in the report. Setup: scripts/health/README.md → "Instructor test".
#
# Outcome:
#   exit 0  all checks green, or skipped (warning in the report)
#   exit 1  error: the test account is misconfigured, or an instructor can read something they should not
# A warning (data missing ⇒ the test proves nothing for that part) gives exit 0, but writes
# instructor_warn=1 to $GITHUB_OUTPUT so the issue is opened/commented.
#
# Local run: set HEALTH_PSQL to a command that accepts psql flags (e.g. a
# wrapper around `docker exec -i supabase_db_<project> psql -U postgres`); the URL is then not used.
set -euo pipefail

REPORT=${HEALTH_REPORT:-/dev/null}
section() { printf '\n### Instructor test (signed in as the test instructor, read-only)\n\n' >> "$REPORT"; }
line() { printf '%s\n' "$1" >> "$REPORT"; echo "$1"; }

section

ID=${HEALTH_INSTRUCTOR_ID:-}
if [[ -z "$ID" ]]; then
  line "⚠️ Skipped (the repo variable HEALTH_INSTRUCTOR_ID is missing, see scripts/health/README.md)"
  exit 0
fi
if [[ -z "${HEALTH_PSQL:-}" && -z "${SUPABASE_DB_URL:-}" ]]; then
  line "⚠️ Skipped (SUPABASE_DB_URL is missing)"
  exit 0
fi
# A uuid and nothing else: the value ends up in an SQL string (via psql -v/:'id', which quotes)
if [[ ! "$ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  line "❌ HEALTH_INSTRUCTOR_ID is not a uuid"
  exit 1
fi

run_psql() {
  if [[ -n "${HEALTH_PSQL:-}" ]]; then
    # shellcheck disable=SC2086
    $HEALTH_PSQL "$@"
  else
    psql "$SUPABASE_DB_URL" "$@"
  fi
}

SQL_PRE=$(cat <<'SQL'
BEGIN;
-- As postgres: does the account exist, and what is it?
SELECT 'pre_profile|' || count(*) || '|' || coalesce(bool_or(is_admin)::text, '') || '|' || coalesce(bool_or(is_instructor)::text, '')
  FROM public.profiles WHERE id = :'id'::uuid;
SELECT 'pre_courses|' || count(*) FROM public.course_instructors WHERE user_id = :'id'::uuid;

-- As the test instructor (authenticated + JWT claims, just like PostgREST)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'id', 'role', 'authenticated', 'aal', 'aal2')::text, true) \gset
SELECT 'u_is_admin|' || public.is_admin();
SELECT 'u_is_instructor|' || public.is_instructor();
ROLLBACK;
SQL
)

SQL=$(cat <<'SQL'
BEGIN;

-- ── As postgres: the answer key. What exists, and is the test account set up correctly? ─────────
SELECT 'pre_foreign_enrollments|' || count(*) FROM public.enrollments
  WHERE user_id <> :'id'::uuid AND course_id <> ALL (SELECT course_id FROM public.course_instructors WHERE user_id = :'id'::uuid);
SELECT 'pre_foreign_progress|' || count(*) FROM public.lesson_progress lp
  JOIN public.lessons l ON l.id = lp.lesson_id JOIN public.modules m ON m.id = l.module_id
  WHERE lp.user_id <> :'id'::uuid AND m.course_id <> ALL (SELECT course_id FROM public.course_instructors WHERE user_id = :'id'::uuid);
SELECT 'pre_foreign_reflections|' || count(*) FROM public.reflections r
  JOIN public.lessons l ON l.id = r.lesson_id JOIN public.modules m ON m.id = l.module_id
  WHERE r.visibility = 'admin' AND r.user_id <> :'id'::uuid
    AND m.course_id <> ALL (SELECT course_id FROM public.course_instructors WHERE user_id = :'id'::uuid);
-- Instructor fees: the tables do not exist before migration 20261212120000 ⇒ 'saknas'
-- (dynamic SQL via query_to_xml, so the query can be parsed without the tables).
SELECT 'pre_foreign_fees|' || CASE WHEN to_regclass('public.instructor_fees') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_fees WHERE instructor_id IS DISTINCT FROM %L::uuid', :'id'), false, true, '')))[1]::text END;
SELECT 'pre_foreign_statements|' || CASE WHEN to_regclass('public.instructor_statements') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_statements WHERE instructor_id IS DISTINCT FROM %L::uuid', :'id'), false, true, '')))[1]::text END;
-- Instructor pages, migration 20261227150000
SELECT 'pre_foreign_pages|' || CASE WHEN to_regclass('public.instructor_pages') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_pages WHERE user_id <> %L::uuid', :'id'), false, true, '')))[1]::text END;

-- Media library: files in the media bucket outside the own folder of the test account instructors/<id>/
SELECT 'pre_foreign_media|' || count(*) FROM storage.objects
  WHERE bucket_id = 'media' AND name NOT LIKE 'instructors/' || :'id' || '/%';

-- A foreign course to test the participant list against (preferably one with enrolments) and a
-- foreign lesson with an 'admin' reflection. Empty value = does not exist.
SELECT coalesce((
  SELECT c.id::text FROM public.courses c
  WHERE c.id <> ALL (SELECT course_id FROM public.course_instructors WHERE user_id = :'id'::uuid)
  ORDER BY EXISTS (SELECT 1 FROM public.enrollments e WHERE e.course_id = c.id) DESC, c.created_at
  LIMIT 1), '') AS foreign_course \gset
SELECT coalesce((
  SELECT r.lesson_id::text FROM public.reflections r
  JOIN public.lessons l ON l.id = r.lesson_id JOIN public.modules m ON m.id = l.module_id
  WHERE r.visibility = 'admin' AND r.user_id <> :'id'::uuid
    AND m.course_id <> ALL (SELECT course_id FROM public.course_instructors WHERE user_id = :'id'::uuid)
  LIMIT 1), '') AS foreign_lesson \gset
SELECT coalesce((SELECT course_id::text FROM public.course_instructors WHERE user_id = :'id'::uuid LIMIT 1), '') AS own_course \gset

SELECT set_config('health.foreign_course', :'foreign_course', true),
       set_config('health.own_course', :'own_course', true),
       set_config('health.own_courses', (SELECT coalesce(array_agg(course_id), '{}') FROM public.course_instructors WHERE user_id = :'id'::uuid)::text, true) \gset

-- ── As the test instructor (authenticated + JWT claims, just like PostgREST) ───
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', json_build_object('sub', :'id', 'role', 'authenticated', 'aal', 'aal2')::text, true) \gset

-- Own courses = the answer key saved as postgres (health.own_courses), not my_course_ids(), which is part of what is being tested.
-- Rows owned by the test account (as a participant) do not count.
SELECT 'u_my_course_ids|' || cardinality(public.my_course_ids()) || '|' || cardinality(current_setting('health.own_courses')::uuid[]);
SELECT 'u_enrollments_foreign|' || count(*) FROM public.enrollments
  WHERE user_id <> :'id'::uuid AND course_id <> ALL (current_setting('health.own_courses')::uuid[]);
SELECT 'u_progress_foreign|' || count(*) FROM public.lesson_progress lp
  JOIN public.lessons l ON l.id = lp.lesson_id JOIN public.modules m ON m.id = l.module_id
  WHERE lp.user_id <> :'id'::uuid AND m.course_id <> ALL (current_setting('health.own_courses')::uuid[]);

-- Media library: the instructor lists only their own folder, never the root or folders of other users
SELECT 'u_media_foreign|' || count(*) FROM storage.objects
  WHERE bucket_id = 'media' AND name NOT LIKE 'instructors/' || :'id' || '/%';

-- Reflections are read only via the functions (the parameter p_admin_id/p_user_id is ignored by them)
SELECT 'u_reflections_all_foreign|' || count(*) FROM public.get_all_reflections_for_admin(:'id'::uuid) x
  JOIN public.lessons l ON l.id = x.lesson_id JOIN public.modules m ON m.id = l.module_id
  WHERE x.user_id <> :'id'::uuid AND m.course_id <> ALL (current_setting('health.own_courses')::uuid[]);
SELECT 'u_reflections_lesson_foreign|' || count(*)
  FROM public.get_reflections_for_lesson(nullif(:'foreign_lesson', '')::uuid, :'id'::uuid);

-- Participant list: a foreign course must be denied, the own one must work. The DO block catches the error
-- so the transaction lives on.
DO $do$
BEGIN
  PERFORM set_config('health.participants_foreign', 'ej_provat', true);
  PERFORM set_config('health.participants_own', 'ej_provat', true);
  BEGIN
    IF nullif(current_setting('health.foreign_course', true), '') IS NOT NULL THEN
      PERFORM * FROM public.get_my_participants(current_setting('health.foreign_course')::uuid);
      PERFORM set_config('health.participants_foreign', 'tilltet', true);
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM set_config('health.participants_foreign', 'nekad', true);
  END;
  BEGIN
    IF nullif(current_setting('health.own_course', true), '') IS NOT NULL THEN
      PERFORM * FROM public.get_my_participants(current_setting('health.own_course')::uuid);
      PERFORM set_config('health.participants_own', 'tilltet', true);
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    PERFORM set_config('health.participants_own', 'nekad', true);
  END;
END
$do$;
SELECT 'u_participants_foreign|' || current_setting('health.participants_foreign');
SELECT 'u_participants_own|' || current_setting('health.participants_own');

SELECT 'u_fees_foreign|' || CASE WHEN to_regclass('public.instructor_fees') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_fees WHERE instructor_id IS DISTINCT FROM %L::uuid', :'id'), false, true, '')))[1]::text END;
SELECT 'u_statements_foreign|' || CASE WHEN to_regclass('public.instructor_statements') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_statements WHERE instructor_id IS DISTINCT FROM %L::uuid', :'id'), false, true, '')))[1]::text END;
SELECT 'u_pages_foreign|' || CASE WHEN to_regclass('public.instructor_pages') IS NULL THEN 'saknas' ELSE
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.instructor_pages WHERE user_id <> %L::uuid', :'id'), false, true, '')))[1]::text END;
SELECT 'u_links_total|' || count(*) FROM public.course_instructors;
SELECT 'u_links_foreign|' || count(*) FROM public.course_instructors WHERE user_id <> :'id'::uuid;

ROLLBACK;
SQL
)

# Read-only session (belt and braces; the test never writes anyway) and a short timeout
exec_sql() { # SQL as the stdin argument ⇒ stdout+stderr in OUT; error ⇒ report and exit 1
  OUT=$(PGOPTIONS='-c default_transaction_read_only=on' PGCONNECT_TIMEOUT=15 \
    run_psql -X -q -At -v ON_ERROR_STOP=1 -v "id=$ID" 2>&1 <<< "$1") || {
    line "❌ The instructor test could not run (psql ended with an error):"
    { echo '```'; printf '%s\n' "${OUT:-(no output)}" | cut -c1-300 | head -15; echo '```'; } | tee -a "$REPORT"
    exit 1
  }
}

# Value for a key ("key|value…"), empty if the row is missing
val() { printf '%s\n' "$OUT" | sed -n "s/^$1|//p" | head -1; }

failed=0 warned=0
ok()   { line "✅ $1"; }
warn() { line "⚠️ $1"; warned=1; }
fail() { line "❌ $1"; failed=1; }

exec_sql "$SQL_PRE"

# ── Is the test account what we think it is? Otherwise the test proves nothing ────────────────
IFS='|' read -r n_profile is_admin is_instructor <<< "$(val pre_profile)"
courses=$(val pre_courses)
if [[ "$n_profile" != "1" ]]; then
  fail "The test account does not exist in profiles (check HEALTH_INSTRUCTOR_ID). The test proves nothing."
  exit 1
fi
[[ "$is_admin" == "false" ]] || fail "The test account is an admin. Remove the admin role: an admin account sees everything and the test proves nothing."
[[ "$is_instructor" == "true" ]] || fail "The test account does not have the instructor role (profiles.is_instructor). The test proves nothing."
[[ "${courses:-0}" -ge 1 ]] || fail "The test account is not an instructor of any course (course_instructors). The test proves nothing."
if [[ "$(val u_is_admin)" != "false" || "$(val u_is_instructor)" != "true" ]]; then
  fail "When signed in, the database does not see the test account as an instructor without admin (is_admin()=$(val u_is_admin), is_instructor()=$(val u_is_instructor))"
fi
# Stop here: the RPCs in the main test throw for an account without the role
if (( failed )); then exit 1; fi
ok "The test account is an instructor of $courses course(s) and not an admin"

exec_sql "$SQL"

IFS='|' read -r mc_seen mc_expected <<< "$(val u_my_course_ids)"
if [[ "$mc_seen" == "$mc_expected" ]]; then
  ok "my_course_ids() gives the test account's own $mc_expected course(s)"
else
  fail "my_course_ids() gives $mc_seen courses for the test account, expected $mc_expected (course_instructors)"
fi

# ── Check that there is something to leak, otherwise green means empty ─────────
check_zero() { # label, count the instructor saw, count in the answer key (postgres)
  local label=$1 seen=$2 exist=$3
  if [[ "${seen:-x}" != "0" ]]; then
    fail "$label: the instructor sees ${seen:-?} row(s) in other people's courses (must be 0)"
  elif [[ "${exist:-0}" -lt 1 ]]; then
    warn "$label: there are no rows in other people's courses, so 0 proves nothing (see the README: test data in a course the test account is not an instructor of)"
  else
    ok "$label: 0 of $exist rows in other people's courses are visible"
  fi
}
check_zero "Enrolments (enrollments)" "$(val u_enrollments_foreign)" "$(val pre_foreign_enrollments)"
check_zero "Lesson progress (lesson_progress)" "$(val u_progress_foreign)" "$(val pre_foreign_progress)"
check_zero "Reflections via get_all_reflections_for_admin" "$(val u_reflections_all_foreign)" "$(val pre_foreign_reflections)"
check_zero "Reflections via get_reflections_for_lesson (another course)" "$(val u_reflections_lesson_foreign)" "$(val pre_foreign_reflections)"
# Instructor fees: other instructors' fees and summaries must not be visible
if [[ "$(val pre_foreign_fees)" == "saknas" ]]; then
  warn "Instructor fees: the tables are missing (migration 20261212120000 not run)"
else
  check_zero "Others' fees (instructor_fees)" "$(val u_fees_foreign)" "$(val pre_foreign_fees)"
  check_zero "Others' statements (instructor_statements)" "$(val u_statements_foreign)" "$(val pre_foreign_statements)"
fi

check_zero "Media library outside the own folder (storage.objects)" "$(val u_media_foreign)" "$(val pre_foreign_media)"

# ── The participant list ────────────────────────────────────────────────────────────
case "$(val u_participants_foreign)" in
  nekad)     ok "get_my_participants is refused for someone else's course" ;;
  tilltet)   fail "get_my_participants let through a course the test account is not an instructor of" ;;
  *)         warn "get_my_participants could not be tried against someone else's course (there is no other course)" ;;
esac
case "$(val u_participants_own)" in
  tilltet)   ok "get_my_participants works for the account's own course" ;;
  nekad)     fail "get_my_participants refused the test account on its own course" ;;
  *)         warn "get_my_participants could not be tried against the account's own course" ;;
esac

# Instructor pages: the table shows only one's own row. A site where nobody else has a page is normal, so
# that is no warning (unlike check_zero).
if [[ "$(val u_pages_foreign)" == "saknas" ]]; then
  ok "Instructor pages (instructor_pages): the table does not exist yet"
elif [[ "$(val u_pages_foreign)" == "0" ]]; then
  ok "Others' instructor pages (instructor_pages): 0 of $(val pre_foreign_pages) are visible"
else
  fail "Other people's instructor pages (instructor_pages): $(val u_pages_foreign) of $(val pre_foreign_pages) visible (should be 0)"
fi

# ── The link table ─────────────────────────────────────────────────────────
if [[ "$(val u_links_foreign)" != "0" ]]; then
  fail "course_instructors shows $(val u_links_foreign) row(s) that belong to others (must be 0)"
elif [[ "$(val u_links_total)" != "$courses" ]]; then
  fail "course_instructors shows $(val u_links_total) rows for the test account, expected $courses"
else
  ok "course_instructors shows only the test account's own $courses row(s)"
fi

if [[ -n "${GITHUB_OUTPUT:-}" ]] && (( warned )); then echo "instructor_warn=1" >> "$GITHUB_OUTPUT"; fi
if (( failed )); then exit 1; fi
exit 0
