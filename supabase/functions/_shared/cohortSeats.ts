// Capacity for course cohorts. Checkout reserves a seat atomically via the RPC
// reserve_cohort_seat BEFORE payment (403 `cohort_full` when full); the database trigger
// enforce_cohort_capacity is the final guard for free enrollments and deliberately lets
// the webhook's paid rows through. The seat count (free/paid + pending with a live reservation)
// lives in the database, in _cohort_seats_taken().

/** Delayed payment (completed but unpaid): the reservation is extended so the seat is held until async_payment_*. */
export const ASYNC_PAYMENT_RESERVATION_DAYS = 14;

/** Checkout session lifetime. Stripe requires at least 30 minutes; one minute of margin. */
export const CHECKOUT_SESSION_MINUTES = 31;

/**
 * `expires_at` (unix seconds) for the Stripe Checkout session. Computed ONCE per checkout and used
 * both as the session's expiry and as the reservation's `seat_reserved_until` (so the reservation lasts
 * exactly as long as the session; the webhook still always lets a completed payment through).
 */
export function checkoutExpiresAt(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000) + CHECKOUT_SESSION_MINUTES * 60;
}

export const COHORT_FULL_ERROR = 'cohort_full';

/** Pure decision: is the cohort full? `max = null` ⇒ unlimited. */
export function isCohortFull(max: number | null | undefined, taken: number): boolean {
  if (max === null || max === undefined) return false;
  return taken >= max;
}

/** Taken seats = rows that `get_cohort_seats` counts (free/paid) and that are not the user's own. */
export function seatsTaken(
  rows: ReadonlyArray<{ cohort_id: string; max_participants: number | null; taken: number }> | null | undefined,
  cohortId: string,
): { max: number | null; taken: number } | null {
  const row = rows?.find((r) => r.cohort_id === cohortId);
  return row ? { max: row.max_participants, taken: row.taken } : null;
}

export function cohortFull(corsHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: COHORT_FULL_ERROR }), {
    status: 403,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** The same time as an ISO string, for the RPC parameter `p_until` (timestamptz). */
export function reservedUntilIso(expiresAtSeconds: number): string {
  return new Date(expiresAtSeconds * 1000).toISOString();
}

/**
 * Releases the seat this attempt reserved, never a newer attempt's on the same enrollment: the row must still
 * carry the time this attempt wrote. `reservedUntil` = the `p_until` given to reserve_cohort_seat. It is stored
 * unchanged: whole seconds in a timestamptz, and CHECKOUT_SESSION_MINUTES is well inside the RPC's 1–120 minutes.
 * If it still differs, nothing is released and the reservation runs out by itself.
 */
export function releaseSeatReservation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: { from: (table: string) => any },
  enrollmentId: string,
  reservedUntil: string,
): PromiseLike<{ error: { code?: string; message?: string } | null }> {
  return db.from('enrollments').update({ seat_reserved_until: null })
    .eq('id', enrollmentId).eq('seat_reserved_until', reservedUntil);
}

/**
 * Creates the Checkout session for a reserved seat. If the call fails (Stripe or the platform)
 * the reservation is released immediately so the seat is not held needlessly (it expires on its own otherwise), and
 * the error is rethrown unchanged so the function can respond with the right status.
 */
export async function createSessionOrReleaseSeat<T>(
  create: () => Promise<T>,
  releaseSeat: () => PromiseLike<unknown>,
): Promise<T> {
  try {
    return await create();
  } catch (err) {
    try {
      await releaseSeat();
    } catch (releaseErr) {
      console.error('[cohortSeats] could not release the reservation:', releaseErr);
    }
    throw err;
  }
}
