-- Block pages: pages built from blocks, edited in Admin → Pages.
--
-- `blocks` is a versioned tree: { "v": 1, "blocks": [{ id, type, props, variant?, children? }] }.
-- The format and the parser live in src/lib/blocks/ (unknown block types are skipped with a warning).
-- Published pages are publicly readable; drafts and all writes are admin-only.

CREATE TABLE IF NOT EXISTS public.pages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 100),
  lang             text NOT NULL DEFAULT 'sv' CHECK (lang IN ('sv', 'en')),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  title            text NOT NULL CHECK (length(btrim(title)) > 0),
  seo_title        text,
  seo_description  text,
  og_image_url     text CHECK (og_image_url IS NULL OR og_image_url ~* '^https?://'),
  blocks           jsonb NOT NULL DEFAULT '{"v":1,"blocks":[]}'::jsonb
                   CHECK (jsonb_typeof(blocks) = 'object' AND jsonb_typeof(blocks -> 'blocks') = 'array'),
  published_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slug, lang)
);

COMMENT ON TABLE public.pages IS 'Blocksidor (#25). blocks = { v: 1, blocks: Block[] }, se src/lib/blocks/.';

CREATE INDEX IF NOT EXISTS pages_status_idx ON public.pages (status);

-- The accessibility lock applies outside the editor too: a published page may not
-- have an image without alt text (block type imageText, on both levels of the tree).
CREATE OR REPLACE FUNCTION public.pages_enforce_publishable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'published' THEN
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(NEW.blocks -> 'blocks') AS top(b)
      CROSS JOIN LATERAL (
        SELECT top.b
        UNION ALL
        SELECT c FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(top.b -> 'children') = 'array' THEN top.b -> 'children' ELSE '[]'::jsonb END
        ) AS ch(c)
      ) AS blk(b)
      WHERE blk.b ->> 'type' = 'imageText'
        AND coalesce(btrim(blk.b -> 'props' ->> 'image'), '') <> ''
        AND coalesce(btrim(blk.b -> 'props' ->> 'alt'), '') = ''
    ) THEN
      RAISE EXCEPTION 'Bild utan alt-text kan inte publiceras'
        USING ERRCODE = '23514', HINT = 'image_alt_missing';
    END IF;
    IF NEW.published_at IS NULL THEN
      NEW.published_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pages_enforce_publishable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS pages_enforce_publishable ON public.pages;
CREATE TRIGGER pages_enforce_publishable
  BEFORE INSERT OR UPDATE ON public.pages
  FOR EACH ROW EXECUTE FUNCTION public.pages_enforce_publishable();

DROP TRIGGER IF EXISTS pages_updated_at ON public.pages;
CREATE TRIGGER pages_updated_at
  BEFORE UPDATE ON public.pages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- RLS: separate policies per operation, roles spelled out.
ALTER TABLE public.pages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pages_select_published ON public.pages;
CREATE POLICY pages_select_published ON public.pages
  FOR SELECT TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS pages_select_admin ON public.pages;
CREATE POLICY pages_select_admin ON public.pages
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS pages_insert_admin ON public.pages;
CREATE POLICY pages_insert_admin ON public.pages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS pages_update_admin ON public.pages;
CREATE POLICY pages_update_admin ON public.pages
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS pages_delete_admin ON public.pages;
CREATE POLICY pages_delete_admin ON public.pages
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- Default privileges are revoked (base schema) ⇒ explicit GRANTs.
GRANT SELECT ON public.pages TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pages TO authenticated;
GRANT ALL ON public.pages TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261121130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
