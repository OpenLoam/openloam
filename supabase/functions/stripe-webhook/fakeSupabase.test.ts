// Only for the tests: an in-memory database and the way an event takes through index.ts. No tests of its own; the name
// keeps it out of the checks of the functions' code.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type Stripe from 'npm:stripe@14';
import { claimEvent, runLogged, type LogDb } from './eventLog.ts';
import { handleStripeEvent } from './handle.ts';

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

/**
 * In-memory database with Postgres semantics where it matters: a conditional UPDATE only hits rows that
 * match the condition NOW (the second time status <> 'refunded' does not match), and upsert ignoreDuplicates
 * gives back a row only the first time. rpc counts down coupons just like the SQL functions (never below 0).
 */
export function fakeSupabase(tables: Tables, coupons: Record<string, number>, opts: {
  noCouponIdColumn?: boolean;
  /** Before migration 20261228100000. */
  noPaymentIntentColumn?: boolean;
  /** Called before every query: may change the tables (something else happens at the same time) or return an error. */
  before?: (q: { table: string; op: string }) => { message: string } | void;
} = {}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc(fn: string, args: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      const key = fn === '_decrement_coupon_uses_by_id' ? (args.p_coupon_id as string) : (args.p_code as string);
      coupons[key] = Math.max((coupons[key] ?? 0) - 1, 0);
      return Promise.resolve({ error: null });
    },
    from(table: string) {
      const rows = tables[table] ?? (tables[table] = []);
      let op: 'select' | 'update' | 'upsert' = 'select';
      let patch: Row = {};
      let cols = '';
      let wantRows = false;
      let orTakeOver = false;
      const filters: Array<(r: Row) => boolean> = [];
      let usesPaymentIntent = false;
      const exec = () => {
        const failed = opts.before?.({ table, op });
        if (failed) return { data: null, error: failed };
        if (opts.noPaymentIntentColumn && table === 'stripe_events' && (usesPaymentIntent || 'payment_intent_id' in patch)) {
          return { data: null, error: { code: '42703', message: 'column stripe_events.payment_intent_id does not exist' } };
        }
        if (opts.noCouponIdColumn && cols.includes('coupon_id')) {
          return { data: null, error: { code: '42703', message: 'column payments.coupon_id does not exist' } };
        }
        if (op === 'upsert') {
          if (rows.some((r) => r.event_id === patch.event_id)) return { data: [], error: null };
          rows.push({ error: null, received_at: new Date().toISOString(), ...patch });
          return { data: [{ event_id: patch.event_id }], error: null };
        }
        const hit = rows.filter((r) => filters.every((f) => f(r)) && (!orTakeOver || r.result === 'error'));
        if (op === 'update') hit.forEach((r) => Object.assign(r, patch));
        // Like PostgREST: only the selected columns come back.
        const pick = (r: Row): Row => cols && cols !== '*'
          ? Object.fromEntries(cols.split(',').map((c) => c.trim()).map((c) => [c, r[c]]))
          : { ...r };
        return { data: wantRows || op === 'select' ? hit.map(pick) : null, error: null };
      };
      const b: Record<string, unknown> = {
        select(c?: string) { cols = c ?? ''; wantRows = true; return b; },
        update(p: Row) { op = 'update'; patch = p; return b; },
        upsert(p: Row) { op = 'upsert'; patch = p; return b; },
        eq(k: string, v: unknown) { if (k === 'payment_intent_id') usesPaymentIntent = true; filters.push((r) => r[k] === v); return b; },
        neq(k: string, v: unknown) { if (k === 'payment_intent_id') usesPaymentIntent = true; filters.push((r) => r[k] !== v); return b; },
        in(k: string, v: unknown[]) { filters.push((r) => v.includes(r[k])); return b; },
        is(k: string, v: unknown) { filters.push((r) => (r[k] ?? null) === v); return b; },
        gt(k: string, v: number) { filters.push((r) => typeof r[k] === 'number' && (r[k] as number) > v); return b; },
        or() { orTakeOver = true; return b; },
        maybeSingle() {
          const r = exec();
          return Promise.resolve({ data: (r.data as Row[] | null)?.[0] ?? null, error: r.error });
        },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return Promise.resolve(exec()).then(res, rej); },
      };
      return b;
    },
  };
  return { client: client as unknown as SupabaseClient, rpcCalls };
}

/** The same call chain as index.ts: claim → handler in runLogged; duplicate ⇒ 200 without work. */
export async function deliver(supabase: SupabaseClient, type: string, id: string, pi = 'pi_1', object: Row = {}) {
  const event = { id, type, livemode: false, data: { object: { payment_intent: pi, ...object } } } as unknown as Stripe.Event;
  const logDb = supabase as unknown as LogDb;
  const claim = await claimEvent(logDb, event);
  if (claim === 'duplicate') return new Response('{}', { status: 200 });
  const handle = () => handleStripeEvent(event, supabase);
  return claim === 'claimed' ? await runLogged(logDb, event, handle) : await handle();
}
