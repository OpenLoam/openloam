-- Alt text in the image blocks from #541: the trigger function on public.pages now refuses
-- publishing an image without alt text in every block where the editor does (`checks` in
-- src/lib/blocks/defs.ts), not only in imageText:
--   imageText, imageBanner  the block's image
--   gallery                 every image in `images`
--   quotes                  only what is shown: own quotes in the layout with a photo, the first quote with a text
-- The hero's background image is decorative and has no alt field.
--
-- As in the editor, only strings count, and whitespace alone is empty. The rule must never refuse
-- something the editor allows. A new block with images: src/test/pageAltText.test.ts reminds you.
--
-- No rows are touched: pages that are already published stay as they are. As before, the check runs each
-- time a row is saved as published, so such a page needs its alt text the next time it is saved.
CREATE OR REPLACE FUNCTION public.pages_enforce_publishable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  -- What String.trim() removes in JavaScript (btrim alone only removes spaces).
  ws CONSTANT text := E'\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF';
BEGIN
  IF NEW.status = 'published' THEN
    IF EXISTS (
      SELECT 1
      -- Not a list ⇒ nothing to check here; the table's CHECK refuses the row with a clear error.
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(NEW.blocks -> 'blocks') = 'array' THEN NEW.blocks -> 'blocks' ELSE '[]'::jsonb END
      ) AS top(b)
      CROSS JOIN LATERAL (
        SELECT top.b
        UNION ALL
        SELECT c FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(top.b -> 'children') = 'array' THEN top.b -> 'children' ELSE '[]'::jsonb END
        ) AS ch(c)
      ) AS blk(b)
      -- One row per image that is shown: an object with `image` and `alt`.
      CROSS JOIN LATERAL (
        SELECT blk.b -> 'props'
        WHERE blk.b ->> 'type' IN ('imageText', 'imageBanner')
        UNION ALL
        SELECT g.item
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(blk.b -> 'props' -> 'images') = 'array' THEN blk.b -> 'props' -> 'images' ELSE '[]'::jsonb END
        ) AS g(item)
        WHERE blk.b ->> 'type' = 'gallery'
        UNION ALL
        (
          SELECT q.item
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(blk.b -> 'props' -> 'items') = 'array' THEN blk.b -> 'props' -> 'items' ELSE '[]'::jsonb END
          ) WITH ORDINALITY AS q(item, n)
          WHERE blk.b ->> 'type' = 'quotes'
            AND blk.b -> 'props' ->> 'layout' = 'photo'
            AND blk.b -> 'props' ->> 'source' IS DISTINCT FROM 'reviews'
            AND jsonb_typeof(q.item -> 'text') = 'string'
            AND btrim(q.item ->> 'text', ws) <> ''
          ORDER BY q.n
          LIMIT 1
        )
      ) AS img(p)
      WHERE jsonb_typeof(img.p -> 'image') = 'string'
        AND btrim(img.p ->> 'image', ws) <> ''
        AND coalesce(CASE WHEN jsonb_typeof(img.p -> 'alt') = 'string' THEN btrim(img.p ->> 'alt', ws) END, '') = ''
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

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225160000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
