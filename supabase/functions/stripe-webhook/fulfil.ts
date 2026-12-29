// Pure(r) logic for stripe-webhook, extracted so that it can be tested without Stripe/Deno.serve.
// The DB client is injected (supabase-js in production, an in-memory fake in the tests).

import { courseTaxBasisPatch } from './courseAmounts.ts';
import { withConsentFallback } from '../_shared/consentColumn.ts';
import { consentColumns } from '../_shared/withdrawalConsent.ts';
import { isMissingCouponIdColumn } from '../_shared/couponColumn.ts';
import { serviceTaxBasisPatch, type ServiceAmountPatch } from './serviceAmounts.ts';

export interface SessionLike {
  id: string;
  payment_status?: string | null;
  payment_intent?: string | { id: string } | null;
  amount_total?: number | null;
  amount_subtotal?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
}

// The smallest subset of supabase-js that is used here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = { from: (table: string) => any };

/** The money is with us: card payment (`paid`) or 100 % discount (`no_payment_required`).
 *  `unpaid` = delayed payment method (e.g. bank payment) that has not yet been confirmed. */
export function grantsAccess(session: Pick<SessionLike, 'payment_status'>): boolean {
  return session.payment_status === 'paid' || session.payment_status === 'no_payment_required';
}

export interface FulfilContext {
  session: SessionLike;
  userId: string;
  courseId?: string;
  serviceId?: string;
  eventId?: string;
  eventDate?: string;
  amountPaid: number;
  currency: string;
  paidAt: string;
  paymentIntentId: string | null;
  customerEmail: string | null;
}

export interface FulfilDeps {
  /** Called at most once per session: when an event signup actually went from pending → paid. */
  onEventPaid: (ctx: FulfilContext) => Promise<void> | void;
  /** Called at most once per session: when a service/course actually went from pending → paid (welcome mail etc.). */
  onPurchasePaid: (ctx: FulfilContext) => Promise<void>;
}

async function warnIfNoPaidRow(db: Db, table: string, keys: Record<string, string>, sessionId: string): Promise<void> {
  let q = db.from(table).select('user_id').eq('payment_status', 'paid');
  for (const [k, v] of Object.entries(keys)) q = q.eq(k, v);
  const { data } = await q;
  if (!data?.length) console.error(`[stripe-webhook] paid session ${sessionId} gave no transition in ${table} and there is no paid row — check manually`, keys);
}

/**
 * Amount written to `payments.amount_cents` when a paid session is completed.
 * Course purchases only: the session's `amount_total` is what was actually charged, including tax that
 * Stripe Tax added in the "prices excl. tax" mode (checkout otherwise saves the line amount before tax).
 * Services save the charged amount already at checkout and events have their own entry, so they
 * are left untouched. If `amount_total` is missing (not an integer) nothing is written and the row keeps its value.
 */
export function coursePaymentAmountPatch(
  session: Pick<SessionLike, 'amount_total'>,
  ids: Pick<FulfilContext, 'courseId' | 'serviceId' | 'eventId'>,
): { amount_cents?: number } {
  if (!ids.courseId || ids.serviceId || ids.eventId) return {};
  const total = session.amount_total;
  if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) return {};
  return { amount_cents: total };
}

/**
 * What a paid course session gives: the purchase type and cohort that were paid for, from the session's own
 * metadata. The enrollment row cannot be trusted for this, since a later checkout attempt for the same course
 * changes it before anything is paid. Values that are missing or unknown leave the row as it is.
 */
export function paidCourseGrant(metadata: SessionLike['metadata']): { purchase_type?: 'course' | 'bundle'; cohort_id?: string } {
  const type = metadata?.purchase_type;
  return {
    ...(type === 'course' || type === 'bundle' ? { purchase_type: type } : {}),
    ...(metadata?.cohort_id ? { cohort_id: metadata.cohort_id } : {}),
  };
}

/**
 * Runs an enrollment update with the paid cohort, and without it if that fails (the cohort may have been
 * deleted since the checkout): a paid purchase must never lose its access because of the cohort.
 */
async function withCohortFallback(
  grant: ReturnType<typeof paidCourseGrant>,
  sessionId: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update: (grant: ReturnType<typeof paidCourseGrant>) => PromiseLike<any>,
) {
  const res = await update(grant);
  if (!res.error || !grant.cohort_id) return res;
  console.error(`[stripe-webhook] paid session ${sessionId}: the cohort could not be set, keeping the row's own:`, res.error);
  const { cohort_id: _cohort, ...rest } = grant;
  return update(rest);
}

/** The enrollment was already paid with another session: the buyer has paid twice and needs a refund by hand. */
async function warnIfPaidTwice(db: Db, userId: string, courseId: string, sessionId: string): Promise<void> {
  const { data } = await db.from('enrollments').select('stripe_session_id')
    .eq('user_id', userId).eq('course_id', courseId).eq('payment_status', 'paid');
  const other = (data as { stripe_session_id?: string | null }[] | null)?.find((r) => r.stripe_session_id && r.stripe_session_id !== sessionId);
  if (other) console.error(`[stripe-webhook] session ${sessionId} was paid although the enrollment is already paid with ${other.stripe_session_id}: refund one of them`);
}

type EventContext = FulfilContext & { eventId: string; eventDate: string };
type SignupRow = {
  id: string; payment_status: string; stripe_session_id: string | null; amount_paid_cents: number | null;
  earlier_purchases?: { stripe_session_id?: string | null }[] | null;
};

/**
 * Gives the place for a paid event session. True when *this* call did it, false when there was nothing to do.
 * A database error is thrown, so that Stripe sends the event again.
 *
 * There is one sign-up per person and date, and it follows the latest checkout. A delayed payment can therefore arrive
 * when its sign-up belongs to a later checkout, was deleted when that one was abandoned, or went back to a purchase
 * that was refunded before both. The buyer has paid, so the place is given in all of these cases, also when the event
 * has become full (trigger enforce_event_capacity lets a paid sign-up from service_role through).
 */
async function claimEventSignup(db: Db, ctx: EventContext, consent: ReturnType<typeof consentColumns>): Promise<boolean> {
  const { session, userId, eventId, eventDate, amountPaid } = ctx;
  const key = { event_id: eventId, event_date: eventDate, user_id: userId };
  const paid = { payment_status: 'paid', amount_paid_cents: amountPaid, stripe_session_id: session.id };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const markPaid = async (where: (q: any) => any): Promise<boolean> => {
    // withConsentFallback: temporary reserve while the migration of the consent columns may be missing (see _shared/consentColumn.ts).
    const { data, error } = await withConsentFallback((withConsent) => where(db.from('event_signups')
      .update({ ...paid, ...(withConsent ? consent : {}) })
      .eq('user_id', userId).eq('event_id', eventId).eq('event_date', eventDate)).select('user_id'));
    if (error) throw new EventSignupError('update', error);
    return (data?.length ?? 0) > 0;
  };

  if (await markPaid((q) => q.eq('stripe_session_id', session.id).eq('payment_status', 'pending'))) return true;
  // A later checkout has put its own session id on the row.
  if (await markPaid((q) => q.in('payment_status', ['pending', 'failed']))) return true;

  const { data: payments, error: payErr } = await db.from('payments').select('status').eq('stripe_session_id', session.id);
  if (payErr) throw new EventSignupError('payments', payErr);
  if ((payments as { status: string }[] | null)?.[0]?.status === 'refunded') return false;

  // Every step requires that the row is as it was read. If something else changed it in between: look again.
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: rows, error: readErr } = await db.from('event_signups').select('*')
      .eq('user_id', userId).eq('event_id', eventId).eq('event_date', eventDate);
    if (readErr) throw new EventSignupError('read', readErr);
    const row = (rows as SignupRow[] | null)?.[0];

    if (!row) {
      const { error } = await withConsentFallback((withConsent) => db.from('event_signups')
        .insert({ ...key, ...paid, ...(withConsent ? consent : {}) }));
      if (!error) {
        console.log(`[stripe-webhook] session ${session.id}: the sign-up was gone and has been created again`);
        return true;
      }
      if (error.code === '23505') continue; // created by someone else in between
      if (error.code === '23503') { // the event or the account is deleted: sending the event again does not help
        console.error(`[stripe-webhook] paid session ${session.id} has no event or account any more — check manually`, key);
        return false;
      }
      throw new EventSignupError('insert', error);
    }

    if (row.stripe_session_id === session.id && row.payment_status !== 'pending') return false; // already recorded
    if (row.earlier_purchases?.some((e) => e.stripe_session_id === session.id)) return false; // recorded and refunded

    if (row.payment_status === 'refunded') {
      // As when a new checkout is started after a refund: the database keeps the refunded purchase (keep_purchased_signup).
      const { error } = await db.from('event_signups')
        .update({ payment_status: 'pending', stripe_session_id: session.id, amount_paid_cents: 0 })
        .eq('id', row.id).eq('payment_status', 'refunded');
      if (error) throw new EventSignupError('update', error);
      continue;
    }
    if (row.payment_status === 'paid') {
      if (row.stripe_session_id || (row.amount_paid_cents ?? 0) > 0) {
        console.error(`[stripe-webhook] session ${session.id} was paid although the sign-up is already paid with ${row.stripe_session_id}: refund one of them`);
        return false;
      }
      // A free sign-up, made after the event became free: the place is there, and now belongs to the purchase.
      if (await markPaid((q) => q.eq('id', row.id).eq('payment_status', 'paid').eq('amount_paid_cents', 0).is('stripe_session_id', null))) return true;
      continue;
    }
    if (await markPaid((q) => q.eq('id', row.id).in('payment_status', ['pending', 'failed']))) return true;
  }
  throw new EventSignupError('update', { message: 'the sign-up kept changing' });
}

export class EventSignupError extends Error {
  constructor(step: string, cause: { message?: string; hint?: string }) {
    super(`event_signups, ${step}: ${cause.message ?? 'database error'}${cause.hint ? ` (${cause.hint})` : ''}`);
    this.name = 'EventSignupError';
  }
}

/**
 * Gives access for a paid session. Idempotent: each row is only moved from `pending`
 * to `paid` once (conditional update), and mail/notifications are only sent if
 * *this* delivery made the move. `completed(paid)` + `async_payment_succeeded`
 * or Stripe's redeliveries therefore give no duplicate mails.
 */
export async function fulfilPaidSession(db: Db, ctx: FulfilContext, deps: FulfilDeps): Promise<{ claimed: boolean }> {
  const { session, userId, courseId, serviceId, eventId, eventDate, amountPaid, currency, paidAt, paymentIntentId } = ctx;
  let claimedService = false;
  let claimedEvent = false;
  let claimedCourse = false;
  let eventError: unknown;
  // Consent to immediate delivery: stored with the purchase. Empty for companies and 0 kr purchases.
  const consent = consentColumns(session.metadata, session.amount_total);

  if (serviceId) {
    const { data, error } = await db.from('service_purchases')
      .update({
        payment_status: 'paid', stripe_payment_intent_id: paymentIntentId,
        amount_paid_cents: amountPaid, currency_paid: currency, paid_at: paidAt,
      })
      .eq('user_id', userId).eq('service_id', serviceId).eq('stripe_session_id', session.id)
      .eq('payment_status', 'pending')
      .select('user_id');
    if (error) console.error('Failed to update service_purchase:', error);
    claimedService = !error && (data?.length ?? 0) > 0;
  }

  if (eventId && eventDate) {
    try {
      claimedEvent = await claimEventSignup(db, ctx as EventContext, consent);
    } catch (err) {
      console.error('Failed to save the event sign-up:', err);
      eventError = err;
    }
    if (claimedEvent) await deps.onEventPaid(ctx);
  }

  if (courseId) {
    const grant = paidCourseGrant(session.metadata);
    const { data, error } = await withCohortFallback(grant, session.id, (g) => db.from('enrollments')
      .update({
        ...g, payment_status: 'paid', stripe_payment_intent_id: paymentIntentId,
        amount_paid_cents: amountPaid, currency_paid: currency, paid_at: paidAt,
      })
      .eq('user_id', userId).eq('course_id', courseId).eq('stripe_session_id', session.id)
      .eq('payment_status', 'pending')
      .select('user_id'));
    if (error) console.error('Failed to update enrollment:', error);
    claimedCourse = !error && (data?.length ?? 0) > 0;
    if (!claimedCourse && !error) {
      // A new purchase attempt (create-checkout-session) overwrites stripe_session_id on an unpaid enrollment.
      // Then this session no longer matches; give access via user + course instead.
      const fb = await withCohortFallback(grant, session.id, (g) => db.from('enrollments')
        .update({
          ...g, payment_status: 'paid', stripe_session_id: session.id, stripe_payment_intent_id: paymentIntentId,
          amount_paid_cents: amountPaid, currency_paid: currency, paid_at: paidAt,
        })
        .eq('user_id', userId).eq('course_id', courseId)
        .in('payment_status', ['pending', 'failed'])
        .select('user_id'));
      if (fb.error) console.error('Failed to update enrollment (fallback):', fb.error);
      claimedCourse = !fb.error && (fb.data?.length ?? 0) > 0;
      if (!claimedCourse) {
        await warnIfNoPaidRow(db, 'enrollments', { user_id: userId, course_id: courseId }, session.id);
        await warnIfPaidTwice(db, userId, courseId, session.id);
      }
    }
  }

  // Course purchase excl. tax: original/discount on the same basis as the charged amount. The row is only read
  // while it is pending (redelivery does not recompute); read errors are logged but the delivery continues.
  let courseTaxPatch: Partial<{ original_amount_cents: number; discount_cents: number }> = {};
  if (courseId && !serviceId && !eventId) {
    const { data: payRow, error: readErr } = await db.from('payments')
      .select('status, original_amount_cents, discount_cents')
      .eq('stripe_session_id', session.id).eq('status', 'pending');
    if (readErr) console.error('Failed to read payment record:', readErr);
    else courseTaxPatch = courseTaxBasisPatch(session, payRow?.[0]);
  }

  // Service in the excl. tax mode: charged amount and original/discount on the same basis (incl. tax).
  // Only read while the row is `pending`, so a redelivery never recomputes once more.
  let servicePatch: Partial<ServiceAmountPatch> = {};
  if (serviceId) {
    const { data: pendingRows, error: readErr } = await db.from('payments')
      .select('status, original_amount_cents, discount_cents')
      .eq('stripe_session_id', session.id).eq('status', 'pending');
    if (readErr) console.error('Failed to read pending payment:', readErr);
    servicePatch = serviceTaxBasisPatch(session, pendingRows?.[0]);
  }

  // Audit log (idempotent; never overwrites a refund)
  const { error: paymentErr } = await withConsentFallback((withConsent) => db.from('payments')
    .update({
      ...servicePatch,
      status: 'completed', stripe_payment_intent_id: paymentIntentId, completed_at: paidAt,
      ...(ctx.customerEmail ? { user_email: ctx.customerEmail } : {}),
      ...coursePaymentAmountPatch(session, ctx),
      ...courseTaxPatch,
      ...(withConsent ? consent : {}),
      ...(session.metadata?.customer_type ? { customer_type: session.metadata.customer_type } : {}),
    })
    .eq('stripe_session_id', session.id)
    .neq('status', 'refunded'));
  if (paymentErr) console.error('Failed to update payment record:', paymentErr);

  if (claimedService || claimedCourse) await deps.onPurchasePaid(ctx);
  // Last, when the payment is recorded: the buyer has paid and has no place, so Stripe must send the event again.
  if (eventError) throw eventError;
  return { claimed: claimedService || claimedEvent || claimedCourse };
}

/**
 * `async_payment_failed`: the payment never went through. Only rows that are still
 * `pending` are affected (an already paid row is never touched).
 * - enrollments has the status `failed` ⇒ marked (checkout reuses the row on a new attempt).
 * - service_purchases/event_signups lack `failed` in the CHECK ⇒ the pending row is removed
 *   (event_signups reserves a seat, so this frees it; a new checkout creates a new row).
 * - payments ⇒ `failed` (or `expired` when the session expired without payment, see `paymentStatus`).
 *
 * The same cleanup is used by `checkout.session.expired` (abandoned purchases): the conditions
 * (`stripe_session_id` + `pending`) mean a paid row or a newer purchase attempt
 * with a new session is never affected, and a redelivery gives the same result.
 */
export async function failPendingSession(
  db: Db,
  ctx: Pick<FulfilContext, 'session' | 'userId' | 'courseId' | 'serviceId' | 'eventId' | 'eventDate'>,
  paymentStatus: 'failed' | 'expired' = 'failed',
): Promise<{ couponCode: string | null; couponId: string | null }> {
  const { session, userId, courseId, serviceId, eventId, eventDate } = ctx;

  if (courseId) {
    const { error } = await db.from('enrollments').update({ payment_status: 'failed' })
      .eq('user_id', userId).eq('course_id', courseId)
      .eq('stripe_session_id', session.id).eq('payment_status', 'pending');
    if (error) console.error('Failed to mark enrollment failed:', error);
  }
  if (serviceId) {
    const { error } = await db.from('service_purchases').delete()
      .eq('user_id', userId).eq('service_id', serviceId)
      .eq('stripe_session_id', session.id).eq('payment_status', 'pending');
    if (error) console.error('Failed to delete pending service_purchase:', error);
  }
  if (eventId && eventDate) {
    const { error } = await db.from('event_signups').delete()
      .eq('user_id', userId).eq('event_id', eventId).eq('event_date', eventDate)
      .eq('stripe_session_id', session.id).eq('payment_status', 'pending');
    if (error) console.error('Failed to delete pending event_signup:', error);
  }
  // Conditional update pending → failed/expired. The row we actually changed is the gate for
  // the coupon countdown: only the delivery that moves the row may release the coupon (idempotent).
  // The coupon's id is fetched too; if the column is missing (migration not run) it is tried without it, and the release
  // then happens by code. A failed attempt changes nothing (the whole call is rolled back).
  const markFailed = (cols: string) => db.from('payments').update({ status: paymentStatus })
    .eq('stripe_session_id', session.id).eq('status', 'pending')
    .select(cols);
  let { data: changed, error: payErr } = await markFailed('coupon_code, coupon_id');
  if (isMissingCouponIdColumn(payErr)) ({ data: changed, error: payErr } = await markFailed('coupon_code'));
  if (payErr) console.error(`Failed to mark payment ${paymentStatus}:`, payErr);
  type Released = { coupon_code?: string | null; coupon_id?: string | null };
  const hit = payErr ? undefined : (changed as Released[] | null)?.find((r) => r.coupon_id || r.coupon_code);
  return { couponCode: hit?.coupon_code ?? null, couponId: hit?.coupon_id ?? null };
}

/**
 * HTTP status when the session's metadata is missing (user_id + course/service/event).
 * `expired`: the session was probably created outside the platform (Payment Link etc.)
 * and there is nothing to clean up ⇒ 200, so Stripe does not redeliver for days.
 * Other session events: a paid/rejected purchase without metadata is a real error ⇒ 400.
 */
export function missingMetadataStatus(eventType: string): 200 | 400 {
  return eventType === 'checkout.session.expired' ? 200 : 400;
}
