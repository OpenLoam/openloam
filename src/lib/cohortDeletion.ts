import { supabase } from '@/integrations/supabase/client';

/**
 * Deleting a cohort. `enrollments.cohort_id` is NOT NULL while its foreign key says
 * ON DELETE SET NULL, so the database refuses to delete a cohort that has any enrolment,
 * whatever its status. The UI counts first to explain why, but the database decides.
 */
interface DbError { code?: string; message?: string; hint?: string | null }

/**
 * All enrolment rows in the cohort, regardless of status. Throws when the count fails, so that
 * an unknown number is never taken for zero. Not a `head` request: those have no error text.
 */
export async function countCohortEnrollments(cohortId: string): Promise<number> {
  const { count, error } = await supabase
    .from('enrollments')
    .select('id', { count: 'exact' })
    .eq('cohort_id', cohortId)
    .limit(1);
  if (error) throw new Error(error.message || error.code || '');
  if (count === null) throw new Error('no count returned');
  return count;
}

/**
 * The database's answer when the cohort has enrolments. Clearing `cohort_id` is stopped either by
 * the NOT NULL constraint (23502) or, for active rows, by the trigger enforce_cohort_capacity
 * which runs first (hint 'cohort_mismatch').
 */
export function isCohortInUseError(error: DbError): boolean {
  return error.code === '23502' || error.code === '23503' || error.hint === 'cohort_mismatch';
}

export type DeleteCohortResult =
  | { status: 'deleted' }
  /** The cohort has enrolments. `count` is null when they can't be counted or seen. */
  | { status: 'in_use'; count: number | null }
  /** No row was deleted: already gone, or hidden by RLS (which gives no error). */
  | { status: 'not_deleted' }
  /** `message` is the database's own, or empty. */
  | { status: 'error'; message: string };

export async function deleteCohort(cohortId: string): Promise<DeleteCohortResult> {
  const { data, error } = await supabase.from('cohorts').delete().eq('id', cohortId).select('id');
  if (error) {
    if (!isCohortInUseError(error)) return { status: 'error', message: error.message || error.code || '' };
    const count = await countCohortEnrollments(cohortId).catch(() => null);
    return { status: 'in_use', count: count || null };
  }
  return data?.length ? { status: 'deleted' } : { status: 'not_deleted' };
}
