import { supabase } from '@/integrations/supabase/client';

export interface CohortSeats {
  cohort_id: string;
  max_participants: number | null;
  taken: number;
}

/** Seat status for a cohort (pure function, testable). `max = null` ⇒ unlimited. */
export function seatStatus(max: number | null, taken: number): { isFull: boolean; spotsLeft: number | null } {
  if (max === null) return { isFull: false, spotsLeft: null };
  const spotsLeft = Math.max(0, max - taken);
  return { isFull: spotsLeft === 0, spotsLeft };
}

/**
 * Number of seats taken per cohort (free/paid) via RPC get_cohort_seats.
 * Do not read `enrollments` directly from public pages: RLS only shows your own rows.
 * Error (e.g. the migration has not been run) ⇒ empty list, then no seat count is shown and
 * the database still rejects the enrolment when the cohort is full.
 */
export async function fetchCohortSeats(courseId: string): Promise<Record<string, CohortSeats>> {
  const { data, error } = await supabase.rpc('get_cohort_seats' as never, { p_course: courseId } as never);
  if (error) return {};
  const byId: Record<string, CohortSeats> = {};
  for (const row of (data ?? []) as CohortSeats[]) byId[row.cohort_id] = row;
  return byId;
}

/** Error from the database's capacity trigger (hint 'cohort_full'). */
export function isCohortFullError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { hint?: string }).hint === 'cohort_full';
}
