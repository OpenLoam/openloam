/**
 * The columns of `events`, `services` and `courses` that the browser may read.
 *
 * Their meeting and booking links are hidden with column privileges (migration 20261225120100), for admin
 * too, so `select('*')` on these tables gives error 42501. Links come from `fetchMeetingLinks`.
 * New column ⇒ add it here and `GRANT SELECT (column) ... TO anon, authenticated` in its migration
 * (checked in src/lib/publicColumns.test.ts).
 */
export const HIDDEN_LINK_COLUMNS = {
  events: ['location_url'],
  services: ['booking_url', 'cal_link_company'],
  courses: ['coaching_cal_url'],
} as const;

/**
 * Readable, but not in the list below: it can be long, only a few courses have it, and a list with a column that the
 * site's database lacks would stop every course from loading. Read with `fetchTrailerCaptions`.
 */
export const COURSE_SEPARATE_COLUMN = 'trailer_captions';

export const EVENT_COLUMNS =
  'id, title, title_en, description, description_en, translations, event_type, recurrence_rule, recurrence_day, recurrence_count, recurrence_until, start_time, end_time, duration_minutes, location_type, location_name, max_participants, price_type, price_cents, currency, donation_url, is_published, discord_scheduled_event_id, created_at, updated_at';

export const SERVICE_COLUMNS =
  'id, title, title_en, slug, description, description_en, body, body_en, translations, service_type, category_id, price_cents, price_company_cents, currency, duration_minutes, max_participants, cover_image_url, video_embed_url, allow_multiple_purchases, is_published, show_on_homepage, sort_order, created_at, updated_at';

/** Worked out by the database, so it cannot be written: not in the list above, which admin copies a service with. */
export const SERVICE_COMPUTED_COLUMN = 'has_company_calendar';

export const COURSE_COLUMNS =
  'id, title, slug, description, cover_image_url, trailer_url, language, is_free, price_cents, price_company_cents, coaching_price_cents, currency, is_published, listed, certificate_mode, course_goal_enabled, source_course_id, discord_category_id, discord_structure_created_at, created_by, created_at, updated_at';
