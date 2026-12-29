// Marks the purchase's follow-up rows as refunded after the payments row has been updated.
// Shared by create-refund (admin) and stripe-webhook (refund in the Stripe Dashboard).
// Broken out of index.ts so it can be tested without Stripe/Deno.serve.

// A database error is thrown, so that Stripe sends the event again. Every step can be repeated: a row that
// already is right is not changed.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = { from(table: string): any };

export interface RefundedPayment {
  id: string;
  user_id: string | null;
  course_id: string | null;
  purchase_type: string | null;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
}

export class RefundDbError extends Error {
  constructor(step: string, cause: { message?: string }) {
    super(`${step}: ${cause.message ?? 'database error'}`);
    this.name = 'RefundDbError';
  }
}

// `source` only controls the log prefix.
export async function markRefundedRecords(db: Db, p: RefundedPayment, source = 'create-refund'): Promise<void> {
  // Pseudonymized purchase (account deleted): enrollments were deleted with the account, nothing to update.
  if (!p.user_id) return;
  if (p.purchase_type === 'event') {
    // Event purchases have no course_id; the signup is reached via the Stripe session (shared with the payments row).
    if (!p.stripe_session_id) {
      console.error(`${source}: event purchase without stripe_session_id, event_signups is left as it is`);
      return;
    }
    const { error } = await db.from('event_signups')
      .update({ payment_status: 'refunded' })
      .eq('user_id', p.user_id)
      .eq('stripe_session_id', p.stripe_session_id)
      .in('payment_status', ['paid', 'pending']);
    if (error) throw new RefundDbError('event_signups', error);
    return;
  }
  // Course/bundle. Without course_id (e.g. a service) there is no enrollment to update.
  if (p.course_id) await markRefundedEnrollment(db, p as RefundedPayment & { user_id: string; course_id: string }, source);
}

type EnrollmentRow = { id: string; payment_status: string; stripe_session_id: string | null; stripe_payment_intent_id: string | null };
type CoursePaymentRow = {
  id: string; status: string; purchase_type: string; stripe_session_id: string | null; stripe_payment_intent_id: string | null;
  amount_cents: number; currency: string; completed_at: string | null;
};

/** Was the enrollment paid with this payment? Null = one of them has no Stripe id (older rows). */
function paidWith(e: EnrollmentRow, p: Pick<RefundedPayment, 'stripe_session_id' | 'stripe_payment_intent_id'>): boolean | null {
  if (e.stripe_session_id && p.stripe_session_id) return e.stripe_session_id === p.stripe_session_id;
  if (e.stripe_payment_intent_id && p.stripe_payment_intent_id) return e.stripe_payment_intent_id === p.stripe_payment_intent_id;
  return null;
}

/**
 * There is one enrollment per person and course, but it can have been paid more than once. The access goes only
 * when no paid purchase of the course remains. Otherwise the enrollment is moved to the remaining purchase, and gets
 * what that one paid for (course, or course with coaching).
 *
 * The payments row must already be `refunded`. Each update requires that the enrollment has not changed since it was
 * read, and the remaining payment is checked again after the move: two refunds at the same time can then never leave
 * access that nobody has paid for.
 */
async function markRefundedEnrollment(db: Db, p: RefundedPayment & { user_id: string; course_id: string }, source: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const found = await db.from('enrollments')
      .select('id, payment_status, stripe_session_id, stripe_payment_intent_id')
      .eq('user_id', p.user_id).eq('course_id', p.course_id)
      // 'removed': a removed participant who is refunded must not be restorable to paid.
      .in('payment_status', ['paid', 'pending', 'removed']);
    if (found.error) throw new RefundDbError('enrollments', found.error);
    const enrollment = (found.data as EnrollmentRow[] | null)?.[0];
    if (!enrollment) return;

    const own = paidWith(enrollment, p);
    // A new purchase that is not paid yet: an old refund must not stop it.
    if (enrollment.payment_status === 'pending' && own === false) return;

    const bought = await db.from('payments')
      .select('id, status, purchase_type, stripe_session_id, stripe_payment_intent_id, amount_cents, currency, completed_at')
      .eq('user_id', p.user_id).eq('course_id', p.course_id).in('purchase_type', ['course', 'bundle']);
    if (bought.error) throw new RefundDbError('payments', bought.error);
    const payments = (bought.data as CoursePaymentRow[] | null) ?? [];
    // Paid with another purchase, which still stands: nothing to change.
    if (own === false && payments.find((x) => paidWith(enrollment, x))?.status !== 'refunded') return;

    const next = enrollment.payment_status === 'pending' ? undefined : payments
      .filter((x) => x.id !== p.id && (x.status === 'completed' || x.status === 'paid'))
      .sort((a, b) => Number(b.purchase_type === 'bundle') - Number(a.purchase_type === 'bundle')
        || (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))[0];

    let update = db.from('enrollments')
      .update(next ? {
        stripe_session_id: next.stripe_session_id, stripe_payment_intent_id: next.stripe_payment_intent_id,
        purchase_type: next.purchase_type, amount_paid_cents: next.amount_cents, currency_paid: next.currency, paid_at: next.completed_at,
      } : { payment_status: 'refunded' })
      .eq('id', enrollment.id).eq('payment_status', enrollment.payment_status);
    update = enrollment.stripe_session_id
      ? update.eq('stripe_session_id', enrollment.stripe_session_id)
      : update.is('stripe_session_id', null);
    const changed = await update.select('id');
    if (changed.error) throw new RefundDbError('enrollments', changed.error);
    if (!(changed.data as unknown[] | null)?.length) continue; // changed by someone else in between: look again
    if (!next) return;

    console.log(`${source}: enrollment ${enrollment.id} keeps its access, paid with another purchase (${next.id})`);
    const again = await db.from('payments').select('status').eq('id', next.id);
    if (again.error) throw new RefundDbError('payments', again.error);
    if ((again.data as { status: string }[] | null)?.[0]?.status !== 'refunded') return;
  }
  throw new RefundDbError('enrollments', { message: 'the enrollment kept changing' });
}

type Found = PromiseLike<{ data: unknown; error: { message: string } | null }>;
type ServiceFilter = {
  eq(c: string, v: unknown): ServiceFilter;
  is(c: string, v: null): ServiceFilter;
  gt(c: string, v: number): ServiceFilter;
  in(c: string, v: string[]): ServiceFilter;
} & Found;
export type ServiceDb = { from(table: string): { select(cols: string): ServiceFilter; update(row: Record<string, unknown>): ServiceFilter } };

export interface RefundedServicePayment {
  user_id: string | null;
  service_id: string | null;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
}

/**
 * Marks the one service purchase that a refunded payment paid for. A buyer can have bought the same
 * service several times, so buyer + service is never enough to point out a purchase.
 *
 * 1. The payment has a Stripe session (every card purchase the checkout creates): that session's purchase, or nothing.
 * 2. No session on the payment (older rows): the purchase with the same payment intent.
 * 3. Neither: the buyer's purchase of the service, only if exactly one was paid by card and lacks both ids. Already
 *    refunded ones count, so a repeated event can never move on to another purchase.
 *
 * Otherwise nothing is changed and the refund is logged: access left in place can be removed by hand, while a
 * wrong guess takes a paid purchase from the buyer. Invoice rows are paid outside Stripe and never touched.
 */
export async function markRefundedServicePurchase(db: ServiceDb, p: RefundedServicePayment, source = 'stripe-webhook'): Promise<void> {
  if (!p.service_id) return;
  const cardPurchases = () => db.from('service_purchases').select('id')
    .eq('service_id', p.service_id).is('invoice_company_name', null);

  let { data, error }: { data: unknown; error: { message: string } | null } = p.stripe_session_id
    ? await cardPurchases().eq('stripe_session_id', p.stripe_session_id)
    : p.stripe_payment_intent_id
      ? await cardPurchases().eq('stripe_payment_intent_id', p.stripe_payment_intent_id)
      : { data: [], error: null };
  if (!error && !(data as unknown[] | null)?.length && !p.stripe_session_id && p.user_id) {
    ({ data, error } = await cardPurchases()
      .eq('user_id', p.user_id)
      .is('stripe_session_id', null).is('stripe_payment_intent_id', null)
      // Free purchases (100 % coupon) and rows cleared by the retention purge have no paid amount.
      .gt('amount_paid_cents', 0)
      .in('payment_status', ['paid', 'refunded']));
  }
  if (error) throw new RefundDbError('service_purchases', error);

  const rows = (data as Array<{ id: string }> | null) ?? [];
  if (rows.length !== 1) {
    console.error(`${source}: refund of ${p.stripe_payment_intent_id ?? p.stripe_session_id ?? 'a payment without ids'} matches ${rows.length} service purchases, none changed: check by hand`);
    return;
  }
  const { error: updateError } = await db.from('service_purchases')
    .update({ payment_status: 'refunded' })
    .eq('id', rows[0].id)
    .in('payment_status', ['paid', 'pending'])
    .is('invoice_company_name', null);
  if (updateError) throw new RefundDbError('service_purchases', updateError);
}
