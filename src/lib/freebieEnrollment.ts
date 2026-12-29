/**
 * Outcome of a campaign freebie's course enrolment. Set by the edge function
 * `claim-campaign-freebie` in `campaign_leads.freebie_enrollment_status` and sent
 * back in the response as `enrollment`. Mirrors `FreebieEnrollmentStatus` in
 * `supabase/functions/claim-campaign-freebie/handler.ts` and the CHECK constraint in
 * the migration `20261211140000_freebie_cohort_seats.sql` — keep in sync.
 */
export const FREEBIE_ENROLLMENT_STATUSES = [
  'enrolled',
  'already_enrolled',
  'no_account',
  'cohort_full',
  'no_cohort',
  'failed',
] as const;

export type FreebieEnrollmentStatus = (typeof FREEBIE_ENROLLMENT_STATUSES)[number];

/** Outcomes where a person with an account did not get a course seat; the admin needs to see them. */
export const SEAT_MISSING_STATUSES = ['cohort_full', 'no_cohort', 'failed'] as const satisfies readonly FreebieEnrollmentStatus[];

export function parseFreebieEnrollmentStatus(value: unknown): FreebieEnrollmentStatus | null {
  return typeof value === 'string' && (FREEBIE_ENROLLMENT_STATUSES as readonly string[]).includes(value)
    ? (value as FreebieEnrollmentStatus)
    : null;
}

export function isSeatMissing(value: unknown): boolean {
  const status = parseFreebieEnrollmentStatus(value);
  return status !== null && (SEAT_MISSING_STATUSES as readonly string[]).includes(status);
}
