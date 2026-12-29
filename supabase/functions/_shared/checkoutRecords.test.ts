// Deno test: deno test --allow-env supabase/functions/_shared/checkoutRecords.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { expireUnsavedSession, ORDER_FAILED_ERROR, orderFailed, saveCheckoutOrAbandon } from './checkoutRecords.ts';
import { releaseSeatReservation } from './cohortSeats.ts';
import { linkSessionAndClosePrevious } from './checkoutSessionLink.ts';
import { createPlatformOps } from './stripeOps.ts';
import { failPendingSession } from '../stripe-webhook/fulfil.ts';

type Row = Record<string, unknown>;
type Fail = { error?: Row; throws?: boolean; savedAnyway?: boolean; once?: boolean };

/** In-memory tables with the parts of supabase-js that the checkout and the webhook use. */
function fakeDb(tables: Record<string, Row[]>, fail: Record<string, Fail> = {}, log: string[] = []) {
  const settle = (table: string, op: string, run: () => Row[]) => {
    const f = fail[`${op} ${table}`];
    log.push(`${op} ${table}`);
    if (!f) return { data: run(), error: null };
    if (f.once) delete fail[`${op} ${table}`];
    if (f.savedAnyway) run();
    if (f.throws) throw new Error('connection lost');
    return { data: null, error: f.error ?? { message: 'down' } };
  };
  const from = (table: string) => {
    tables[table] ??= [];
    const filtered = (op: string, apply: (rows: Row[]) => void) => {
      const conds: [string, unknown][] = [];
      const hit = () => tables[table].filter((r) => conds.every(([k, v]) => r[k] === v));
      const q = {
        eq: (k: string, v: unknown) => { conds.push([k, v]); return q; },
        select: () => q,
        maybeSingle: () => Promise.resolve({ data: hit()[0] ? { ...hit()[0] } : null, error: null }),
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
          new Promise((ok) => ok(settle(table, op, () => { const rows = hit(); apply(rows); return rows; }))).then(res, rej),
      };
      return q;
    };
    return {
      insert: (row: Row) => new Promise<{ error: Row | null }>((ok) => ok(settle(table, 'insert', () => { tables[table].push({ ...row }); return []; }))),
      select: () => filtered('select', () => {}),
      update: (patch: Row) => filtered('update', (rows) => rows.forEach((r) => Object.assign(r, patch))),
      delete: () => filtered('delete', (rows) => { tables[table] = tables[table].filter((r) => !rows.includes(r)); }),
    };
  };
  return { db: { from }, tables, log };
}

// Rows of others and of the buyer's other sessions: must never be touched.
const others = () => ({
  service_purchases: [
    { stripe_session_id: 'cs_old', payment_status: 'pending', user_id: 'u1', service_id: 's1' },
    { stripe_session_id: 'cs_paid', payment_status: 'paid', user_id: 'u1', service_id: 's1' },
    { stripe_session_id: null, payment_status: 'invoiced', user_id: 'u1', service_id: 's1' },
  ],
  payments: [{ stripe_session_id: 'cs_old', status: 'pending', coupon_id: 'k1' }],
});

function service(fail: Record<string, Fail> = {}, expireFails = false) {
  const s = fakeDb(others(), fail);
  const expire = (id: string) => {
    s.log.push(`expire ${id}`);
    return expireFails ? Promise.reject(new Error('already paid')) : Promise.resolve();
  };
  const run = () => saveCheckoutOrAbandon(s.db, {
    sessionId: 'cs_1', expire,
    steps: [
      { table: 'service_purchases', save: () => s.db.from('service_purchases').insert({ stripe_session_id: 'cs_1', payment_status: 'pending', user_id: 'u1', service_id: 's1' }) },
      { table: 'payments', save: () => s.db.from('payments').insert({ stripe_session_id: 'cs_1', status: 'pending', coupon_id: 'k1' }) },
    ],
  });
  return { ...s, run };
}

/** What the webhook would release when Stripe sends checkout.session.expired for the session. */
const webhookReleases = (db: unknown) => failPendingSession(
  db as Parameters<typeof failPendingSession>[0], { session: { id: 'cs_1' }, userId: 'u1', serviceId: 's1' }, 'expired');

Deno.test('both rows saved: nothing is undone and the session stays open', async () => {
  const s = service();
  assertEquals(await s.run(), true);
  assertEquals(s.log, ['insert service_purchases', 'insert payments']);
});

Deno.test('the purchase row fails: no payments row is written and the session is expired', async () => {
  const s = service({ 'insert service_purchases': { error: { code: '23503', message: 'foreign key' } } });
  assertEquals(await s.run(), false);
  assertEquals(s.log, ['insert service_purchases', 'delete service_purchases', 'expire cs_1']);
  assertEquals(s.tables, others());
});

Deno.test('the payments row fails: only this session\'s pending purchase row is removed, before the session is expired', async () => {
  const s = service({ 'insert payments': {} });
  assertEquals(await s.run(), false);
  assertEquals(s.log, ['insert service_purchases', 'insert payments', 'delete payments', 'delete service_purchases', 'expire cs_1']);
  assertEquals(s.tables, others());
});

Deno.test('the expired event that follows has no coupon to release, also when the row was saved but the answer was lost', async () => {
  for (const f of [{}, { savedAnyway: true }, { savedAnyway: true, throws: true }]) {
    const s = service({ 'insert payments': f });
    assertEquals(await s.run(), false);
    assertEquals(await webhookReleases(s.db), { couponCode: null, couponId: null });
    assertEquals(s.tables, others());
  }
});

Deno.test('a saved purchase that is abandoned later is released by the webhook, once', async () => {
  const s = service();
  await s.run();
  assertEquals((await webhookReleases(s.db)).couponId, 'k1');
  assertEquals((await webhookReleases(s.db)).couponId, null);
});

Deno.test('neither a failed undo nor a failed expiry gives the link; the log names the session but not the buyer', async () => {
  const s = service({
    'insert payments': { error: { message: 'null value', details: 'Failing row contains (buyer@example.com)' } },
    'delete service_purchases': { throws: true },
  }, true);
  const lines: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  try {
    assertEquals(await s.run(), false);
  } finally {
    console.error = original;
  }
  assertEquals(lines.length, 3);
  assertEquals(lines.every((l) => l.includes('cs_1')), true);
  assertEquals(lines[2].includes('could NOT be expired'), true);
  assertEquals(lines.join('\n').includes('buyer@'), false);
});

const MINE = '2026-12-27T10:31:00.000Z';
const NEWER = '2026-12-27T10:31:20.000Z';

function course(fail: Record<string, Fail> = {}, reservedUntil = MINE) {
  const s = fakeDb({
    enrollments: [{ id: 'en1', user_id: 'u1', course_id: 'c1', payment_status: 'pending', stripe_session_id: 'cs_old', seat_reserved_until: reservedUntil }],
    payments: [{ stripe_session_id: 'cs_old', status: 'pending' }],
  }, fail);
  const expire = (id: string) => { s.log.push(`expire ${id}`); return Promise.resolve(); };
  const run = () => saveCheckoutOrAbandon(s.db, {
    sessionId: 'cs_1', expire,
    release: () => releaseSeatReservation(s.db, 'en1', MINE),
    steps: [
      { table: 'payments', save: () => s.db.from('payments').insert({ stripe_session_id: 'cs_1', status: 'pending' }) },
      { save: () => linkSessionAndClosePrevious(s.db, 'en1', 'cs_1', expire) },
    ],
  });
  return { ...s, run };
}

Deno.test('course: saved and linked, the previous session is closed and the seat is kept', async () => {
  const s = course();
  assertEquals(await s.run(), true);
  assertEquals(s.log.filter((l) => l.startsWith('expire')), ['expire cs_old']);
  assertEquals(s.tables.enrollments[0].stripe_session_id, 'cs_1');
  assertEquals(s.tables.enrollments[0].seat_reserved_until, MINE);
});

Deno.test('course: a failed payments row or link releases the seat and leaves the previous session alone', async () => {
  for (const [step, f] of [['insert payments', {}], ['update enrollments', { once: true }]] as [string, Fail][]) {
    const s = course({ [step]: f });
    assertEquals(await s.run(), false);
    assertEquals(s.log.filter((l) => l.startsWith('expire')), ['expire cs_1']);
    assertEquals(s.tables.payments, [{ stripe_session_id: 'cs_old', status: 'pending' }]);
    // The enrollment itself stays, as when Stripe fails: the webhook does not match it on the new session.
    assertEquals(s.tables.enrollments[0], { id: 'en1', user_id: 'u1', course_id: 'c1', payment_status: 'pending', stripe_session_id: 'cs_old', seat_reserved_until: null });
  }
});

Deno.test('course: a slow failing attempt does not release the seat a newer attempt has reserved', async () => {
  const s = course({ 'insert payments': {} }, NEWER);
  assertEquals(await s.run(), false);
  assertEquals(s.tables.enrollments[0].seat_reserved_until, NEWER);
});

Deno.test('platform mode: the session is expired on the connected account; a platform that is down does not throw', async () => {
  const calls: unknown[] = [];
  const ops = (ok: boolean) => createPlatformOps(
    {} as Parameters<typeof createPlatformOps>[0], 'acct_1ABC', false,
    ((_c: unknown, req: { path: string; body: unknown }) => {
      calls.push([req.path, req.body]);
      return Promise.resolve(ok ? { ok: true, data: {} } : { ok: false, code: 'platform_unavailable' });
    }) as unknown as Parameters<typeof createPlatformOps>[3]);
  await expireUnsavedSession((id) => ops(true).expireCheckoutSession(id), 'cs_1');
  await expireUnsavedSession((id) => ops(false).expireCheckoutSession(id), 'cs_1');
  assertEquals(calls[0], ['/v1/stripe/checkout-sessions/cs_1/expire', { account_id: 'acct_1ABC' }]);
  assertEquals(calls.length, 2);
});

Deno.test('the answer is a 500 with the code only, never a link', async () => {
  const res = orderFailed({ 'Access-Control-Allow-Origin': '*' });
  assertEquals(res.status, 500);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
  assertEquals(await res.json(), { error: ORDER_FAILED_ERROR });
});
