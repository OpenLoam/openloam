// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { claimEvent, runLogged, STALE_PROCESSING_MS, type LogDb } from './eventLog.ts';

type Row = { event_id: string; type: string; account: string | null; livemode: boolean; received_at: string; result: string; error: string | null };

/** In-memory database that follows the same semantics as the table stripe_events (unique event_id, conditional UPDATE). */
function fakeDb(rows: Row[], opts: { failAll?: boolean } = {}): LogDb {
  return {
    from(_table: string) {
      if (opts.failAll) {
        const err = { data: null, error: { message: 'relation "stripe_events" does not exist' } };
        const dead: Record<string, unknown> = {};
        for (const m of ['upsert', 'update', 'delete', 'select', 'eq', 'or', 'lt']) dead[m] = () => dead;
        dead.maybeSingle = () => Promise.resolve(err);
        dead.then = (res: (v: unknown) => unknown) => Promise.resolve(err).then(res);
        return dead as unknown as ReturnType<LogDb['from']>;
      }
      let mode: 'upsert' | 'update' | 'delete' | 'select' = 'select';
      let payload: Record<string, unknown> = {};
      let id: string | null = null;
      let orStale = false;
      let ltCutoff: string | null = null;
      const b: Record<string, unknown> = {
        upsert(p: Record<string, unknown>) { mode = 'upsert'; payload = p; return b; },
        update(p: Record<string, unknown>) { mode = 'update'; payload = p; return b; },
        delete() { mode = 'delete'; return b; },
        select() { return b; },
        eq(_k: string, v: string) { id = v; return b; },
        or() { orStale = true; return b; },
        lt(_k: string, v: string) { ltCutoff = v; return b; },
        maybeSingle() { return Promise.resolve({ data: rows.find((r) => r.event_id === id) ?? null, error: null }); },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
          let data: unknown[] = [];
          if (mode === 'upsert') {
            if (!rows.some((r) => r.event_id === payload.event_id)) {
              const row = { error: null, received_at: new Date().toISOString(), ...payload } as Row;
              rows.push(row);
              data = [{ event_id: row.event_id }];
            }
          } else if (mode === 'update') {
            const hit = rows.filter((r) => r.event_id === id && (!orStale || r.result === 'error' ||
              (r.result === 'processing' && r.received_at < String(new Date(Date.now() - STALE_PROCESSING_MS).toISOString()))));
            hit.forEach((r) => Object.assign(r, payload));
            data = hit.map((r) => ({ event_id: r.event_id }));
          } else if (mode === 'delete') {
            for (let i = rows.length - 1; i >= 0; i--) if (ltCutoff && rows[i].received_at < ltCutoff) rows.splice(i, 1);
          }
          return Promise.resolve({ data, error: null }).then(res, rej);
        },
      };
      return b as unknown as ReturnType<LogDb['from']>;
    },
  };
}

const evt = { id: 'evt_1', type: 'checkout.session.completed', livemode: false };
const ok = () => Promise.resolve(new Response('{}', { status: 200 }));

Deno.test('new event is claimed and logged as processed', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  assertEquals(await claimEvent(db, evt), 'claimed');
  assertEquals(rows[0].result, 'processing');
  const res = await runLogged(db, evt, ok);
  assertEquals(res.status, 200);
  assertEquals(rows[0].result, 'processed');
});

Deno.test('duplicate: an already processed event is not processed again', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  assertEquals(await claimEvent(db, evt), 'claimed');
  await runLogged(db, evt, ok);
  assertEquals(await claimEvent(db, evt), 'duplicate');
  assertEquals(rows.length, 1);
});

Deno.test('simultaneous deliveries: only one claims, the other gets inflight', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  assertEquals(await claimEvent(db, evt), 'claimed');
  assertEquals(await claimEvent(db, evt), 'inflight');
});

Deno.test('retry after error may be processed again', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  await claimEvent(db, evt);
  await assertRejects(() => runLogged(db, evt, () => Promise.reject(new Error('boom'))));
  assertEquals(rows[0].result, 'error');
  assertEquals(rows[0].error, 'Error: boom');
  assertEquals(await claimEvent(db, evt), 'claimed');
  assertEquals(rows[0].result, 'processing');
  await runLogged(db, evt, ok);
  assertEquals(rows[0].result, 'processed');
  assertEquals(rows[0].error, null);
});

Deno.test('response with an error status is logged as error and can be retaken', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  await claimEvent(db, evt);
  const res = await runLogged(db, evt, () => Promise.resolve(new Response('x', { status: 500 })));
  assertEquals(res.status, 500);
  assertEquals(rows[0].result, 'error');
  assertEquals(await claimEvent(db, evt), 'claimed');
});

Deno.test('processing that got stuck is taken over after the time limit', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  await claimEvent(db, evt);
  rows[0].received_at = new Date(Date.now() - STALE_PROCESSING_MS - 1000).toISOString();
  assertEquals(await claimEvent(db, evt), 'claimed');
});

Deno.test('unhandled type is logged as ignored', async () => {
  const rows: Row[] = [];
  const db = fakeDb(rows);
  const e = { id: 'evt_2', type: 'customer.created', livemode: true, account: 'acct_ABC' };
  await claimEvent(db, e);
  await runLogged(db, e, ok);
  assertEquals(rows[0].result, 'ignored');
  assertEquals(rows[0].account, 'acct_ABC');
});

Deno.test('log errors do not stop processing', async () => {
  const db = fakeDb([], { failAll: true });
  assertEquals(await claimEvent(db, evt), 'unavailable');
  // The handler runs as usual and the response passes unchanged even when the update of the log fails.
  const res = await runLogged(db, evt, () => Promise.resolve(new Response('{"received":true}', { status: 200 })));
  assertEquals(res.status, 200);
  await assertRejects(() => runLogged(db, evt, () => Promise.reject(new Error('x'))), Error, 'x');
});
