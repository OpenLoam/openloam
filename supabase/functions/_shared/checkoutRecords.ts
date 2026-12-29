// Saves what a card purchase needs in the database after its Stripe session has been created.
// The webhook marks these rows as paid: if one is missing, the buyer would pay without the purchase being
// recorded. So the payment link is only handed out when every row is saved.
//
// What the callers rely on:
// - The coupon is claimed BEFORE the Stripe session is created (couponClaim.ts). The payments row is the gate for the
//   webhook's release (failPendingSession). A failed attempt gives the use back itself, but only when its payments row
//   is gone: if the row could not be removed, the webhook does it when the session expires. So it is given back once.
// - The rows are undone BEFORE the session is expired, for the same reason.

/** The purchase could not be saved. The buyer gets no payment link and nothing is charged. */
export const ORDER_FAILED_ERROR = 'order_failed';

export function orderFailed(corsHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: ORDER_FAILED_ERROR }), {
    status: 500,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

// The smallest subset of supabase-js that is used here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
type DbError = { code?: string; message?: string } | null | undefined;

const STATUS_COLUMN = { payments: 'status', service_purchases: 'payment_status' } as const;
export type SessionTable = keyof typeof STATUS_COLUMN;

/** Code and message only: `details` from Postgres can contain the whole row, including the email address. */
function brief(err: unknown): string {
  const e = err as DbError;
  return [e?.code, e?.message].filter(Boolean).join(' ') || 'unknown error';
}

/** Runs one write. A thrown error (e.g. a lost connection) counts as a failed write. */
export async function writeError(write: () => PromiseLike<{ error: DbError }>): Promise<string | null> {
  try {
    const { error } = await write();
    return error ? brief(error) : null;
  } catch (err) {
    return brief(err);
  }
}

/** Deletes this session's row, only while it is pending. Never throws; says whether the row is gone. */
export async function undoPendingRow(db: Db, table: SessionTable, sessionId: string): Promise<boolean> {
  const failed = await writeError(() => db.from(table).delete()
    .eq('stripe_session_id', sessionId).eq(STATUS_COLUMN[table], 'pending'));
  if (failed) console.error(`[checkoutRecords] session ${sessionId}: the pending row in ${table} could not be removed:`, failed);
  return !failed;
}

/** Expires a session whose link is never handed out. Never throws: the buyer gets the error either way. */
export async function expireUnsavedSession(expire: (id: string) => Promise<void>, sessionId: string): Promise<void> {
  try {
    await expire(sessionId);
  } catch (err) {
    console.error(`[checkoutRecords] session ${sessionId} is not saved and could NOT be expired (its link was not handed out):`, brief(err));
  }
}

export interface CheckoutStep {
  /** The table the step inserts this session's row into. Omitted = nothing to undo. */
  table?: SessionTable;
  save: () => PromiseLike<{ error: DbError }>;
}

/**
 * Runs the steps in order. If one fails: undoes the rows of the steps that were run (also the failed one, whose
 * row may have been saved although the answer was lost), releases what was reserved and expires the session.
 * Returns whether everything was saved; on `false` the caller answers `orderFailed()`, never the link.
 */
export async function saveCheckoutOrAbandon(db: Db, i: {
  sessionId: string;
  steps: CheckoutStep[];
  expire: (id: string) => Promise<void>;
  /** Releases a reserved seat. */
  release?: () => PromiseLike<{ error: DbError }>;
  /** Gives the coupon back (couponClaim.ts). */
  releaseCoupon?: () => Promise<void>;
}): Promise<boolean> {
  for (const [n, step] of i.steps.entries()) {
    const failed = await writeError(step.save);
    if (!failed) continue;
    console.error(`[checkoutRecords] session ${i.sessionId}: the purchase could not be saved (${step.table ?? 'link'}):`, failed);
    let paymentGone = true;
    for (const done of i.steps.slice(0, n + 1).reverse()) {
      if (!done.table) continue;
      const gone = await undoPendingRow(db, done.table, i.sessionId);
      if (done.table === 'payments') paymentGone = gone;
    }
    if (paymentGone) await i.releaseCoupon?.();
    if (i.release) {
      const notReleased = await writeError(i.release);
      if (notReleased) console.error(`[checkoutRecords] session ${i.sessionId}: the reservation could not be released:`, notReleased);
    }
    await expireUnsavedSession(i.expire, i.sessionId);
    return false;
  }
  return true;
}
