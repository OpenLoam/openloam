/**
 * Which rows in `event_signups` count as a valid sign-up.
 * The same rule as the database: `get_event_signup_count` and the trigger
 * `enforce_event_capacity` count only `payment_status = 'paid'`
 * (free/donation sign-ups get 'paid' as the default value).
 * `pending` (purchase started/abandoned) and `refunded` do not count,
 * so the buy button is shown again.
 */
export function isActiveSignup(row: { payment_status: string | null }): boolean {
  return row.payment_status === 'paid';
}

/** The dates (event_date) of the rows that are valid sign-ups. */
export function activeSignupDates(
  rows: ReadonlyArray<{ event_date: string; payment_status: string | null }>,
): Set<string> {
  return new Set(rows.filter(isActiveSignup).map(r => r.event_date));
}

/** How long we wait for the webhook after returning from Stripe before giving up. */
export const CONFIRM_TIMEOUT_MS = 30_000;
/** How often the sign-up is refetched while the payment is being confirmed. */
export const CONFIRM_POLL_MS = 2_000;

export type ConfirmationState = 'none' | 'confirming' | 'confirmed' | 'delayed';

/**
 * State of an event card after returning from Stripe (`payment=success`).
 * - none: the card is not waiting for any payment (or the row is refunded)
 * - confirming: the row is not yet `paid` (missing or `pending`) and the time has not run out
 * - confirmed: the row is `paid`
 * - delayed: the webhook has not arrived within `timeoutMs`
 */
export function confirmationState(args: {
  awaiting: boolean;
  rowStatus: string | null | undefined;
  elapsedMs: number;
  timeoutMs?: number;
}): ConfirmationState {
  const { awaiting, rowStatus, elapsedMs, timeoutMs = CONFIRM_TIMEOUT_MS } = args;
  if (!awaiting) return 'none';
  if (rowStatus === 'paid') return 'confirmed';
  if (rowStatus && rowStatus !== 'pending') return 'none';
  return elapsedMs >= timeoutMs ? 'delayed' : 'confirming';
}
