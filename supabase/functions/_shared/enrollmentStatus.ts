// Enrollments that give course access and therefore receive course mail. The same set as
// lesson RLS and the SQL functions for reminders. `invoiced` (invoice purchase) has access immediately.
// pending/failed/refunded/removed/cancelled should not receive mail.
export const ACTIVE_ENROLLMENT_STATUSES = ['free', 'paid', 'invoiced'] as const;

/** PostgREST filter `in.(…)` for the same set (edge functions that read enrollments over REST). */
export const ACTIVE_ENROLLMENT_STATUSES_IN = `in.(${ACTIVE_ENROLLMENT_STATUSES.join(',')})`;
