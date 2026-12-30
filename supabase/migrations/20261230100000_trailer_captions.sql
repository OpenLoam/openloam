-- Captions for a course trailer that is a video file (WCAG 2.1, 1.2.2).
-- `{ "lang": "en", "vtt": "WEBVTT …" }`, or NULL. The text is kept here and not as a file in Storage: it follows
-- the course when it is exported, duplicated or deleted, and nothing is ever served that a browser could run.
-- The policies on `courses` apply as before: admin and the course's instructors write, visitors read published courses.
ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS trailer_captions jsonb;

ALTER TABLE public.courses DROP CONSTRAINT IF EXISTS courses_trailer_captions_check;
ALTER TABLE public.courses ADD CONSTRAINT courses_trailer_captions_check CHECK (
  trailer_captions IS NULL OR COALESCE(
    jsonb_typeof(trailer_captions) = 'object'
    AND (trailer_captions - 'lang' - 'vtt') = '{}'::jsonb
    AND jsonb_typeof(trailer_captions->'lang') = 'string'
    AND trailer_captions->>'lang' ~ '^[a-z]{2,3}$'
    AND jsonb_typeof(trailer_captions->'vtt') = 'string'
    AND trailer_captions->>'vtt' LIKE 'WEBVTT%'
    AND length(trailer_captions->>'vtt') <= 200000,
  false)
);

-- `courses` has column privileges for reading, so a new column needs its own grant.
GRANT SELECT (trailer_captions) ON public.courses TO anon, authenticated;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261230100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
