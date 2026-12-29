// Deno test: deno test --allow-env supabase/functions/_shared/
// Course purchases are tested through the webhook in stripe-webhook/refund.test.ts.
import { assertEquals } from 'jsr:@std/assert@1';
import { markRefundedRecords, type Db } from './refundRecords.ts';

const ids = { id: 'p1', stripe_payment_intent_id: 'pi_1' };

function fakeDb() {
  const calls: Array<{ table: string; row: unknown; eq: Array<[string, unknown]>; in: unknown }> = [];
  const db = {
    from(table: string) {
      return {
        update(row: unknown) {
          const call = { table, row, eq: [] as Array<[string, unknown]>, in: null as unknown };
          calls.push(call);
          const f = {
            eq(c: string, v: unknown) { call.eq.push([c, v]); return f; },
            in(_c: string, v: unknown[]) { call.in = v; return Promise.resolve({ error: null }); },
          };
          return f;
        },
      };
    },
  };
  return { db: db as unknown as Db, calls };
}

Deno.test('event purchase updates event_signups via stripe_session_id, not enrollments', async () => {
  const { db, calls } = fakeDb();
  await markRefundedRecords(db, { ...ids, user_id: 'u1', course_id: null, purchase_type: 'event', stripe_session_id: 'cs_1' });
  assertEquals(calls.length, 1);
  assertEquals(calls[0].table, 'event_signups');
  assertEquals(calls[0].row, { payment_status: 'refunded' });
  assertEquals(calls[0].eq, [['user_id', 'u1'], ['stripe_session_id', 'cs_1']]);
  assertEquals(calls[0].in, ['paid', 'pending']);
});

Deno.test('event purchase without a session id touches nothing', async () => {
  const { db, calls } = fakeDb();
  await markRefundedRecords(db, { ...ids, user_id: 'u1', course_id: null, purchase_type: 'event', stripe_session_id: null });
  assertEquals(calls.length, 0);
});

Deno.test('payment without course_id (service) skips enrollments', async () => {
  const { db, calls } = fakeDb();
  await markRefundedRecords(db, { ...ids, user_id: 'u1', course_id: null, purchase_type: 'service', stripe_session_id: 'cs_3' });
  assertEquals(calls.length, 0);
});

// ── Stateful DB: the same paths that stripe-webhook (charge.refunded) uses ──
type Row = Record<string, unknown>;
function memDb(tables: Record<string, Row[]>): Db {
  return {
    from(table: string) {
      const rows = tables[table] ?? (tables[table] = []);
      let patch: Row = {};
      const filters: Array<(r: Row) => boolean> = [];
      const f: Record<string, unknown> = {
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return f; },
        in(k: string, v: unknown[]) {
          filters.push((r) => v.includes(r[k]));
          rows.filter((r) => filters.every((fn) => fn(r))).forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ error: null });
        },
      };
      return { update(p: Row) { patch = p; return f as never; } };
    },
  };
}

function signupTables() {
  return {
    event_signups: [
      { id: 1, user_id: 'u1', stripe_session_id: 'cs_1', payment_status: 'paid' },
      { id: 2, user_id: 'u2', stripe_session_id: 'cs_1', payment_status: 'paid' },   // another user
      { id: 3, user_id: 'u1', stripe_session_id: 'cs_2', payment_status: 'paid' },   // another session
      { id: 4, user_id: 'u1', stripe_session_id: 'cs_3', payment_status: 'free' },   // wrong status
    ] as Row[],
  };
}

Deno.test('webhook: event signup becomes refunded, other rows untouched', async () => {
  const t = signupTables();
  await markRefundedRecords(memDb(t), { ...ids, user_id: 'u1', course_id: null, purchase_type: 'event', stripe_session_id: 'cs_1' }, 'stripe-webhook');
  assertEquals(t.event_signups.map((r) => r.payment_status), ['refunded', 'paid', 'paid', 'free']);
});

Deno.test('webhook: redelivery gives the same result', async () => {
  const t = signupTables();
  const p = { ...ids, user_id: 'u1', course_id: null, purchase_type: 'event', stripe_session_id: 'cs_1' };
  await markRefundedRecords(memDb(t), p, 'stripe-webhook');
  const efter1 = JSON.stringify(t);
  await markRefundedRecords(memDb(t), p, 'stripe-webhook');
  assertEquals(JSON.stringify(t), efter1);
});

Deno.test('webhook: pending signup also becomes refunded', async () => {
  const t = { event_signups: [{ user_id: 'u1', stripe_session_id: 'cs_9', payment_status: 'pending' }] as Row[] };
  await markRefundedRecords(memDb(t), { ...ids, user_id: 'u1', course_id: null, purchase_type: 'event', stripe_session_id: 'cs_9' });
  assertEquals(t.event_signups[0].payment_status, 'refunded');
});

Deno.test('pseudonymized purchase (user_id null) touches nothing', async () => {
  const { db, calls } = fakeDb();
  await markRefundedRecords(db, { ...ids, user_id: null, course_id: 'c1', purchase_type: 'course', stripe_session_id: 'cs_1' });
  await markRefundedRecords(db, { ...ids, user_id: null, course_id: null, purchase_type: 'event', stripe_session_id: 'cs_1' });
  assertEquals(calls.length, 0);
});
