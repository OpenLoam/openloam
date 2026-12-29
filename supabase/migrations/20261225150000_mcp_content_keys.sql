-- one key for the AI connection, with a level per area.
--
-- The keys from #274 stay in design_mcp_keys (the name is kept: proposals point to it and the site may run
-- older code for a while). Every existing key gets design = 'draft', which is exactly what it could do before,
-- and no access to anything else. Only the SHA-256 of a key is stored, as before.
--
-- The levels that exist today are in the CHECKs. Part 2 (drafts) adds 'draft' to blog and pages by replacing
-- those two constraints; no key has to change.

-- Existing rows get the default of the moment: 'draft' for design. New rows start at no access.
ALTER TABLE public.design_mcp_keys ADD COLUMN IF NOT EXISTS design_level text NOT NULL DEFAULT 'draft';
ALTER TABLE public.design_mcp_keys ALTER COLUMN design_level SET DEFAULT 'none';
ALTER TABLE public.design_mcp_keys
  ADD COLUMN IF NOT EXISTS courses_level text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS blog_level text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS pages_level text NOT NULL DEFAULT 'none',
  -- "May read unpublished content": off unless the admin ticks it.
  ADD COLUMN IF NOT EXISTS read_unpublished boolean NOT NULL DEFAULT false,
  -- Rate limit: calls in the current minute. Not readable by anyone but service_role.
  ADD COLUMN IF NOT EXISTS window_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS window_calls integer NOT NULL DEFAULT 0;

ALTER TABLE public.design_mcp_keys
  DROP CONSTRAINT IF EXISTS mcp_keys_courses_level, DROP CONSTRAINT IF EXISTS mcp_keys_blog_level,
  DROP CONSTRAINT IF EXISTS mcp_keys_pages_level, DROP CONSTRAINT IF EXISTS mcp_keys_design_level;
ALTER TABLE public.design_mcp_keys
  ADD CONSTRAINT mcp_keys_courses_level CHECK (courses_level IN ('none', 'read')),
  ADD CONSTRAINT mcp_keys_blog_level CHECK (blog_level IN ('none', 'read')),
  ADD CONSTRAINT mcp_keys_pages_level CHECK (pages_level IN ('none', 'read')),
  ADD CONSTRAINT mcp_keys_design_level CHECK (design_level IN ('none', 'read', 'draft'));

-- RLS and the admin policies are from 20261223210000. Still no INSERT/UPDATE for anyone, and key_hash is not readable.
GRANT SELECT (courses_level, blog_level, pages_level, design_level, read_unpublished)
  ON public.design_mcp_keys TO authenticated;

-- Creates a key for the caller and returns it. This is the only time it can be read.
CREATE OR REPLACE FUNCTION public.create_mcp_key(
  p_name text, p_expires_at timestamptz,
  p_courses text DEFAULT 'none', p_blog text DEFAULT 'none', p_pages text DEFAULT 'none', p_design text DEFAULT 'none',
  p_read_unpublished boolean DEFAULT false
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_key text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  -- One year, plus a day so that "the end of that day" works in every time zone.
  IF p_expires_at IS NULL OR p_expires_at <= now() OR p_expires_at > now() + interval '367 days' THEN
    RAISE EXCEPTION 'Invalid expiry date' USING ERRCODE = 'P0001', HINT = 'invalid_expiry';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('design_mcp_keys'));
  DELETE FROM design_mcp_keys WHERE expires_at < now();
  IF (SELECT count(*) FROM design_mcp_keys) >= 10 THEN
    RAISE EXCEPTION 'Too many keys' USING ERRCODE = 'P0001', HINT = 'too_many_keys';
  END IF;
  v_key := 'mcp_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  INSERT INTO design_mcp_keys (created_by, name, key_hash, expires_at, courses_level, blog_level, pages_level, design_level, read_unpublished)
  VALUES (auth.uid(), btrim(p_name), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), p_expires_at,
          p_courses, p_blog, p_pages, p_design, p_read_unpublished);
  RETURN v_key;
END;
$$;

-- Changes what a key may do, from the next call on. The expiry date cannot be moved: create a new key.
CREATE OR REPLACE FUNCTION public.update_mcp_key(
  p_key uuid, p_courses text, p_blog text, p_pages text, p_design text, p_read_unpublished boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  UPDATE design_mcp_keys
     SET courses_level = p_courses, blog_level = p_blog, pages_level = p_pages, design_level = p_design,
         read_unpublished = p_read_unpublished
   WHERE id = p_key;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such key' USING ERRCODE = 'P0001', HINT = 'no_such_key'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_mcp_key(text, timestamptz, text, text, text, text, boolean),
  public.update_mcp_key(uuid, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_mcp_key(text, timestamptz, text, text, text, text, boolean),
  public.update_mcp_key(uuid, text, text, text, text, boolean) TO authenticated, service_role;

-- What a valid key may do, or NULL. Counts the call: at most 60 per key and minute (`limited`).
-- A key dies with its owner's admin role.
CREATE OR REPLACE FUNCTION public.use_mcp_key(p_hash text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE design_mcp_keys k
     SET last_used_at = now(),
         window_started_at = CASE WHEN k.window_started_at > now() - interval '1 minute' THEN k.window_started_at ELSE now() END,
         window_calls = CASE WHEN k.window_started_at > now() - interval '1 minute' THEN least(k.window_calls, 1000) + 1 ELSE 1 END
    FROM profiles p
   WHERE k.key_hash = p_hash AND k.expires_at > now() AND p.id = k.created_by AND p.is_admin
  RETURNING jsonb_build_object(
    'courses', k.courses_level, 'blog', k.blog_level, 'pages', k.pages_level, 'design', k.design_level,
    'unpublished', k.read_unpublished, 'limited', k.window_calls > 60);
$$;
REVOKE EXECUTE ON FUNCTION public.use_mcp_key(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_mcp_key(text) TO service_role;

-- The three functions from #274, now with the design level. Same signatures, same answers for existing keys.
CREATE OR REPLACE FUNCTION public.create_design_mcp_key(p_name text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_key text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('design_mcp_keys'));
  DELETE FROM design_mcp_keys WHERE expires_at < now();
  IF (SELECT count(*) FROM design_mcp_keys) >= 10 THEN
    RAISE EXCEPTION 'Too many keys' USING ERRCODE = 'P0001', HINT = 'too_many_keys';
  END IF;
  v_key := 'design_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  INSERT INTO design_mcp_keys (created_by, name, key_hash, expires_at, design_level)
  VALUES (auth.uid(), btrim(p_name), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), now() + interval '90 days', 'draft');
  RETURN v_key;
END;
$$;

-- The id of a valid key with access to the design, or NULL. Used by the older address, design-mcp.
CREATE OR REPLACE FUNCTION public.use_design_mcp_key(p_hash text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE design_mcp_keys k SET last_used_at = now()
    FROM profiles p
   WHERE k.key_hash = p_hash AND k.expires_at > now() AND p.id = k.created_by AND p.is_admin
     AND k.design_level <> 'none'
  RETURNING k.id;
$$;

-- Stores a proposal. 'invalid_key', 'not_allowed' and 'full' are answers, not errors. The level is read
-- while use_design_mcp_key holds the key row, so a level that has been lowered applies at once.
CREATE OR REPLACE FUNCTION public.add_design_proposal(p_hash text, p_name text, p_note text, p_changes jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_key uuid := use_design_mcp_key(p_hash);
BEGIN
  IF v_key IS NULL THEN RETURN 'invalid_key'; END IF;
  IF (SELECT design_level FROM design_mcp_keys WHERE id = v_key) <> 'draft' THEN RETURN 'not_allowed'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('design_proposals'));
  IF (SELECT count(*) FROM design_proposals) >= 30 THEN RETURN 'full'; END IF;
  INSERT INTO design_proposals (key_id, name, note, changes) VALUES (v_key, p_name, p_note, p_changes);
  RETURN 'saved';
END;
$$;
-- CREATE OR REPLACE keeps the grants; repeated so that this file can be read on its own.
REVOKE EXECUTE ON FUNCTION public.create_design_mcp_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_design_mcp_key(text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.use_design_mcp_key(text), public.add_design_proposal(text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_design_mcp_key(text), public.add_design_proposal(text, text, text, jsonb) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
