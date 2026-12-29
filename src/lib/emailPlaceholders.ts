/**
 * Placeholders for manual emails. The values are filled in on the server, per recipient,
 * in the send-email edge function (supabase/functions/_shared/emailPlaceholders.ts: keep the list in sync,
 * src/test/emailPlaceholders.test.ts checks it).
 */
export const PLACEHOLDER_KEYS = [
  'name',
  'first_name',
  'course_title',
  'course_url',
  'course_page_url',
  'cohort_name',
  'cohort_start',
  'site_name',
  'blog_title',
  'discord_url',
  // Only in automatic emails before an event
  'event_title',
  'event_start',
  'event_url',
] as const;

export type PlaceholderKey = (typeof PLACEHOLDER_KEYS)[number];

/** The text to type in a message, e.g. `{{first_name}}`. */
export function placeholderToken(key: PlaceholderKey): string {
  return `{{${key}}}`;
}
