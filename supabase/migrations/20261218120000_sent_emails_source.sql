-- where a logged email came from, so the admin history can filter on it.
--
-- sent_emails.source: 'manual' (Admin > Email, participant emails), 'campaign' (campaign emails),
-- 'welcome' (welcome email after enrolment) or 'automation' (reserved for stage 3).
-- Existing rows are derived where possible:
--   * campaign: rows referenced by campaign_emails.sent_email_id (exact).
--   * welcome: kursinfo mail to a course whose html carries the welcome email's heading
--     ("Välkommen till kursen!" / "Welcome to the course!", see _shared/welcomeEmail.ts). This is a
--     heuristic: a manual mail that happens to contain the same heading would be misclassified.
--   * everything else stays 'manual'.
-- The edge functions retry without the column when this migration has not been run yet.
-- RLS and grants are untouched.

ALTER TABLE public.sent_emails
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual';

ALTER TABLE public.sent_emails
  DROP CONSTRAINT IF EXISTS sent_emails_source_check;
ALTER TABLE public.sent_emails
  ADD CONSTRAINT sent_emails_source_check
  CHECK (source IN ('manual', 'campaign', 'welcome', 'automation'));

UPDATE public.sent_emails se
SET source = 'campaign'
WHERE se.source = 'manual'
  AND EXISTS (SELECT 1 FROM public.campaign_emails ce WHERE ce.sent_email_id = se.id);

UPDATE public.sent_emails
SET source = 'welcome'
WHERE source = 'manual'
  AND email_type = 'kursinfo'
  AND recipient_type = 'course'
  AND course_id IS NOT NULL
  AND (html LIKE '%Välkommen till kursen!%' OR html LIKE '%Welcome to the course!%');

-- Filtering by source and period in the history list.
CREATE INDEX IF NOT EXISTS sent_emails_source_sent_at_idx
  ON public.sent_emails (source, sent_at DESC);

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261218120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
