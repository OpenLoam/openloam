// Links a new Stripe session to the buyer's enrollment and closes the one it replaces, so that an
// older payment page (another tab, another choice) can no longer be paid.

// The smallest subset of supabase-js that is used here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };

/**
 * The order matters: the new id is saved first. `checkout.session.expired` for the old session then no longer
 * matches the enrollment (failPendingSession), so it neither fails the new attempt nor releases its seat.
 *
 * Never throws: Stripe refuses to expire a session that is already paid or expired, and that must not stop the
 * new purchase. The webhook then gives what the paid session says (paidCourseGrant).
 *
 * `error` is only set when the new session could not be linked: the caller then gives up the purchase.
 */
export async function linkSessionAndClosePrevious(
  db: Db,
  enrollmentId: string,
  sessionId: string,
  expire: (id: string) => Promise<void>,
): Promise<{ error: { code?: string; message?: string } | null }> {
  const { data: row, error: readErr } = await db.from('enrollments').select('stripe_session_id').eq('id', enrollmentId).maybeSingle();
  if (readErr) console.error('[checkoutSessionLink] could not read the previous session:', readErr);

  // reserve_cohort_seat has just left the row `pending`. No row = it was paid, failed or deleted while Stripe was
  // called: nothing for this session to pay for, so it counts as an error.
  const { data: linked, error: updateErr } = await db.from('enrollments').update({ stripe_session_id: sessionId })
    .eq('id', enrollmentId).eq('payment_status', 'pending').select('id');
  const linkErr = updateErr ?? (linked?.length ? null : { message: 'no pending enrollment' });
  if (linkErr) {
    console.error('[checkoutSessionLink] could not link the session:', linkErr);
    return { error: linkErr };
  }

  const previous = (row as { stripe_session_id?: string | null } | null)?.stripe_session_id;
  if (!previous || previous === sessionId) return { error: null };
  try {
    await expire(previous);
  } catch (err) {
    console.warn('[checkoutSessionLink] the previous session was not closed (already paid or expired?):', err instanceof Error ? err.message : 'error');
  }
  return { error: null };
}
