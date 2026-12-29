-- SQL test for AI design over MCP (migration 20261223210000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/design_mcp.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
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
CREATE FUNCTION pg_temp.new_key(p_uid uuid, p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE k text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated; k := public.create_design_mcp_key(p_name); RESET ROLE; RETURN k;
END $$;
CREATE FUNCTION pg_temp.h(k text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(k, 'UTF8')), 'hex') $$;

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

CREATE TEMP TABLE t AS SELECT pg_temp.new_key(:admin, '  Claude  ') AS k;
SELECT pg_temp.expect('key format', (SELECT (k ~ '^design_[0-9a-f]{64}$')::text FROM t), 'true');
SELECT pg_temp.expect('only the hash is stored, name trimmed', (SELECT (d.key_hash = pg_temp.h(t.k))::text || d.name FROM public.design_mcp_keys d, t), 'trueClaude');
SELECT pg_temp.expect('90 days', (SELECT round(extract(epoch FROM expires_at - now()) / 86400)::text FROM public.design_mcp_keys), '90');
SELECT pg_temp.expect('the key is accepted and marked as used', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NOT NULL)::text FROM t), 'true');
SELECT pg_temp.expect('last used is set', (SELECT (last_used_at IS NOT NULL)::text FROM public.design_mcp_keys), 'true');
SELECT pg_temp.expect('a wrong key is not', (public.use_design_mcp_key(pg_temp.h('design_x')) IS NULL)::text, 'true');
SELECT pg_temp.expect('proposal saved', (SELECT public.add_design_proposal(pg_temp.h(k), 'P1', '', '{"shape":{"radius":4}}') FROM t), 'saved');
SELECT pg_temp.expect('proposal with a wrong key', public.add_design_proposal('x', 'P', '', '{}'), 'invalid_key');

SELECT pg_temp.expect('admin reads keys', pg_temp.as_user(:admin, 'SELECT id, name, expires_at, last_used_at FROM public.design_mcp_keys'), 'n=1');
SELECT pg_temp.expect('not even admin reads the hash', pg_temp.as_user(:admin, 'SELECT key_hash FROM public.design_mcp_keys'), 'error 42501');
SELECT pg_temp.expect('admin reads proposals', pg_temp.as_user(:admin, 'SELECT * FROM public.design_proposals'), 'n=1');
SELECT pg_temp.expect('admin cannot insert a key', pg_temp.as_user(:admin, 'INSERT INTO public.design_mcp_keys (created_by, name, key_hash, expires_at) VALUES (auth.uid(), ''x'', ''y'', now())'), 'error 42501');
SELECT pg_temp.expect('admin cannot extend a key', pg_temp.as_user(:admin, 'UPDATE public.design_mcp_keys SET expires_at = now() + interval ''9 years'''), 'error 42501');
SELECT pg_temp.expect('admin cannot insert a proposal', pg_temp.as_user(:admin, 'INSERT INTO public.design_proposals (name, changes) VALUES (''x'', ''{}'')'), 'error 42501');

SELECT pg_temp.expect(who || ' sees no keys', pg_temp.as_user(uid::uuid, 'SELECT id FROM public.design_mcp_keys'), 'n=0'),
       pg_temp.expect(who || ' sees no proposals', pg_temp.as_user(uid::uuid, 'SELECT id FROM public.design_proposals'), 'n=0'),
       pg_temp.expect(who || ' deletes no keys', pg_temp.as_user(uid::uuid, 'DELETE FROM public.design_mcp_keys'), 'n=0'),
       pg_temp.expect(who || ' deletes no proposals', pg_temp.as_user(uid::uuid, 'DELETE FROM public.design_proposals'), 'n=0'),
       pg_temp.expect(who || ' creates no key', pg_temp.as_user(uid::uuid, 'SELECT public.create_design_mcp_key(''x'')'), 'error 42501')
  FROM (VALUES ('instructor', :instr), ('participant', :anna)) v(who, uid);
SELECT pg_temp.expect('anon: ' || q, pg_temp.as_user(NULL, q), 'error 42501')
  FROM unnest(ARRAY['SELECT id FROM public.design_mcp_keys', 'SELECT id FROM public.design_proposals',
    'SELECT public.create_design_mcp_key(''x'')', 'SELECT public.use_design_mcp_key(''x'')',
    'SELECT public.add_design_proposal(''x'',''x'','''',''{}'')']) q;
SELECT pg_temp.expect('admin cannot call: ' || q, pg_temp.as_user(:admin, q), 'error 42501')
  FROM unnest(ARRAY['SELECT public.use_design_mcp_key(''x'')', 'SELECT public.add_design_proposal(''x'',''x'','''',''{}'')']) q;

SELECT set_config('request.jwt.claims', '', true); -- the role trigger refuses a signed-in user
UPDATE public.profiles SET is_admin = false WHERE id = :admin;
SELECT pg_temp.expect('the key dies with the admin role', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NULL)::text FROM t), 'true');
UPDATE public.profiles SET is_admin = true WHERE id = :admin;
UPDATE public.design_mcp_keys SET expires_at = now() - interval '1 second';
SELECT pg_temp.expect('an expired key is not accepted', (SELECT public.add_design_proposal(pg_temp.h(k), 'P', '', '{}') FROM t), 'invalid_key');

UPDATE t SET k = pg_temp.new_key(:admin, 'New');
SELECT pg_temp.expect('a new key clears expired ones', (SELECT string_agg(name, ',') FROM public.design_mcp_keys), 'New');
SELECT pg_temp.expect('the proposal stays without its key', (SELECT (key_id IS NULL)::text FROM public.design_proposals), 'true');
DO $$ BEGIN FOR i IN 1..9 LOOP PERFORM pg_temp.new_key('a0000000-0000-4000-8000-000000000001', 'K' || i); END LOOP; END $$;
SELECT pg_temp.expect('at most 10 keys', pg_temp.as_user(:admin, 'SELECT public.create_design_mcp_key(''x'')'), 'error P0001 too_many_keys');
SELECT pg_temp.expect('a name is required', (SELECT pg_temp.as_user(:admin, 'DELETE FROM public.design_mcp_keys WHERE name LIKE ''K%''') || pg_temp.as_user(:admin, 'SELECT public.create_design_mcp_key(''  '')')), 'n=9error 23514');

DO $$ DECLARE h text := (SELECT pg_temp.h(k) FROM t); BEGIN
  FOR i IN 1..29 LOOP PERFORM public.add_design_proposal(h, 'P', '', '{}'); END LOOP;
END $$;
SELECT pg_temp.expect('at most 30 proposals', (SELECT public.add_design_proposal(pg_temp.h(k), 'P', '', '{}') FROM t), 'full');
SELECT pg_temp.expect('admin deletes proposals', pg_temp.as_user(:admin, 'DELETE FROM public.design_proposals'), 'n=30');
SELECT pg_temp.expect('admin revokes the key', pg_temp.as_user(:admin, 'DELETE FROM public.design_mcp_keys'), 'n=1');
SELECT pg_temp.expect('a revoked key is dead', (SELECT (public.use_design_mcp_key(pg_temp.h(k)) IS NULL)::text FROM t), 'true');
ROLLBACK;
