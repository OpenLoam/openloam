// Event log for stripe-webhook: support + protection against double processing.
// Saves only id, type, account, livemode, time, result and a short error message, never the event's content.
// The log must never stop a purchase: if something goes wrong in logging the event is treated as without a log.

type Res = { data: unknown; error: unknown };
/** The part of the supabase-js query builder that the log uses (chainable and awaitable). */
export interface LogQuery extends PromiseLike<Res> {
  upsert(row: Record<string, unknown>, opts?: Record<string, unknown>): LogQuery;
  update(patch: Record<string, unknown>): LogQuery;
  select(cols?: string): LogQuery;
  eq(col: string, val: string): LogQuery;
  or(filter: string): LogQuery;
  maybeSingle(): PromiseLike<{ data: { result?: string } | null; error: unknown }>;
}
export type LogDb = { from(table: string): LogQuery };

export type EventLike = { id: string; type: string; livemode: boolean; account?: string | null };
export type EventResult = 'processed' | 'ignored' | 'error';
export type Claim =
  | 'claimed'      // we own the processing
  | 'duplicate'    // already done (processed/ignored): respond 200 without doing anything
  | 'inflight'     // another delivery is in progress right now: respond 409 so Stripe retries
  | 'unavailable'; // the log does not work: treat as before

/** A 'processing' row older than this is assumed to belong to a crashed run and may be taken over. */
export const STALE_PROCESSING_MS = 5 * 60_000;
// Cleaning of old rows (90 days) is handled by the pg_cron job 'stripe-events-prune' in the migration, not here.
// Force a rerun of an event that is already 'processed' (e.g. a resend from the Stripe dashboard):
// delete the row in the SQL Editor: delete from stripe_events where event_id = 'evt_…';

/** Event types that the webhook actually handles; others are logged as 'ignored'. */
export const HANDLED_TYPES = [
  'refund.created',
  'charge.refunded',
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
];

export async function claimEvent(db: LogDb, event: EventLike, now = Date.now()): Promise<Claim> {
  try {
    // Atomic claim: only one of several simultaneous deliveries gets the row back.
    const ins = await db.from('stripe_events')
      .upsert({
        event_id: event.id,
        type: event.type.slice(0, 100),
        account: event.account ?? null,
        livemode: event.livemode,
        result: 'processing',
      }, { onConflict: 'event_id', ignoreDuplicates: true })
      .select('event_id');
    if (ins.error) throw ins.error;
    if (Array.isArray(ins.data) && ins.data.length > 0) return 'claimed';

    // The row already existed. Take it over only if it is 'error' or stuck in 'processing'
    // (conditional UPDATE: the row lock means only one of several retries wins).
    const staleBefore = new Date(now - STALE_PROCESSING_MS).toISOString();
    const take = await db.from('stripe_events')
      .update({ result: 'processing', error: null, received_at: new Date(now).toISOString() })
      .eq('event_id', event.id)
      .or(`result.eq.error,and(result.eq.processing,received_at.lt.${staleBefore})`)
      .select('event_id');
    if (take.error) throw take.error;
    if (Array.isArray(take.data) && take.data.length > 0) return 'claimed';

    const cur = await db.from('stripe_events').select('result').eq('event_id', event.id).maybeSingle();
    if (cur.error) throw cur.error;
    return cur.data?.result === 'processing' ? 'inflight' : 'duplicate';
  } catch (err) {
    console.error('[stripe-webhook] event log unavailable, processing without a log:', err);
    return 'unavailable';
  }
}

export async function finishEvent(db: LogDb, eventId: string, result: EventResult, error?: string): Promise<void> {
  try {
    const { error: e } = await db.from('stripe_events')
      .update({ result, error: error ? error.slice(0, 500) : null })
      .eq('event_id', eventId);
    if (e) throw e;
  } catch (err) {
    console.error('[stripe-webhook] could not update the event log:', err);
  }
}

/**
 * Runs the handler and logs the outcome: status < 400 ⇒ processed (ignored for types we do not handle),
 * otherwise or on exception ⇒ error (Stripe retries and the row may then be taken over).
 * The response/exception is passed on unchanged.
 */
export async function runLogged(
  db: LogDb,
  event: EventLike,
  handler: () => Promise<Response>,
): Promise<Response> {
  let res: Response;
  try {
    res = await handler();
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : 'unknown error';
    await finishEvent(db, event.id, 'error', msg);
    throw err;
  }
  if (res.status >= 400) {
    await finishEvent(db, event.id, 'error', `HTTP ${res.status}`);
  } else {
    await finishEvent(db, event.id, HANDLED_TYPES.includes(event.type) ? 'processed' : 'ignored');
  }
  return res;
}
