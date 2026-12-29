// Stripe's refund events. Called from handle.ts.
import { applyRefund, type PaymentToRefund } from '../_shared/refundPayment.ts';
import { RefundDbError, type Db } from '../_shared/refundRecords.ts';
import type { RpcDb } from '../_shared/coupon.ts';

type RefundDb = Db & RpcDb;
type PgError = { code?: string; message?: string } | null;

const REFUND_TYPES = ['refund.created', 'charge.refunded'];

/**
 * The column is added by migration 20261228100000, which is run after the functions are deployed. Until then an early
 * refund is lost, as before.
 */
function isMissingColumn(err: PgError): boolean {
  return !!err && (err.message ?? '').includes('payment_intent_id') && (err.code === '42703' || err.code === 'PGRST204');
}

async function findPayment(db: RefundDb, paymentIntentId: string): Promise<PaymentToRefund | null> {
  const { data, error } = await db.from('payments')
    .select('id, user_id, course_id, service_id, purchase_type, status, stripe_session_id, stripe_payment_intent_id')
    .eq('stripe_payment_intent_id', paymentIntentId)
    .maybeSingle();
  if (error) throw new RefundDbError('payments', error);
  return data as PaymentToRefund | null;
}

/**
 * A refund event. When no purchase has the payment yet, the payment's id is kept on the event's row in `stripe_events`:
 * Stripe can send the refund before the purchase. It can also be a payment that has nothing to do with the site.
 * Database errors are thrown, so that Stripe sends the event again.
 */
export async function handleRefundEvent(db: RefundDb, eventId: string, paymentIntentId: string): Promise<void> {
  let payment = await findPayment(db, paymentIntentId);
  if (!payment) {
    const { data, error } = await db.from('stripe_events')
      .update({ payment_intent_id: paymentIntentId }).eq('event_id', eventId).select('event_id');
    if (error && !isMissingColumn(error)) throw new RefundDbError('stripe_events', error);
    if (!error && !data?.length) throw new RefundDbError('stripe_events', { message: 'the event is not in the log' });
    // The purchase may have been recorded in the meantime, and then it did not see the row above.
    payment = await findPayment(db, paymentIntentId);
    if (!payment) return;
  }
  await applyRefund(db, payment, 'stripe-webhook');
}

/** Has a refund of this payment arrived before the purchase was recorded? */
export async function hasEarlyRefund(db: RefundDb, paymentIntentId: string | null): Promise<boolean> {
  if (!paymentIntentId) return false;
  const { data, error } = await db.from('stripe_events').select('event_id')
    .eq('payment_intent_id', paymentIntentId).in('type', REFUND_TYPES);
  if (isMissingColumn(error)) return false;
  if (error) throw new RefundDbError('stripe_events', error);
  return (data?.length ?? 0) > 0;
}

/** Carries out a refund that arrived before the purchase, once the purchase has been recorded. */
export async function applyEarlyRefund(db: RefundDb, paymentIntentId: string): Promise<void> {
  const payment = await findPayment(db, paymentIntentId);
  if (!payment) throw new RefundDbError('payments', { message: `no purchase recorded for the refunded payment ${paymentIntentId}` });
  await applyRefund(db, payment, 'stripe-webhook');
}
