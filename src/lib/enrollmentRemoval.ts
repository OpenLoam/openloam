import { supabase } from '@/integrations/supabase/client';

/**
 * Soft removal of participants from a course. Hiding in the UI, not access control:
 * the RPCs remove_enrollment/restore_enrollment (admin or the course's instructor) and RLS are the boundary.
 */

export type EnrollmentAction = 'remove' | 'restore';

/**
 * Which action an enrolment with a given status offers. Only active ones (free/paid/invoiced) can be removed and
 * only 'removed' can be restored; pending/failed/refunded/cancelled have no button (nothing to remove,
 * and refunded ones must never be lifted back to paid).
 */
export function enrollmentAction(status: string | null | undefined): EnrollmentAction | null {
  if (status === 'free' || status === 'paid' || status === 'invoiced') return 'remove';
  if (status === 'removed') return 'restore';
  return null;
}

/** Removing a paid enrolment gives no refund: the dialog warns and refers to Betalningar. */
export function needsRefundWarning(action: EnrollmentAction, status: string | null | undefined): boolean {
  return action === 'remove' && status === 'paid';
}

/**
 * Removes/restores the participant and cleans up the Discord role on removal.
 * The Discord step is best effort: errors (e.g. integration_not_configured, 503) are ignored
 * because access is already gone in the database.
 */
export async function setEnrollmentRemoved(action: EnrollmentAction, courseId: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc(action === 'remove' ? 'remove_enrollment' : 'restore_enrollment', {
    p_course: courseId,
    p_user: userId,
  });
  if (error) throw new Error(error.message);

  if (action === 'remove') {
    try {
      await supabase.functions.invoke('discord-remove-enrollment-role', { body: { courseId, userId } });
    } catch (e) {
      console.warn('discord-remove-enrollment-role failed:', e);
    }
  }
}
