// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
// card payment of instructor fees. The branch may only call its two RPCs and must never
// touch the tables for courses, services, events or payments.
import { assertEquals } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { handleStripeEvent } from './handle.ts';
import { handleInstructorStatementSession, isInstructorStatementSession } from './instructorStatement.ts';
import type { SessionLike } from './fulfil.ts';

const STATEMENT = '5a1e0000-0000-4000-8000-000000000001';

interface Call { fn: string; args: Record<string, unknown> }

function fakeDb(result: unknown = 'paid', error: { message: string } | null = null) {
  const calls: Call[] = [];
  const tables: string[] = [];
  const db = {
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return Promise.resolve({ data: error ? null : result, error });
    },
    from(table: string) {
      tables.push(table);
      throw new Error(`the branch must not read ${table}`);
    },
  };
  return { db, calls, tables };
}

const session = (over: Partial<SessionLike> = {}): SessionLike => ({
  id: 'cs_fee_1',
  payment_status: 'paid',
  payment_intent: 'pi_fee_1',
  amount_total: 1875,
  currency: 'sek',
  metadata: { kind: 'instructor_statement', statement_id: STATEMENT },
  ...over,
});

Deno.test('recognises only sessions with kind = instructor_statement', () => {
  assertEquals(isInstructorStatementSession(session()), true);
  assertEquals(isInstructorStatementSession({ metadata: { user_id: 'u', course_id: 'c' } }), false);
  assertEquals(isInstructorStatementSession({ metadata: null }), false);
});

Deno.test('paid session ⇒ complete with amount, currency and payment intent', async () => {
  const { db, calls } = fakeDb('paid');
  const r = await handleInstructorStatementSession('checkout.session.completed', session(), db);
  assertEquals(r.status, 200);
  assertEquals(calls, [{
    fn: 'complete_instructor_statement_payment',
    args: { p_statement: STATEMENT, p_session: 'cs_fee_1', p_amount_cents: 1875, p_currency: 'SEK', p_payment_intent: 'pi_fee_1' },
  }]);
});

Deno.test('async_payment_succeeded ⇒ complete', async () => {
  const { db, calls } = fakeDb('paid');
  await handleInstructorStatementSession('checkout.session.async_payment_succeeded', session({ payment_intent: { id: 'pi_obj' } }), db);
  assertEquals(calls[0].fn, 'complete_instructor_statement_payment');
  assertEquals(calls[0].args.p_payment_intent, 'pi_obj');
});

Deno.test('unpaid completed ⇒ nothing', async () => {
  const { db, calls } = fakeDb();
  const r = await handleInstructorStatementSession('checkout.session.completed', session({ payment_status: 'unpaid' }), db);
  assertEquals(r.status, 200);
  assertEquals(calls, []);
});

Deno.test('expired or failed session ⇒ release with the session id', async () => {
  for (const type of ['checkout.session.expired', 'checkout.session.async_payment_failed']) {
    const { db, calls } = fakeDb(true);
    const r = await handleInstructorStatementSession(type, session({ payment_status: 'unpaid' }), db);
    assertEquals(r.status, 200);
    assertEquals(calls, [{ fn: 'release_instructor_statement', args: { p_statement: STATEMENT, p_session: 'cs_fee_1' } }]);
  }
});

Deno.test('database error ⇒ 500 so that Stripe retries', async () => {
  const paid = fakeDb(null, { message: 'db' });
  assertEquals((await handleInstructorStatementSession('checkout.session.completed', session(), paid.db)).status, 500);
  const expired = fakeDb(null, { message: 'db' });
  assertEquals((await handleInstructorStatementSession('checkout.session.expired', session(), expired.db)).status, 500);
});

Deno.test('invalid statement_id ⇒ 200 without calls', async () => {
  const { db, calls } = fakeDb();
  const r = await handleInstructorStatementSession('checkout.session.completed',
    session({ metadata: { kind: 'instructor_statement', statement_id: "x'; drop" } }), db);
  assertEquals(r.status, 200);
  assertEquals(calls, []);
});

Deno.test('statement already released ⇒ 200 (logged, no retry)', async () => {
  const { db } = fakeDb('not_open');
  const r = await handleInstructorStatementSession('checkout.session.completed', session(), db);
  assertEquals(r.status, 200);
});

Deno.test('handleStripeEvent: the branch takes the session and touches no tables', async () => {
  for (const type of ['checkout.session.completed', 'checkout.session.expired', 'checkout.session.async_payment_failed']) {
    const { db, calls, tables } = fakeDb(type === 'checkout.session.completed' ? 'paid' : true);
    const event = { id: 'evt_' + type, type, data: { object: session() } } as unknown as Stripe.Event;
    const r = await handleStripeEvent(event, db as unknown as SupabaseClient);
    assertEquals(r.status, 200, type);
    assertEquals(tables, [], type);
    assertEquals(calls.length, 1, type);
  }
});

Deno.test('handleStripeEvent: a course session without kind works as before (not the branch)', async () => {
  const { db, calls } = fakeDb();
  const event = {
    id: 'evt_course', type: 'checkout.session.completed',
    data: { object: { ...session(), metadata: { user_id: 'u1' } } },
  } as unknown as Stripe.Event;
  // Without a course/service/event id the webhook answers as before (missing metadata), with no RPC call.
  const r = await handleStripeEvent(event, db as unknown as SupabaseClient);
  assertEquals(calls, []);
  assertEquals(r.status === 200 || r.status === 400, true);
});

