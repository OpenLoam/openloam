-- Sample data for a new installation: a published free course, a block page and a theme.
-- Run automatically by `supabase start` and `supabase db reset` locally.
-- Against a hosted project: `supabase db push --include-seed` (only the first time),
-- or paste the file into the SQL Editor. Idempotent — can be run several times.

-- Theme: the preset "Ljus & luftig" (src/lib/designPresets.ts). Does not overwrite
-- a theme admin has already saved.
INSERT INTO public.admin_settings (key, value)
VALUES ('design_tokens', '{"v":1,"preset":"ljus-luftig","colors":{"primary":"#4A6B57","background":"#F7F4EC","sectionBg":"#F0EADD"},"typography":{"headingFont":"lora","bodyFont":"work-sans","baseSize":17,"headingWeight":600,"headingTracking":"normal"},"shape":{"radius":16,"shadow":"soft","buttonStyle":"pill"},"layout":{"sectionSpacing":"airy","contentWidth":"normal"},"hero":{"style":"horizon"},"header":{"style":"light"}}')
ON CONFLICT (key) DO NOTHING;

-- Default language for visitors without their own choice: English in new installations.
-- Change to 'sv' here or in Admin → Settings → Default language. Does not overwrite a saved choice.
INSERT INTO public.admin_settings (key, value)
VALUES ('default_language', 'en')
ON CONFLICT (key) DO NOTHING;

-- Free course with one module and two lessons, in English like the default language.
-- Fixed ids make the seed idempotent.
INSERT INTO public.courses (id, title, slug, description, is_free, price_cents, currency, is_published, language)
VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Getting started',
  'getting-started',
  'A short free course that shows how the platform works. Edit or delete it under Admin → Courses.',
  true, 0, 'EUR', true, 'en'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.modules (id, course_id, title, position)
VALUES ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'Welcome', 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.lessons (id, module_id, title, slug, position, content_type, content_html, is_free_preview, reflection_enabled, reflection_question)
VALUES
  (
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000011',
    'How the course works', 'how-the-course-works', 0, 'text',
    '<p>Welcome! The course is made up of modules with lessons. You tick off each lesson when you are done and can follow your progress on your own page.</p>',
    true, false, NULL
  ),
  (
    '00000000-0000-4000-8000-000000000102',
    '00000000-0000-4000-8000-000000000011',
    'Your first reflection', 'your-first-reflection', 1, 'text',
    '<p>Many lessons end with a question to think about. Your answer is private unless you choose to share it with the course leader.</p>',
    false, true, 'What do you hope to get out of this course?'
  )
ON CONFLICT (id) DO NOTHING;

-- Block page, shown at /en/page/example. The format: src/lib/blocks/parse.ts.
INSERT INTO public.pages (id, slug, lang, status, title, seo_description, blocks)
VALUES (
  '00000000-0000-4000-8000-000000000201',
  'example', 'en', 'published', 'Example page',
  'An example page built from blocks.',
  '{"v":1,"blocks":[
    {"id":"seedhero01","type":"hero","props":{"title":"A page built from blocks","subtitle":"Edit or delete it under Admin → Pages.","ctaLabel":"See the courses","ctaHref":"/en/courses","align":"center"}},
    {"id":"seedtext01","type":"text","props":{"html":"<h2>How it works</h2><p>Every page is made of blocks: hero, text, image with text, button, frequently asked questions and video. The blocks follow the theme from the Design tab.</p>"}},
    {"id":"seedfaq001","type":"faq","variant":{"background":"muted","width":"narrow","spaceTop":"md","spaceBottom":"md","align":"left"},"props":{"heading":"Frequently asked questions","style":"accordion","items":[{"question":"Can I change the order of the blocks?","answer":"Yes, drag them in the list in the editor."},{"question":"Can visitors see drafts?","answer":"No, only published pages are visible."}]}},
    {"id":"seedcta001","type":"cta","props":{"heading":"Ready to start?","text":"The free course shows how the platform works.","buttonLabel":"Go to the course","buttonHref":"/en/courses/getting-started","style":"banner"}}
  ]}'::jsonb
)
ON CONFLICT (id) DO NOTHING;
