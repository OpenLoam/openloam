// Enrolments that count as active participants. The same set as lesson RLS,
// the reminders and the course emails: `ACTIVE_ENROLLMENT_STATUSES` in
// supabase/functions/_shared/enrollmentStatus.ts (keep in sync).
// `invoiced` = invoice purchase by a company: access immediately, before the invoice is paid.
// pending/failed/refunded/removed/cancelled do not count. Applies to counts (number, seats left) –
// not to lists where the admin deliberately sees all statuses (the Deltagare tab with restore).
export const ACTIVE_ENROLLMENT_STATUSES = ['free', 'paid', 'invoiced'] as const;

export type ActiveEnrollmentStatus = (typeof ACTIVE_ENROLLMENT_STATUSES)[number];

export function isActiveEnrollment(status: string | null | undefined): boolean {
  return (ACTIVE_ENROLLMENT_STATUSES as readonly string[]).includes(status ?? '');
}
