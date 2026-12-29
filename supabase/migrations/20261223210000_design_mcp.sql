-- AI design over MCP. An admin's own AI client (e.g. Claude) reads the theme and leaves proposals
-- through the edge function design-mcp. Nothing here can change the site: a proposal is only a row that an
-- admin loads into the Design form, looks at and saves (or deletes).
--
-- The client signs in with a personal key that can do these two things and nothing else. Only the SHA-256
-- of the key is stored (the key is random with 244 bits, so a slow hash adds nothing).

CREATE TABLE IF NOT EXISTS public.design_mcp_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS design_mcp_keys_created_by ON public.design_mcp_keys (created_by);

CREATE TABLE IF NOT EXISTS public.design_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The key may be deleted while its proposals stay.
  key_id uuid REFERENCES public.design_mcp_keys(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  -- Only the fields the proposal changes, checked by _shared/designProposal.ts.
  changes jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'object' AND pg_column_size(changes) <= 8192),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS design_proposals_key ON public.design_proposals (key_id);

ALTER TABLE public.design_mcp_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.design_proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admin reads design keys" ON public.design_mcp_keys;
DROP POLICY IF EXISTS "Admin deletes design keys" ON public.design_mcp_keys;
DROP POLICY IF EXISTS "Admin reads design proposals" ON public.design_proposals;
DROP POLICY IF EXISTS "Admin deletes design proposals" ON public.design_proposals;
CREATE POLICY "Admin reads design keys" ON public.design_mcp_keys
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin deletes design keys" ON public.design_mcp_keys
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin reads design proposals" ON public.design_proposals
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin deletes design proposals" ON public.design_proposals
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));

-- No INSERT/UPDATE for anyone but the functions below. key_hash is not readable.
GRANT SELECT (id, created_by, name, created_at, expires_at, last_used_at), DELETE ON public.design_mcp_keys TO authenticated;
GRANT SELECT, DELETE ON public.design_proposals TO authenticated;
GRANT ALL ON public.design_mcp_keys, public.design_proposals TO service_role;

-- Creates a key for the caller and returns it. This is the only time it can be read.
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
  INSERT INTO design_mcp_keys (created_by, name, key_hash, expires_at)
  VALUES (auth.uid(), btrim(p_name), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), now() + interval '90 days');
  RETURN v_key;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_design_mcp_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_design_mcp_key(text) TO authenticated, service_role;

-- The id of a valid key, or NULL. A key dies with its owner's admin role.
CREATE OR REPLACE FUNCTION public.use_design_mcp_key(p_hash text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE design_mcp_keys k SET last_used_at = now()
    FROM profiles p
   WHERE k.key_hash = p_hash AND k.expires_at > now() AND p.id = k.created_by AND p.is_admin
  RETURNING k.id;
$$;

-- Stores a proposal. 'invalid_key' and 'full' are answers, not errors.
CREATE OR REPLACE FUNCTION public.add_design_proposal(p_hash text, p_name text, p_note text, p_changes jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_key uuid := use_design_mcp_key(p_hash);
BEGIN
  IF v_key IS NULL THEN RETURN 'invalid_key'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('design_proposals'));
  IF (SELECT count(*) FROM design_proposals) >= 30 THEN RETURN 'full'; END IF;
  INSERT INTO design_proposals (key_id, name, note, changes) VALUES (v_key, p_name, p_note, p_changes);
  RETURN 'saved';
END;
$$;
REVOKE EXECUTE ON FUNCTION public.use_design_mcp_key(text), public.add_design_proposal(text, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.use_design_mcp_key(text), public.add_design_proposal(text, text, text, jsonb) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223210000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
