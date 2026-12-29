// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
import { assertEquals } from 'jsr:@std/assert@1';
import { coursePaymentAmountPatch, failPendingSession, fulfilPaidSession, grantsAccess, missingMetadataStatus, paidCourseGrant, type Db, type FulfilContext } from './fulfil.ts';

type Row = Record<string, unknown>;

/** Minimal in-memory DB that understands from/update/delete/eq/neq/select (enough for fulfil.ts). */
function fakeDb(tables: Record<string, Row[]>, opts: { missingConsentColumn?: boolean; cohorts?: string[] } = {}): Db {
  return {
    from(table: string) {
      const rows = tables[table] ?? (tables[table] = []);
      let op: 'select' | 'update' | 'delete' = 'select';
      let patch: Row = {};
      const filters: Array<(r: Row) => boolean> = [];
      let wantRows = false;
      const run = () => {
        if (opts.missingConsentColumn && op === 'update' && 'withdrawal_consent_at' in patch) {
          return { data: null, error: { code: 'PGRST204', message: "Could not find the 'withdrawal_consent_at' column of 'x' in the schema cache" } };
        }
        // Like the foreign key: a cohort that does not exist is refused.
        if (opts.cohorts && op === 'update' && typeof patch.cohort_id === 'string' && !opts.cohorts.includes(patch.cohort_id)) {
          return { data: null, error: { code: '23503', message: 'violates foreign key constraint' } };
        }
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (op === 'update') hit.forEach((r) => Object.assign(r, patch));
        if (op === 'delete') hit.forEach((r) => rows.splice(rows.indexOf(r), 1));
        return { data: wantRows || op === 'select' ? hit.map((r) => ({ ...r })) : null, error: null };
      };
      const b: Record<string, unknown> = {
        update(p: Row) { op = 'update'; patch = p; return b; },
        delete() { op = 'delete'; return b; },
        select() { wantRows = true; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        in(k: string, v: unknown[]) { filters.push((r) => v.includes(r[k])); return b; },
        neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return b; },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return Promise.resolve(run()).then(res, rej); },
      };
      return b;
    },
  };
}

const session = (over: Record<string, unknown> = {}) => ({
  id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', amount_total: 19900, currency: 'sek',
  metadata: {}, ...over,
});

const baseCtx = (over: Partial<FulfilContext> = {}): FulfilContext => ({
  session: session(), userId: 'u1', amountPaid: 19900, currency: 'SEK',
  paidAt: '2026-11-24T10:00:00Z', paymentIntentId: 'pi_1', customerEmail: 'a@b.test', ...over,
});

function deps() {
  const calls = { purchase: 0, event: 0 };
  return {
    calls,
    deps: {
      onPurchasePaid: () => { calls.purchase++; return Promise.resolve(); },
      onEventPaid: () => { calls.event++; },
    },
  };
}

const world = (): Record<'enrollments' | 'service_purchases' | 'event_signups' | 'payments', Row[]> => ({
  enrollments: [{ user_id: 'u1', course_id: 'c1', stripe_session_id: 'cs_1', payment_status: 'pending' }],
  service_purchases: [{ user_id: 'u1', service_id: 's1', stripe_session_id: 'cs_1', payment_status: 'pending' }],
  event_signups: [{ user_id: 'u1', event_id: 'e1', event_date: '2026-12-01', stripe_session_id: 'cs_1', payment_status: 'pending' }],
  payments: [{ stripe_session_id: 'cs_1', status: 'pending' }],
});

Deno.test('grantsAccess: only paid and no_payment_required', () => {
  assertEquals(grantsAccess({ payment_status: 'paid' }), true);
  assertEquals(grantsAccess({ payment_status: 'no_payment_required' }), true);
  assertEquals(grantsAccess({ payment_status: 'unpaid' }), false);
  assertEquals(grantsAccess({ payment_status: null }), false);
  assertEquals(grantsAccess({}), false);
});

Deno.test('paid course: enrollment becomes paid, mail once; redelivery/async_succeeded gives nothing more', async () => {
  const t = world();
  const db = fakeDb(t);
  const d = deps();
  const ctx = baseCtx({ courseId: 'c1' });
  assertEquals((await fulfilPaidSession(db, ctx, d.deps)).claimed, true);
  assertEquals(t.enrollments[0].payment_status, 'paid');
  assertEquals(t.payments[0].status, 'completed');
  assertEquals(d.calls.purchase, 1);
  // the same session again (completed redelivery or async_payment_succeeded)
  assertEquals((await fulfilPaidSession(db, ctx, d.deps)).claimed, false);
  assertEquals(d.calls.purchase, 1);
});

Deno.test('paid service: service_purchase paid, mail once', async () => {
  const t = world();
  const db = fakeDb(t);
  const d = deps();
  const ctx = baseCtx({ serviceId: 's1' });
  await fulfilPaidSession(db, ctx, d.deps);
  await fulfilPaidSession(db, ctx, d.deps);
  assertEquals(t.service_purchases[0].payment_status, 'paid');
  assertEquals(d.calls.purchase, 1);
});

Deno.test('paid event: signup paid, admin notice once, no purchase mail', async () => {
  const t = world();
  const db = fakeDb(t);
  const d = deps();
  const ctx = baseCtx({ eventId: 'e1', eventDate: '2026-12-01' });
  await fulfilPaidSession(db, ctx, d.deps);
  await fulfilPaidSession(db, ctx, d.deps);
  assertEquals(t.event_signups[0].payment_status, 'paid');
  assertEquals(d.calls.event, 1);
  assertEquals(d.calls.purchase, 0);
});

Deno.test('refunded row is not revived by redelivery', async () => {
  const t = world();
  t.enrollments[0].payment_status = 'refunded';
  t.payments[0].status = 'refunded';
  const d = deps();
  const r = await fulfilPaidSession(fakeDb(t), baseCtx({ courseId: 'c1' }), d.deps);
  assertEquals(r.claimed, false);
  assertEquals(t.enrollments[0].payment_status, 'refunded');
  assertEquals(t.payments[0].status, 'refunded');
  assertEquals(d.calls.purchase, 0);
});

Deno.test('async_payment_failed: course ⇒ failed, service/event ⇒ pending row is deleted, payments ⇒ failed', async () => {
  const t = world();
  const db = fakeDb(t);
  await failPendingSession(db, { session: session(), userId: 'u1', courseId: 'c1' });
  assertEquals(t.enrollments[0].payment_status, 'failed');
  await failPendingSession(db, { session: session(), userId: 'u1', serviceId: 's1' });
  assertEquals(t.service_purchases.length, 0);
  await failPendingSession(db, { session: session(), userId: 'u1', eventId: 'e1', eventDate: '2026-12-01' });
  assertEquals(t.event_signups.length, 0);
  assertEquals(t.payments[0].status, 'failed');
});

Deno.test('async_payment_failed never touches an already paid row', async () => {
  const t = world();
  t.enrollments[0].payment_status = 'paid';
  t.service_purchases[0].payment_status = 'paid';
  t.event_signups[0].payment_status = 'paid';
  t.payments[0].status = 'completed';
  const db = fakeDb(t);
  await failPendingSession(db, { session: session(), userId: 'u1', courseId: 'c1', serviceId: 's1', eventId: 'e1', eventDate: '2026-12-01' });
  assertEquals(t.enrollments[0].payment_status, 'paid');
  assertEquals(t.service_purchases.length, 1);
  assertEquals(t.event_signups.length, 1);
  assertEquals(t.payments[0].status, 'completed');
});

Deno.test('delayed payment A, new attempt B overwrote the session id ⇒ A async_succeeded still gives access (course + event)', async () => {
  const t = world();
  t.enrollments[0].stripe_session_id = 'cs_B';
  t.event_signups[0].stripe_session_id = 'cs_B';
  const d = deps();
  const r = await fulfilPaidSession(fakeDb(t), baseCtx({ courseId: 'c1', eventId: 'e1', eventDate: '2026-12-01' }), d.deps);
  assertEquals(r.claimed, true);
  assertEquals(t.enrollments[0].payment_status, 'paid');
  assertEquals(t.enrollments[0].stripe_session_id, 'cs_1');
  assertEquals(t.event_signups[0].payment_status, 'paid');
  assertEquals(d.calls.purchase, 1);
  assertEquals(d.calls.event, 1);
  // redelivery: no new transition
  assertEquals((await fulfilPaidSession(fakeDb(t), baseCtx({ courseId: 'c1', eventId: 'e1', eventDate: '2026-12-01' }), d.deps)).claimed, false);
  assertEquals(d.calls.purchase, 1);
});

Deno.test('async_payment_failed for the old session A does not touch B pending row', async () => {
  const t = world();
  t.enrollments[0].stripe_session_id = 'cs_B';
  t.event_signups[0].stripe_session_id = 'cs_B';
  await failPendingSession(fakeDb(t), { session: session(), userId: 'u1', courseId: 'c1', eventId: 'e1', eventDate: '2026-12-01' });
  assertEquals(t.enrollments[0].payment_status, 'pending');
  assertEquals(t.event_signups.length, 1);
});

Deno.test('checkout.session.expired: pending rows are cleaned up, payments ⇒ expired, redelivery gives the same result', async () => {
  const t = world();
  const db = fakeDb(t);
  const ctx = { session: session(), userId: 'u1', courseId: 'c1', serviceId: 's1', eventId: 'e1', eventDate: '2026-12-01' };
  await failPendingSession(db, ctx, 'expired');
  assertEquals(t.enrollments[0].payment_status, 'failed');
  assertEquals(t.service_purchases.length, 0);
  assertEquals(t.event_signups.length, 0);
  assertEquals(t.payments[0].status, 'expired');
  const snapshot = JSON.stringify(t);
  await failPendingSession(db, ctx, 'expired');
  assertEquals(JSON.stringify(t), snapshot);
});

Deno.test('checkout.session.expired never touches a paid row or a new session row', async () => {
  const t = world();
  t.enrollments[0].payment_status = 'paid';
  t.service_purchases[0].payment_status = 'paid';
  t.event_signups[0].stripe_session_id = 'cs_B';
  t.payments[0].status = 'completed';
  t.payments.push({ stripe_session_id: 'cs_B', status: 'pending' });
  await failPendingSession(fakeDb(t), { session: session(), userId: 'u1', courseId: 'c1', serviceId: 's1', eventId: 'e1', eventDate: '2026-12-01' }, 'expired');
  assertEquals(t.enrollments[0].payment_status, 'paid');
  assertEquals(t.service_purchases.length, 1);
  assertEquals(t.event_signups.length, 1);
  assertEquals(t.payments[0].status, 'completed');
  assertEquals(t.payments[1].status, 'pending');
});

Deno.test('missingMetadataStatus: expired without metadata gives 200', () => {
  assertEquals(missingMetadataStatus('checkout.session.expired'), 200);
});

Deno.test('missingMetadataStatus: other session events without metadata still give 400', () => {
  for (const t of [
    'checkout.session.completed',
    'checkout.session.async_payment_succeeded',
    'checkout.session.async_payment_failed',
  ]) assertEquals(missingMetadataStatus(t), 400);
});

// ── charged amount in payments for course purchases ────────────────────────────────────────────
// Prices incl. tax: line amount = charged. Prices excl. tax: Stripe adds the tax, so
// amount_total (incl. tax) is larger than the line amount that checkout saved.
for (const [läge, radbelopp, debiterat] of [['inkl. skatt', 19900, 19900], ['exkl. skatt', 19900, 24875]] as const) {
  Deno.test(`course purchase ${läge}: payments.amount_cents = the session amount_total`, async () => {
    const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: radbelopp }] };
    const s = session({ amount_total: debiterat });
    await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: debiterat }), deps().deps);
    assertEquals(t.payments[0].amount_cents, debiterat);
    assertEquals(t.payments[0].status, 'completed');
  });
}

Deno.test('course purchase with 100 % coupon: amount_total 0 is saved as 0', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 0 }] };
  const s = session({ amount_total: 0, payment_status: 'no_payment_required' });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 0 }), deps().deps);
  assertEquals(t.payments[0].amount_cents, 0);
});

Deno.test('service and event: the webhook does not touch payments.amount_cents', async () => {
  for (const ids of [{ serviceId: 's1' }, { eventId: 'e1', eventDate: '2026-12-01' }]) {
    const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 90000 }] };
    await fulfilPaidSession(fakeDb(t), baseCtx({ ...ids, amountPaid: 19900 }), deps().deps);
    assertEquals(t.payments[0].amount_cents, 90000);
  }
});

Deno.test('refunded payments row keeps its amount on redelivery', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'refunded', amount_cents: 19900 }] };
  const s = session({ amount_total: 24875 });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 24875 }), deps().deps);
  assertEquals(t.payments[0].amount_cents, 19900);
});

Deno.test('coursePaymentAmountPatch: missing or invalid amount_total gives no change', () => {
  const ids = { courseId: 'c1' };
  assertEquals(coursePaymentAmountPatch({ amount_total: null }, ids), {});
  assertEquals(coursePaymentAmountPatch({}, ids), {});
  assertEquals(coursePaymentAmountPatch({ amount_total: -1 }, ids), {});
  assertEquals(coursePaymentAmountPatch({ amount_total: 12.5 }, ids), {});
  assertEquals(coursePaymentAmountPatch({ amount_total: 24875 }, ids), { amount_cents: 24875 });
  assertEquals(coursePaymentAmountPatch({ amount_total: 24875 }, {}), {});
});

Deno.test('course purchase excl. tax with a coupon: charged, original and discount on the same basis; redelivery unchanged', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 80000, original_amount_cents: 100000, discount_cents: 20000 }] };
  const s = session({ amount_total: 100000, amount_subtotal: 80000 });
  const ctx = baseCtx({ session: s, courseId: 'c1', amountPaid: 100000 });
  await fulfilPaidSession(fakeDb(t), ctx, deps().deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 125000, 25000]);
  await fulfilPaidSession(fakeDb(t), ctx, deps().deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 125000, 25000]);
});

Deno.test('course purchase incl. tax with a coupon: original and discount untouched', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 80000, original_amount_cents: 100000, discount_cents: 20000 }] };
  const s = session({ amount_total: 80000, amount_subtotal: 80000 });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 80000 }), deps().deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [80000, 100000, 20000]);
});

Deno.test('course purchase excl. tax without a coupon: only amount_cents changes', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 100000, original_amount_cents: null, discount_cents: 0 }] };
  const s = session({ amount_total: 125000, amount_subtotal: 100000 });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 125000 }), deps().deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [125000, null, 0]);
});

Deno.test('course purchase 100 % coupon: original and discount untouched', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 0, original_amount_cents: 100000, discount_cents: 100000 }] };
  const s = session({ amount_total: 0, amount_subtotal: 0, payment_status: 'no_payment_required' });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 0 }), deps().deps);
  assertEquals([t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 100000]);
});

Deno.test('refunded course row excl. tax: nothing is touched', async () => {
  const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'refunded', amount_cents: 80000, original_amount_cents: 100000, discount_cents: 20000 }] };
  const s = session({ amount_total: 100000, amount_subtotal: 80000 });
  await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, courseId: 'c1', amountPaid: 100000 }), deps().deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [80000, 100000, 20000]);
});

Deno.test('service and event excl. tax: the course rule does not touch them; the service follows its own rule', async () => {
  // Event: no recomputation at all.
  {
    const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 90000, original_amount_cents: 100000, discount_cents: 10000 }] };
    const s = session({ amount_total: 112500, amount_subtotal: 90000 });
    await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, eventId: 'e1', eventDate: '2026-12-01', amountPaid: 112500 }), deps().deps);
    assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [90000, 100000, 10000]);
  }
  // Service: recomputed once by the service rule (serviceTaxBasisPatch), not once more by the course rule.
  {
    const t = { ...world(), payments: [{ stripe_session_id: 'cs_1', status: 'pending', amount_cents: 90000, original_amount_cents: 100000, discount_cents: 10000 }] };
    const s = session({ amount_total: 112500, amount_subtotal: 90000 });
    await fulfilPaidSession(fakeDb(t), baseCtx({ session: s, serviceId: 's1', amountPaid: 112500 }), deps().deps);
    assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [112500, 125000, 12500]);
  }
});

// ── Consent columns ───────────────────────────────────────────────────

const CONSENT_META = {
  withdrawal_consent_at: '2026-12-16T09:30:00.000Z',
  withdrawal_consent_version: 'v1',
  withdrawal_consent_kind: 'course',
  withdrawal_consent_lang: 'sv',
};

Deno.test('consent: course purchase stores consent on payments; redelivery keeps it', async () => {
  const t = world();
  const db = fakeDb(t);
  const ctx = baseCtx({ courseId: 'c1', session: session({ metadata: CONSENT_META }) });
  await fulfilPaidSession(db, ctx, deps().deps);
  assertEquals(t.payments[0].withdrawal_consent_at, '2026-12-16T09:30:00.000Z');
  assertEquals(t.payments[0].withdrawal_consent_version, 'v1');
  await fulfilPaidSession(db, ctx, deps().deps);
  assertEquals(t.payments[0].withdrawal_consent_at, '2026-12-16T09:30:00.000Z');
});

Deno.test('consent: service purchase stores consent on payments', async () => {
  const t = world();
  await fulfilPaidSession(fakeDb(t), baseCtx({ serviceId: 's1', session: session({ metadata: { ...CONSENT_META, withdrawal_consent_kind: 'service' } }) }), deps().deps);
  assertEquals(t.payments[0].withdrawal_consent_version, 'v1');
  assertEquals(typeof t.payments[0].withdrawal_consent_at, 'string');
});

Deno.test('consent: paid event stores consent on event_signups, also via the fallback path', async () => {
  const t = world();
  const meta = { ...CONSENT_META, withdrawal_consent_kind: 'event' };
  await fulfilPaidSession(fakeDb(t), baseCtx({ eventId: 'e1', eventDate: '2026-12-01', session: session({ metadata: meta }) }), deps().deps);
  assertEquals(t.event_signups[0].withdrawal_consent_at, '2026-12-16T09:30:00.000Z');
  assertEquals(t.event_signups[0].withdrawal_consent_version, 'v1');

  const t2 = world();
  t2.event_signups[0].stripe_session_id = 'cs_other'; // newer attempt overwrote the session id ⇒ fallback
  await fulfilPaidSession(fakeDb(t2), baseCtx({ eventId: 'e1', eventDate: '2026-12-01', session: session({ metadata: meta }) }), deps().deps);
  assertEquals(t2.event_signups[0].withdrawal_consent_version, 'v1');
});

Deno.test('consent: 0 kr purchase and company purchase store nothing', async () => {
  const free = world();
  await fulfilPaidSession(fakeDb(free), baseCtx({ courseId: 'c1', amountPaid: 0, session: session({ amount_total: 0, payment_status: 'no_payment_required', metadata: CONSENT_META }) }), deps().deps);
  assertEquals('withdrawal_consent_at' in free.payments[0], false);

  const company = world();
  await fulfilPaidSession(fakeDb(company), baseCtx({ courseId: 'c1', session: session({ metadata: { customer_type: 'company' } }) }), deps().deps);
  assertEquals('withdrawal_consent_at' in company.payments[0], false);
});

Deno.test('consent: missing columns (migration not run) ⇒ retried without them, rows still paid/completed', async () => {
  const meta = { ...CONSENT_META, withdrawal_consent_kind: 'event' };
  const ev = world();
  const d = deps();
  const r = await fulfilPaidSession(fakeDb(ev, { missingConsentColumn: true }), baseCtx({ eventId: 'e1', eventDate: '2026-12-01', session: session({ metadata: meta }) }), d.deps);
  assertEquals(r.claimed, true);
  assertEquals(ev.event_signups[0].payment_status, 'paid');
  assertEquals(ev.event_signups[0].amount_paid_cents, 19900);
  assertEquals(ev.payments[0].status, 'completed');
  assertEquals(ev.payments[0].completed_at, '2026-11-24T10:00:00Z');
  assertEquals('withdrawal_consent_at' in ev.payments[0], false);
  assertEquals(d.calls.event, 1);

  const fb = world(); // fallback path (session id overwritten) also retries
  fb.event_signups[0].stripe_session_id = 'cs_other';
  await fulfilPaidSession(fakeDb(fb, { missingConsentColumn: true }), baseCtx({ eventId: 'e1', eventDate: '2026-12-01', session: session({ metadata: meta }) }), deps().deps);
  assertEquals(fb.event_signups[0].payment_status, 'paid');

  const course = world();
  await fulfilPaidSession(fakeDb(course, { missingConsentColumn: true }), baseCtx({ courseId: 'c1', session: session({ metadata: CONSENT_META }) }), deps().deps);
  assertEquals(course.payments[0].status, 'completed');
  assertEquals(course.payments[0].amount_cents, 19900);
  assertEquals(course.enrollments[0].payment_status, 'paid');
});

// ── What was paid for decides, not what the row says ─────────────────────────
// Session A was opened first, then B for another choice: the row now has B's id, purchase type and cohort.

const twoTabs = (paid: { type: string; cohort: string }, latest: { type: string; cohort: string }) => {
  const t = world();
  Object.assign(t.enrollments[0], { stripe_session_id: 'cs_B', purchase_type: latest.type, cohort_id: latest.cohort });
  const ctx = baseCtx({
    courseId: 'c1',
    session: session({ id: 'cs_A', metadata: { purchase_type: paid.type, cohort_id: paid.cohort } }),
  });
  return { t, ctx };
};

Deno.test('paid course only after a later bundle attempt ⇒ course only, not coaching', async () => {
  const { t, ctx } = twoTabs({ type: 'course', cohort: 'g1' }, { type: 'bundle', cohort: 'g2' });
  const d = deps();
  assertEquals((await fulfilPaidSession(fakeDb(t), ctx, d.deps)).claimed, true);
  const { payment_status, purchase_type, cohort_id, stripe_session_id } = t.enrollments[0];
  assertEquals({ payment_status, purchase_type, cohort_id, stripe_session_id },
    { payment_status: 'paid', purchase_type: 'course', cohort_id: 'g1', stripe_session_id: 'cs_A' });
  assertEquals(d.calls.purchase, 1);
});

Deno.test('paid bundle after a later course-only attempt ⇒ the buyer gets the coaching', async () => {
  const { t, ctx } = twoTabs({ type: 'bundle', cohort: 'g1' }, { type: 'course', cohort: 'g1' });
  await fulfilPaidSession(fakeDb(t), ctx, deps().deps);
  assertEquals([t.enrollments[0].payment_status, t.enrollments[0].purchase_type], ['paid', 'bundle']);
});

Deno.test('the row still has the paid session id but a newer choice (the new session is being created) ⇒ the paid choice', async () => {
  const { t, ctx } = twoTabs({ type: 'course', cohort: 'g1' }, { type: 'bundle', cohort: 'g2' });
  t.enrollments[0].stripe_session_id = 'cs_A';
  await fulfilPaidSession(fakeDb(t), ctx, deps().deps);
  assertEquals([t.enrollments[0].purchase_type, t.enrollments[0].cohort_id], ['course', 'g1']);
});

Deno.test('the paid cohort has been deleted ⇒ still paid with the right purchase type, in the row\'s cohort', async () => {
  for (const id of ['cs_A', 'cs_B']) {
    const { t, ctx } = twoTabs({ type: 'bundle', cohort: 'gone' }, { type: 'course', cohort: 'g2' });
    t.enrollments[0].stripe_session_id = id;
    const d = deps();
    assertEquals((await fulfilPaidSession(fakeDb(t, { cohorts: ['g2'] }), ctx, d.deps)).claimed, true);
    const { payment_status, purchase_type, cohort_id } = t.enrollments[0];
    assertEquals({ payment_status, purchase_type, cohort_id }, { payment_status: 'paid', purchase_type: 'bundle', cohort_id: 'g2' });
    assertEquals(d.calls.purchase, 1);
  }
});

Deno.test('a second paid session never changes an enrollment that is already paid, and is logged', async () => {
  const { t, ctx } = twoTabs({ type: 'bundle', cohort: 'g2' }, { type: 'course', cohort: 'g1' });
  t.enrollments[0].payment_status = 'paid';
  const before = { ...t.enrollments[0] };
  const logged: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { logged.push(String(a[0])); };
  try {
    assertEquals((await fulfilPaidSession(fakeDb(t), ctx, deps().deps)).claimed, false);
  } finally {
    console.error = original;
  }
  assertEquals(t.enrollments[0], before);
  assertEquals(logged.filter((l) => l.includes('already paid with cs_B')).length, 1);
});

Deno.test('paidCourseGrant: missing or unknown values change nothing', () => {
  assertEquals(paidCourseGrant(null), {});
  assertEquals(paidCourseGrant({}), {});
  assertEquals(paidCourseGrant({ purchase_type: 'service', cohort_id: '' }), {});
  assertEquals(paidCourseGrant({ purchase_type: 'bundle', cohort_id: 'g1' }), { purchase_type: 'bundle', cohort_id: 'g1' });
});
