// Card payment of instructor fees. A branch of its own in the webhook: sessions with
// `metadata.kind = 'instructor_statement'` are handled only here and never reach the course, service
// or event flow. Every change happens in SECURITY DEFINER RPCs (migration 20261212130000) that only
// touch a statement in status `open` with exactly this session.
//
// - completed/async_payment_succeeded with a paid session ⇒ complete_instructor_statement_payment
// - expired/async_payment_failed ⇒ release_instructor_statement (fees back to `pending`)
// - completed but unpaid (card is the only payment method, so this should not happen) ⇒ nothing, wait for async_*
//
// Database error ⇒ 500 so that Stripe retries (the RPCs are safe to rerun). Missing or invalid
// statement id ⇒ 200 and a log line: a retry could never succeed.
import type { SessionLike } from './fulfil.ts';

export const INSTRUCTOR_STATEMENT_KIND = 'instructor_statement';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The smallest part of supabase-js used here. */
export interface StatementDb {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export function isInstructorStatementSession(session: Pick<SessionLike, 'metadata'>): boolean {
  return session.metadata?.kind === INSTRUCTOR_STATEMENT_KIND;
}

/** The session fields that recording a payment reads. */
export type PaidSessionLike = Pick<SessionLike, 'id' | 'amount_total' | 'currency' | 'payment_intent'>;

function paymentIntentId(session: PaidSessionLike): string | null {
  const pi = session.payment_intent;
  if (!pi) return null;
  return typeof pi === 'string' ? pi : pi.id ?? null;
}

/** Marks the statement paid with what Stripe says. Shared with create-instructor-statement. */
export function recordStatementPayment(db: StatementDb, statementId: string, session: PaidSessionLike) {
  return db.rpc('complete_instructor_statement_payment', {
    p_statement: statementId,
    p_session: session.id,
    p_amount_cents: session.amount_total ?? 0,
    p_currency: (session.currency ?? '').toUpperCase(),
    p_payment_intent: paymentIntentId(session),
  });
}

const ok = () => new Response(JSON.stringify({ received: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });

export async function handleInstructorStatementSession(
  eventType: string,
  session: SessionLike,
  db: StatementDb,
): Promise<Response> {
  const statementId = session.metadata?.statement_id ?? '';
  if (!UUID_RE.test(statementId)) {
    console.error('[stripe-webhook] instructor fee without a valid statement_id, session', session.id);
    return ok();
  }

  if (eventType === 'checkout.session.expired' || eventType === 'checkout.session.async_payment_failed') {
    const { data, error } = await db.rpc('release_instructor_statement', { p_statement: statementId, p_session: session.id });
    if (error) {
      console.error('[stripe-webhook] release_instructor_statement:', error.message);
      return new Response('Database error', { status: 500 });
    }
    console.log('[stripe-webhook] instructor fee', statementId, eventType, data === true ? 'released' : 'nothing to release');
    return ok();
  }

  if (eventType !== 'checkout.session.completed' && eventType !== 'checkout.session.async_payment_succeeded') {
    return ok();
  }
  if (session.payment_status !== 'paid') {
    console.log('[stripe-webhook] instructor fee', statementId, 'payment_status =', session.payment_status, '— waiting');
    return ok();
  }

  const { data, error } = await recordStatementPayment(db, statementId, session);
  if (error) {
    console.error('[stripe-webhook] complete_instructor_statement_payment:', error.message);
    return new Response('Database error', { status: 500 });
  }
  if (data !== 'paid' && data !== 'already_paid') {
    // The money is in but the statement is released or unknown: an admin has to sort it out in Stripe.
    console.error('[stripe-webhook] paid instructor fee could not be recorded:', statementId, session.id, data);
  }
  return ok();
}
