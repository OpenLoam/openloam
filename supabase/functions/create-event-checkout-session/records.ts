// Writes the event purchase's pending rows after the Stripe session has been created.
// Broken out of index.ts so the error handling can be tested without Stripe/Deno.serve.

import { ORDER_FAILED_ERROR, undoPendingRow, writeError } from '../_shared/checkoutRecords.ts';

// The smallest possible interface to supabase-js that the function needs.
type Row = Record<string, unknown>;
type Result = PromiseLike<{ error: { message: string; hint?: string } | null }>;
export type Db = {
  from(table: string): {
    upsert(row: Row, opts: { onConflict: string }): Result;
    insert(row: Row): Result;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete(): any;
  };
};

export interface EventCheckoutRecord {
  eventId: string;
  eventDate: string;
  userId: string;
  userEmail: string | null;
  sessionId: string;
  amountCents: number;
  currency: string; // versaler, t.ex. 'SEK'
  /** Connected account when the purchase went via the platform; null/omitted = own keys. */
  stripeAccountId?: string | null;
}

export type RecordResult =
  | { ok: true }
  | { ok: false; status: number; message: string; code: string };

export async function saveEventCheckoutRecords(db: Db, r: EventCheckoutRecord): Promise<RecordResult> {
  // Both rows must be saved before the link is handed out. The payments row comes first: the registration
  // is an upsert over the buyer's previous attempt, which cannot be restored if the payments row then fails.
  const payErr = await writeError(() => db.from('payments').insert({
    user_id:           r.userId,
    stripe_session_id: r.sessionId,
    amount_cents:      r.amountCents,
    currency:          r.currency,
    purchase_type:     'event',
    status:            'pending',
    user_email:        r.userEmail,
    // The account the payment was made on. Omitted = own keys, as before.
    ...(r.stripeAccountId ? { stripe_account_id: r.stripeAccountId } : {}),
  }));
  if (payErr) {
    console.error(`payments insert error, session ${r.sessionId}:`, payErr);
    // The row may have been saved although the answer was lost.
    await undoPendingRow(db, 'payments', r.sessionId);
    return { ok: false, status: 500, message: ORDER_FAILED_ERROR, code: ORDER_FAILED_ERROR };
  }

  // The registration must be saved: without it the webhook finds no row to mark as paid.
  const { error: signupErr } = await db.from('event_signups').upsert({
    event_id:          r.eventId,
    event_date:        r.eventDate,
    user_id:           r.userId,
    payment_status:    'pending',
    stripe_session_id: r.sessionId,
    amount_paid_cents: 0,
  }, { onConflict: 'event_id,event_date,user_id' });

  if (signupErr) {
    await undoPendingRow(db, 'payments', r.sessionId);
    console.error('event_signups upsert error:', signupErr);
    // The trigger enforce_event_capacity gives hint 'event_full' when the event has become full.
    if (signupErr.hint === 'event_full') {
      return { ok: false, status: 409, message: 'Träffen är fullbokad.', code: 'event_full' };
    }
    // The same trigger gives hint 'event_ended' when the event series has ended.
    if (signupErr.hint === 'event_ended') {
      return { ok: false, status: 409, message: 'Träffserien har avslutats.', code: 'event_ended' };
    }
    // The date is not one of the event's own.
    if (signupErr.hint === 'event_date_invalid') {
      return { ok: false, status: 400, message: 'Träffen hålls inte det datumet.', code: 'event_date_invalid' };
    }
    // Paid in another tab, or paid and not confirmed yet (trigger event_signups_keep_purchased): do not take payment twice.
    if (signupErr.hint === 'signup_purchased') {
      return { ok: false, status: 409, message: 'Du är redan anmäld till detta tillfälle.', code: 'already_signed_up' };
    }
    return { ok: false, status: 500, message: 'Kunde inte spara anmälan.', code: 'signup_failed' };
  }

  return { ok: true };
}
