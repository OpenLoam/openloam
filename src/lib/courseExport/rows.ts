/**
 * Database rows for course, module and lesson, and the column registry for the export.
 *
 * The rows come from the generated types (`src/integrations/supabase/types.ts`,
 * see supabase/README.md). New column in the database ⇒ regenerate the types ⇒
 * the registries below give compile errors until the column has been given a decision.
 */
import type { Tables } from '@/integrations/supabase/types';

export type Attachment = { name: string; url: string; size: number; mime: string };

export type CourseRow = Tables<'courses'>;
export type ModuleRow = Tables<'modules'>;
/** `attachments` is jsonb in the database; the shape is `Attachment[]`. */
export type LessonRow = Omit<Tables<'lessons'>, 'attachments'> & {
  attachments: Attachment[] | null;
};

type Decision = 'export' | 'exclude';

/**
 * Every column must have a decision. A new column in the row above without an entry here gives
 * a compile error. 'export' ⇒ is to be read in `rowsToExport` and written in
 * `exportToRows` (tested in mapping.test.ts).
 */
// the column courses.price_company_cents (company price for invoice purchases) does not exist in the generated types
// yet. Once the types have been regenerated, `satisfies` below gives a compile error until it gets a decision: use
// `price_company_cents: 'exclude'` (business terms that belong to the installation, like is_published; the import
// already shows the course price for confirmation and the company price is set again by the admin).
export const COURSE_COLUMNS = {
  id: 'exclude',
  title: 'export',
  slug: 'export',
  description: 'export',
  cover_image_url: 'export',
  is_free: 'export',
  price_cents: 'export',
  price_company_cents: 'export', // company price excl. VAT; null = same as the private price
  currency: 'export',
  is_published: 'exclude', // an import is always unpublished
  created_at: 'exclude',
  created_by: 'exclude', // set by the database (auth.uid()) on insert
  updated_at: 'exclude',
  language: 'export',
  trailer_url: 'export',
  trailer_captions: 'export',
  certificate_mode: 'exclude', // an imported course starts without certificates
  course_goal_enabled: 'export',
  coaching_price_cents: 'export',
  coaching_cal_url: 'export',
  discord_category_id: 'exclude',
  discord_structure_created_at: 'exclude',
  listed: 'exclude', // catalogue visibility belongs to the installation
  source_course_id: 'exclude', // points to a course in this installation
} satisfies Record<keyof CourseRow, Decision>;

export const MODULE_COLUMNS = {
  id: 'exclude',
  course_id: 'exclude',
  title: 'export',
  position: 'export', // expressed as order in the array
  created_at: 'exclude',
  available_after_days: 'export',
  available_from: 'export',
  send_reminder_email: 'export',
  goals_enabled: 'export',
  discord_forum_channel_id: 'exclude',
  discord_role_id: 'exclude',
  discord_role_name: 'exclude',
} satisfies Record<keyof ModuleRow, Decision>;

export const LESSON_COLUMNS = {
  id: 'exclude',
  module_id: 'exclude',
  title: 'export',
  content_html: 'export',
  video_url: 'export',
  position: 'export', // expressed as order in the array
  is_free_preview: 'export',
  created_at: 'exclude',
  content: 'export',
  content_type: 'export',
  slug: 'export',
  coaching_booking_url: 'export',
  webinar_starts_at: 'exclude', // in the past at import (decision 2026-11-04)
  webinar_live_url: 'exclude', // in the past at import (decision 2026-11-04)
  webinar_recorded_url: 'export',
  reflection_enabled: 'export',
  reflection_question: 'export',
  attachments: 'export',
  discord_thread_id: 'exclude',
  discord_thread_enabled: 'export',
} satisfies Record<keyof LessonRow, Decision>;
