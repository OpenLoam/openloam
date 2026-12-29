import { supabase } from '@/integrations/supabase/client';

/**
 * Who pays the per-enrolment fee for a course (migration 20261213100000): rows in
 * course_billed_instructors. Each payer pays the full fee (their own price or the standard price)
 * for every enrolment; a payer must be linked to the course (composite foreign key, error 23503)
 * and unlinking removes the payer. Only admins write. Instructors read their own rows.
 *
 * The code tolerates the migration not having run yet (Vercel deploys before the manual migration):
 * a missing table gives `available: false` and the UI offers no choice.
 */
export const COURSE_PAYERS_QUERY_KEY = ['course-fee-payers'] as const;

export type CoursePayer = { course_id: string; user_id: string };
export type CoursePayers = { available: boolean; rows: CoursePayer[] };

/** PostgREST/Postgres codes for a table that does not exist (yet). */
export function isMissingTable(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

export async function fetchCoursePayers(): Promise<CoursePayers> {
  const { data, error } = await supabase.from('course_billed_instructors').select('course_id, user_id');
  if (isMissingTable(error)) return { available: false, rows: [] };
  if (error) throw error;
  return { available: true, rows: (data ?? []) as CoursePayer[] };
}

export type SetPayerResult = { ok: true } | { ok: false; reason: 'not_linked' | 'error'; message?: string };

/** Admin: make a linked instructor pay (on) or stop paying (off) for a course. */
export async function setCoursePayer(courseId: string, userId: string, on: boolean): Promise<SetPayerResult> {
  const { error } = on
    ? await supabase.from('course_billed_instructors').insert({ course_id: courseId, user_id: userId })
    : await supabase.from('course_billed_instructors').delete().eq('course_id', courseId).eq('user_id', userId);
  if (!error || (on && error.code === '23505')) return { ok: true }; // already a payer: the goal is reached
  if (error.code === '23503') return { ok: false, reason: 'not_linked' };
  return { ok: false, reason: 'error', message: error.message };
}

/** course id ⇒ the ids of its payers. */
export function payersByCourse(rows: CoursePayer[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    const set = map.get(r.course_id) ?? new Set<string>();
    set.add(r.user_id);
    map.set(r.course_id, set);
  }
  return map;
}

/** Courses that have instructors but nobody paying: no fees are created for them. */
export function coursesWithoutPayer(
  courseIds: string[],
  links: { course_id: string; user_id: string }[],
  payers: Map<string, Set<string>>,
): string[] {
  const linked = new Set(links.map((l) => l.course_id));
  return courseIds.filter((id) => linked.has(id) && !(payers.get(id)?.size));
}
