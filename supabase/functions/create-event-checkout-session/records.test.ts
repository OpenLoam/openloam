// Deno test: deno test --allow-env supabase/functions/create-event-checkout-session/
import { assertEquals } from 'jsr:@std/assert@1';
import { saveEventCheckoutRecords, type Db } from './records.ts';

type Err = { message: string; hint?: string } | null;

function fakeDb(errors: { event_signups?: Err; payments?: Err }) {
  const calls: Array<{ table: string; op: string; row: Record<string, unknown> }> = [];
  const undone: string[] = [];
  const db = {
    from(table: string) {
      const run = (op: string) => (row: Record<string, unknown>) => {
        calls.push({ table, op, row });
        // Like PostgrestBuilder: thenable without .catch.
        return { then: (res: (v: unknown) => unknown) => Promise.resolve({ error: errors[table as 'payments'] ?? null }).then(res) };
      };
      const del = {
        conds: [] as string[],
        eq(k: string, v: string) { del.conds.push(`${k}=${v}`); return del; },
        then: (res: (v: unknown) => unknown) => { undone.push(`${table} ${del.conds.join(' ')}`); return Promise.resolve({ error: null }).then(res); },
      };
      return { upsert: run('upsert'), insert: run('insert'), delete: () => del };
    },
  };
  return { db: db as unknown as Db, calls, undone };
}

const rec = {
  eventId: 'e1', eventDate: '2026-12-01', userId: 'u1', userEmail: 'a@b.test',
  sessionId: 'cs_1', amountCents: 10000, currency: 'SEK',
};

Deno.test('saves the registration and payments row with purchase_type event', async () => {
  const { db, calls, undone } = fakeDb({});
  assertEquals(await saveEventCheckoutRecords(db, rec), { ok: true });
  assertEquals(calls.map((c) => c.table), ['payments', 'event_signups']);
  assertEquals(calls[0].row.purchase_type, 'event');
  assertEquals(undone, []);
});

Deno.test('a payments row that was not saved stops the purchase and leaves the registration alone', async () => {
  const { db, calls, undone } = fakeDb({ payments: { message: 'violates check' } });
  const r = await saveEventCheckoutRecords(db, rec);
  assertEquals(r.ok === false && [r.status, r.message, r.code], [500, 'order_failed', 'order_failed']);
  assertEquals(calls.map((c) => c.table), ['payments']);
  assertEquals(undone, ['payments stripe_session_id=cs_1 status=pending']);
});

Deno.test('a registration that was not saved stops the purchase (500) and undoes the payments row', async () => {
  const { db, calls, undone } = fakeDb({ event_signups: { message: 'db down' } });
  const r = await saveEventCheckoutRecords(db, rec);
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.status, 500);
  assertEquals(calls.map((c) => c.table), ['payments', 'event_signups']);
  assertEquals(undone, ['payments stripe_session_id=cs_1 status=pending']);
});

Deno.test('fully booked event gives 409', async () => {
  const { db } = fakeDb({ event_signups: { message: 'full', hint: 'event_full' } });
  const r = await saveEventCheckoutRecords(db, rec);
  assertEquals(r.ok === false && r.status, 409);
});

Deno.test('ended event series gives 409 with its own message and undoes the payments row', async () => {
  const { db, undone } = fakeDb({ event_signups: { message: 'ended', hint: 'event_ended' } });
  const r = await saveEventCheckoutRecords(db, rec);
  assertEquals(r, { ok: false, status: 409, message: 'Träffserien har avslutats.', code: 'event_ended' });
  assertEquals(undone, ['payments stripe_session_id=cs_1 status=pending']);
});

Deno.test('purchase via the platform saves the account on the payments row; without an account the column is omitted', async () => {
  const withAcct = fakeDb({});
  await saveEventCheckoutRecords(withAcct.db, { ...rec, stripeAccountId: 'acct_1ABC' });
  assertEquals(withAcct.calls[0].row.stripe_account_id, 'acct_1ABC');

  for (const stripeAccountId of [undefined, null]) {
    const keys = fakeDb({});
    await saveEventCheckoutRecords(keys.db, { ...rec, stripeAccountId });
    assertEquals('stripe_account_id' in keys.calls[0].row, false);
  }
});

Deno.test('a date that is already paid for gives 409 and undoes the payments row', async () => {
  const { db, undone } = fakeDb({ event_signups: { message: 'kept', hint: 'signup_purchased' } });
  const r = await saveEventCheckoutRecords(db, rec);
  assertEquals(r.ok === false && [r.status, r.code], [409, 'already_signed_up']);
  assertEquals(undone, ['payments stripe_session_id=cs_1 status=pending']);
});
