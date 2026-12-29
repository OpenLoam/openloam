-- Meeting and booking links, step 2 of 2: hide the columns.
--
-- Run it only when the site runs the version that uses get_meeting_links (step 1, 20261225120000). An older
-- version reads these tables with select=* and gets error 42501 on its events, services and course pages.
--
-- Row rules cannot hide a column, so the right to read is given per column. service_role and
-- SECURITY DEFINER functions (emails, reminders, the payment webhook) are not affected, and neither is writing.
-- A new column on these tables needs GRANT SELECT (column) ... TO anon, authenticated, and a place in
-- src/lib/publicColumns.ts.

DO $$
DECLARE
  v_table text;
  v_columns text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['events', 'services', 'courses'] LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_columns
    FROM pg_attribute a
    WHERE a.attrelid = format('public.%I', v_table)::regclass
      AND a.attnum > 0 AND NOT a.attisdropped
      AND a.attname NOT IN ('location_url', 'booking_url', 'cal_link_company', 'coaching_cal_url');
    EXECUTE format('REVOKE SELECT ON public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO anon, authenticated', v_columns, v_table);
  END LOOP;
END $$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225120100')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
