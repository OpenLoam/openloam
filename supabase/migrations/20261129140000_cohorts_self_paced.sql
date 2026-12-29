-- Self-paced: a cohort can be "self-paced" without a start date.
-- No new RLS/GRANT is needed: cohorts has table privileges (no column privileges),
-- and the policies (cohorts_select, cohorts_admin) apply to the whole row.

ALTER TABLE public.cohorts
  ADD COLUMN IF NOT EXISTS self_paced boolean NOT NULL DEFAULT false;

ALTER TABLE public.cohorts ALTER COLUMN start_date DROP NOT NULL;

-- Cohorts that are not self-paced must have a start date.
ALTER TABLE public.cohorts DROP CONSTRAINT IF EXISTS cohorts_start_date_required;
ALTER TABLE public.cohorts
  ADD CONSTRAINT cohorts_start_date_required CHECK (self_paced OR start_date IS NOT NULL);

-- Self-paced cohorts count drip from enrollment (get_drip_reminder_relative otherwise returns NULL).
ALTER TABLE public.cohorts DROP CONSTRAINT IF EXISTS cohorts_self_paced_drip;
ALTER TABLE public.cohorts
  ADD CONSTRAINT cohorts_self_paced_drip CHECK (NOT self_paced OR drip_base = 'enrolled_at');

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
