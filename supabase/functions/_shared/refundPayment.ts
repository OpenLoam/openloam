// Moves a payments row to 'refunded' and says whether THIS call made the move.
// Stripe sends several events (refund.created, charge.refunded) with different event ids for the same
// refund, and create-refund (admin) does its own update. The event log (stripe_events)
// only stops the same event id twice, so the gate for releasing the coupon must be here: the conditional
// update (status <> 'refunded') gives only ONE caller the row back (Postgres row locking
// re-evaluates the condition for a concurrent update), and only that one may release the coupon.
import { releaseCoupon, type RpcDb } from './coupon.ts';
import { isMissingCouponIdColumn } from './couponColumn.ts';
import { markRefundedRecords, markRefundedServicePurchase, RefundDbError, type Db, type RefundedPayment, type ServiceDb } from './refundRecords.ts';

type PgError = { code?: string; message?: string } | null;
type Sel = PromiseLike<{ data: unknown; error: PgError }>;
// Minimal interface to supabase-js: update(..).eq(..).neq(..).select(..)
type Filter = { eq(c: string, v: unknown): Filter; neq(c: string, v: unknown): Filter; select(cols: string): Sel };
export type RefundPaymentDb = { from(table: string): { update(row: Record<string, unknown>): Filter } };

export type RefundedNow = { changed: boolean; couponId: string | null; couponCode: string | null };

/** `by` is the column the row is found by: 'stripe_payment_intent_id' (the webhook) or 'id' (create-refund). */
export async function markPaymentRefundedOnce(
  db: RefundPaymentDb,
  by: 'id' | 'stripe_payment_intent_id',
  value: string,
): Promise<RefundedNow> {
  const run = (cols: string) => db.from('payments')
    .update({ status: 'refunded' })
    .eq(by, value)
    .neq('status', 'refunded')
    .select(cols);
  // coupon_id: if the column is missing (migration not run) it is retried without it, and the release then happens by code.
  let { data, error } = await run('coupon_code, coupon_id');
  if (isMissingCouponIdColumn(error)) ({ data, error } = await run('coupon_code'));
  if (error) throw new RefundDbError('payments', error);
  const rows = (data as Array<{ coupon_code?: string | null; coupon_id?: string | null }> | null) ?? [];
  const hit = rows[0];
  return { changed: rows.length > 0, couponId: hit?.coupon_id ?? null, couponCode: hit?.coupon_code ?? null };
}

// Statuses where failPendingSession has already released the coupon (expired session or failed
// asynchronous payment). A later refund/sync of such a row must not release it again.
const COUPON_ALREADY_RELEASED = new Set(['failed', 'expired']);

/** Should the coupon be released when a row with status `previousStatus` is moved to 'refunded'? */
export function releasesCouponOnRefund(previousStatus: string | null | undefined): boolean {
  return !COUPON_ALREADY_RELEASED.has(previousStatus ?? '');
}

export type PaymentToRefund = RefundedPayment & { service_id: string | null; status: string };

/**
 * Everything the site does when a payment has been paid back, the same for Stripe's events and for admin ("Refund"
 * and "Sync"). Safe to run again: after a database error it is repeated from the start, and the coupon is released
 * right after the payment is moved, so that a later error can't make the retry skip it.
 */
export async function applyRefund(db: Db & RpcDb, payment: PaymentToRefund, source: string): Promise<void> {
  const refunded = await markPaymentRefundedOnce(db as unknown as RefundPaymentDb, 'id', payment.id);
  if (refunded.changed && releasesCouponOnRefund(payment.status)) await releaseCoupon(db, refunded);
  await markRefundedRecords(db, payment, source);
  await markRefundedServicePurchase(db as unknown as ServiceDb, payment, source);
}
