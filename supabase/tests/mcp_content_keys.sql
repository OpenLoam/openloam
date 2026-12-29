-- SQL test for the levels of the AI keys (migration 20261225150000; drafts are in mcp_drafts.sql). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/mcp_content_keys.sql
-- Everything is rolled back. Each check prints "OK ..." or raises. design_mcp.sql must still pass too.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
-- Row count, or the error code (and hint) of a statement run as a user. NULL = anon.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; h text;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; RESET ROLE; RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT; RESET ROLE; RETURN trim('error ' || SQLSTATE || ' ' || CASE WHEN SQLSTATE = 'P0001' THEN h ELSE '' END); END;
END $$;
CREATE FUNCTION pg_temp.h(k text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(k, 'UTF8')), 'hex') $$;
-- Runs a function that returns a key, as the admin.
CREATE FUNCTION pg_temp.key(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated; EXECUTE p_sql INTO k; RESET ROLE; RETURN k;
END $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'instr'),(3,'anna')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'instr@test.invalid';
DELETE FROM public.design_proposals; DELETE FROM public.design_mcp_keys;

\set admin '''a0000000-0000-4000-8000-000000000001'''
\set instr '''a0000000-0000-4000-8000-000000000002'''
\set anna  '''a0000000-0000-4000-8000-000000000003'''

-- A key for design only, and it works as before.
CREATE TEMP TABLE t (which text PRIMARY KEY, k text);
CREATE FUNCTION pg_temp.can(p_which text) RETURNS text LANGUAGE sql AS $$
  SELECT format('courses=%s blog=%s pages=%s design=%s unpublished=%s', r->>'courses', r->>'blog', r->>'pages', r->>'design', r->>'unpublished')
    FROM (SELECT public.use_mcp_key(pg_temp.h(k)) FROM t WHERE which = p_which) v(r) WHERE r IS NOT NULL $$;
INSERT INTO t VALUES ('design', pg_temp.key('SELECT public.create_design_mcp_key(''Old'')'));
SELECT pg_temp.expect('a design key works at the old address', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NOT NULL)::text FROM t), 'true');
SELECT pg_temp.expect('and at the new one, with design only', pg_temp.can('design'), 'courses=none blog=none pages=none design=draft unpublished=false');

-- A new key starts at no access.
INSERT INTO t VALUES ('empty', pg_temp.key('SELECT public.create_mcp_key(''Empty'', now() + interval ''1 day'')'));
SELECT pg_temp.expect('key format', (SELECT (k ~ '^mcp_[0-9a-f]{64}$')::text FROM t WHERE which = 'empty'), 'true');
SELECT pg_temp.expect('areas start at no access', pg_temp.can('empty'), 'courses=none blog=none pages=none design=none unpublished=false');
SELECT pg_temp.expect('without design it does not work at the old address', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NULL)::text FROM t WHERE which = 'empty'), 'true');
SELECT pg_temp.expect('nor can it leave a proposal', (SELECT public.add_design_proposal(pg_temp.h(k), 'P', '', '{}') FROM t WHERE which = 'empty'), 'invalid_key');

INSERT INTO t VALUES ('all', pg_temp.key('SELECT public.create_mcp_key(''  All  '', now() + interval ''365 days'', ''read'', ''read'', ''read'', ''read'', true)'));
SELECT pg_temp.expect('levels are stored', pg_temp.can('all'), 'courses=read blog=read pages=read design=read unpublished=true');
SELECT pg_temp.expect('only the hash is stored, name trimmed', (SELECT count(*)::text FROM public.design_mcp_keys d JOIN t ON d.key_hash = pg_temp.h(t.k) WHERE t.which = 'all' AND d.name = 'All'), '1');
SELECT pg_temp.expect('last used is set', (SELECT (last_used_at IS NOT NULL)::text FROM public.design_mcp_keys WHERE name = 'All'), 'true');
SELECT pg_temp.expect('design read cannot leave a proposal', (SELECT public.add_design_proposal(pg_temp.h(k), 'P', '', '{}') FROM t WHERE which = 'all'), 'not_allowed');
SELECT pg_temp.expect('an unknown key', (public.use_mcp_key(pg_temp.h('mcp_x')) IS NULL)::text, 'true');

-- Only levels that exist, and a sensible expiry date.
SELECT pg_temp.expect('refused: ' || args, pg_temp.as_user(:admin, 'SELECT public.create_mcp_key(''x'', ' || args || ')'), want)
  FROM (VALUES
    ($$now() + interval '1 day', 'draft'$$, 'error 23514'),
    ($$now() + interval '1 day', 'none', 'publish'$$, 'error 23514'),
    ($$now() + interval '1 day', 'none', 'none', 'publish'$$, 'error 23514'),
    ($$now() + interval '1 day', 'none', 'none', 'none', 'publish'$$, 'error 23514'),
    ($$now() + interval '1 day', NULL$$, 'error 23502'),
    ($$now()$$, 'error P0001 invalid_expiry'), ($$NULL$$, 'error P0001 invalid_expiry'),
    ($$now() + interval '2 years'$$, 'error P0001 invalid_expiry'), ($$'infinity'$$, 'error P0001 invalid_expiry')) v(args, want);

-- Changing levels: at once, by admin only.
CREATE FUNCTION pg_temp.upd(p_which text, p_levels text) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.update_mcp_key(%L, %s)', d.id, p_levels) FROM public.design_mcp_keys d JOIN t ON d.key_hash = pg_temp.h(t.k) WHERE t.which = p_which $$;
SELECT pg_temp.expect('admin changes levels', pg_temp.as_user(:admin, pg_temp.upd('all', $$'none', 'read', 'none', 'draft', false$$)), 'n=1');
SELECT pg_temp.expect('the new levels apply', pg_temp.can('all'), 'courses=none blog=read pages=none design=draft unpublished=false');
SELECT pg_temp.expect('design draft can now leave a proposal', (SELECT public.add_design_proposal(pg_temp.h(k), 'P', '', '{}') FROM t WHERE which = 'all'), 'saved');
SELECT pg_temp.expect('a level that does not exist', pg_temp.as_user(:admin, pg_temp.upd('all', $$'draft', 'none', 'none', 'none', false$$)), 'error 23514');
SELECT pg_temp.expect('a design key loses the design', pg_temp.as_user(:admin, pg_temp.upd('design', $$'read', 'none', 'none', 'none', false$$)), 'n=1');
SELECT pg_temp.expect('and no longer works at the old address', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NULL)::text FROM t WHERE which = 'design'), 'true');
SELECT pg_temp.expect('an unknown key cannot be changed', pg_temp.as_user(:admin, $$SELECT public.update_mcp_key(gen_random_uuid(), 'none', 'none', 'none', 'none', false)$$), 'error P0001 no_such_key');

-- Who may do what.
SELECT pg_temp.expect('admin reads the levels', pg_temp.as_user(:admin, 'SELECT name, courses_level, blog_level, pages_level, design_level, read_unpublished, expires_at, last_used_at FROM public.design_mcp_keys'), 'n=3');
SELECT pg_temp.expect('admin cannot: ' || q, pg_temp.as_user(:admin, q), 'error 42501')
  FROM unnest(ARRAY['SELECT key_hash FROM public.design_mcp_keys', 'SELECT window_calls FROM public.design_mcp_keys',
    'UPDATE public.design_mcp_keys SET read_unpublished = true', $$UPDATE public.design_mcp_keys SET expires_at = now() + interval '9 years'$$,
    $$SELECT public.use_mcp_key('x')$$]) q;
SELECT pg_temp.expect(who || ' sees no keys', pg_temp.as_user(uid::uuid, 'SELECT id, courses_level FROM public.design_mcp_keys'), 'n=0'),
       pg_temp.expect(who || ' revokes no keys', pg_temp.as_user(uid::uuid, 'DELETE FROM public.design_mcp_keys'), 'n=0'),
       pg_temp.expect(who || ' creates no key', pg_temp.as_user(uid::uuid, $$SELECT public.create_mcp_key('x', now() + interval '1 day')$$), 'error 42501'),
       pg_temp.expect(who || ' changes no key', pg_temp.as_user(uid::uuid, pg_temp.upd('all', $$'read', 'read', 'read', 'draft', true$$)), 'error 42501'),
       pg_temp.expect(who || ' uses no key', pg_temp.as_user(uid::uuid, $$SELECT public.use_mcp_key('x')$$), 'error 42501')
  FROM (VALUES ('instructor', :instr), ('participant', :anna)) v(who, uid);
SELECT pg_temp.expect('anon: ' || q, pg_temp.as_user(NULL, q), 'error 42501')
  FROM unnest(ARRAY['SELECT id FROM public.design_mcp_keys', 'DELETE FROM public.design_mcp_keys',
    $$SELECT public.create_mcp_key('x', now() + interval '1 day')$$, $$SELECT public.use_mcp_key('x')$$,
    $$SELECT public.update_mcp_key(gen_random_uuid(), 'none', 'none', 'none', 'none', false)$$]) q;

-- Rate limit: per key and minute, and it opens again.
CREATE FUNCTION pg_temp.calls(p_which text, p_n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int := 0;
BEGIN
  FOR i IN 1..p_n LOOP
    IF NOT (SELECT (public.use_mcp_key(pg_temp.h(k)) ->> 'limited')::boolean FROM t WHERE which = p_which) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n || ' of ' || p_n;
END $$;
UPDATE public.design_mcp_keys SET window_started_at = NULL, window_calls = 0;
SELECT pg_temp.expect('60 calls a minute, then it is limited', pg_temp.calls('all', 65), '60 of 65');
SELECT pg_temp.expect('another key is not affected', pg_temp.calls('empty', 1), '1 of 1');
UPDATE public.design_mcp_keys SET window_started_at = now() - interval '61 seconds';
SELECT pg_temp.expect('a minute later it opens', pg_temp.calls('all', 1), '1 of 1');

-- A key ends: owner no longer admin, expired, revoked.
SELECT set_config('request.jwt.claims', '', true); -- the role trigger refuses a signed-in user
UPDATE public.profiles SET is_admin = false WHERE id = :admin;
SELECT pg_temp.expect('the key dies with the admin role', pg_temp.can('all'), NULL);
UPDATE public.profiles SET is_admin = true WHERE id = :admin;
UPDATE public.design_mcp_keys SET expires_at = now() - interval '1 second' WHERE name = 'All';
SELECT pg_temp.expect('an expired key is not accepted', pg_temp.can('all'), NULL);
SELECT pg_temp.expect('admin revokes a key', pg_temp.as_user(:admin, $$DELETE FROM public.design_mcp_keys WHERE name = 'Empty'$$), 'n=1');
SELECT pg_temp.expect('a revoked key is dead', pg_temp.can('empty'), NULL);

DO $$ BEGIN FOR i IN 1..9 LOOP PERFORM pg_temp.key('SELECT public.create_mcp_key(''K'', now() + interval ''1 day'')'); END LOOP; END $$;
SELECT pg_temp.expect('at most 10 keys, both kinds together', pg_temp.as_user(:admin, $$SELECT public.create_mcp_key('x', now() + interval '1 day')$$), 'error P0001 too_many_keys');
SELECT pg_temp.expect('the older function counts them too', pg_temp.as_user(:admin, $$SELECT public.create_design_mcp_key('x')$$), 'error P0001 too_many_keys');
ROLLBACK;
