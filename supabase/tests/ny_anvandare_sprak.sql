-- SQL test for migrations 20261209130000 and 20261229140000: handle_new_user sets preferred_language from
-- the sign-up, otherwise from admin_settings.default_language, otherwise 'en'.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/ny_anvandare_sprak.sql
-- Everything happens in a transaction that is rolled back. Run locally 2026-12-09 (OK).

BEGIN;

DO $$
DECLARE
  u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
  u3 uuid := gen_random_uuid(); u4 uuid := gen_random_uuid();
  u5 uuid := gen_random_uuid(); u6 uuid := gen_random_uuid();
  got text;
BEGIN
  INSERT INTO public.admin_settings (key, value) VALUES ('default_language', 'en')
    ON CONFLICT (key) DO UPDATE SET value = 'en';

  -- 1. the language from the sign-up wins
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (u1, 'a306@example.test', '{"preferred_language":"sv"}'::jsonb);
  SELECT preferred_language INTO got FROM public.profiles WHERE id = u1;
  IF got <> 'sv' THEN RAISE EXCEPTION 'FAIL: expected sv from the sign-up, got %', got; END IF;

  -- 2. without a language: the installation's default language (en)
  INSERT INTO auth.users (id, email) VALUES (u2, 'b306@example.test');
  SELECT preferred_language INTO got FROM public.profiles WHERE id = u2;
  IF got <> 'en' THEN RAISE EXCEPTION 'FAIL: expected en from default_language, got %', got; END IF;

  -- 3. default language sv
  UPDATE public.admin_settings SET value = 'sv' WHERE key = 'default_language';
  INSERT INTO auth.users (id, email, raw_user_meta_data)
    VALUES (u3, 'c306@example.test', '{"preferred_language":"spanish"}'::jsonb);
  SELECT preferred_language INTO got FROM public.profiles WHERE id = u3;
  IF got <> 'sv' THEN RAISE EXCEPTION 'FAIL: an invalid language should give the default sv, got %', got; END IF;

  -- 4. missing row: en
  DELETE FROM public.admin_settings WHERE key = 'default_language';
  INSERT INTO auth.users (id, email) VALUES (u4, 'd306@example.test');
  SELECT preferred_language INTO got FROM public.profiles WHERE id = u4;
  IF got <> 'en' THEN RAISE EXCEPTION 'FAIL: a missing setting should give en, got %', got; END IF;

  -- 5. any language code, from the sign-up and from the default language
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u5, 'e306@example.test', '{"preferred_language":"es"}'::jsonb);
  INSERT INTO public.admin_settings (key, value) VALUES ('default_language', 'de');
  INSERT INTO auth.users (id, email) VALUES (u6, 'f306@example.test');
  SELECT string_agg(preferred_language, ',' ORDER BY preferred_language) INTO got FROM public.profiles WHERE id IN (u5, u6);
  IF got IS DISTINCT FROM 'de,es' THEN RAISE EXCEPTION 'FAIL: expected de,es, got %', got; END IF;

  RAISE NOTICE 'OK handle_new_user language';
END $$;

ROLLBACK;
