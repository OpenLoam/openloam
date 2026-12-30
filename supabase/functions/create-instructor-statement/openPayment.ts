/**
 * Resume or cancel a card payment of instructor fees that was left halfway.
 *
 * The statement's status alone never decides anything here: Stripe is asked for the session's real status, so
 * a statement is settled also when the webhook never arrived. The database is changed only by the same RPCs
 * as in the webhook. They lock the statement and only touch one that is still `open`, so a webhook, a second
 * tab or a double click at the same moment is harmless.
 *
 * - paid ⇒ complete_instructor_statement_payment, for both actions
 * - complete but not paid ⇒ still being processed, nothing changes
 * - expired ⇒ released
 * - open ⇒ resume: the session's address (never stored or logged). Cancel: Stripe ends the session first.
 *   Stripe refuses that for a paid session, and then the status is read again.
 * - Stripe doesn't know the session ⇒ released only when it would have expired anyway, with an answer of its own
 *   (`not_found`): it could have been paid on another Stripe account, if the key has been changed since
 * - no answer ⇒ nothing changes
 *
 * Through a platform (Stripe Connect) the platform is asked instead. One that lacks that endpoint can't answer:
 * such a payment can be cancelled but not resumed.
 */
import type { PaidSessionLike } from '../stripe-webhook/instructorStatement.ts';
import { isKeyRejectedByStripe, isMissingInStripe, PlatformCallNotSupported, PlatformOpsError } from '../_shared/stripeOps.ts';

/** A card statement of the caller's. */
export interface CardStatement {
  id: string;
  status: string;
  sessionId: string | null;
  /** The connected account the session was created on, `null` = own keys. */
  accountId: string | null;
  /** ISO time when the Stripe session expires, `null` if no session has been attached yet. */
  expiresAt: string | null;
  createdAt: string;
}

export type SessionState =
  | { kind: 'open'; url: string | null }
  | { kind: 'paid'; session: PaidSessionLike }
  | { kind: 'processing' }
  | { kind: 'expired' }
  /** Stripe answered that there is no such session. */
  | { kind: 'missing' }
  /** The status can't be read at all (a platform without the endpoint, or the key or account is gone). */
  | { kind: 'unreadable' }
  /** Stripe does not accept the key: waiting does not help, the site owner has to fix it. */
  | { kind: 'rejected' }
  /** No usable answer right now. */
  | { kind: 'unavailable' };

export interface OpenPaymentDeps {
  /** Never throws. */
  inspectSession(sessionId: string, accountId: string | null): Promise<SessionState>;
  /** Ends a Stripe session. Throws if that is not possible (e.g. already paid). */
  expireSession(sessionId: string, accountId: string | null): Promise<void>;
  /** RPC release_instructor_statement: `open` ⇒ `cancelled`, fees back to `pending`. False if it was not open. */
  releaseStatement(statementId: string, sessionId?: string | null): Promise<boolean>;
  /** RPC complete_instructor_statement_payment. */
  completePayment(statementId: string, session: PaidSessionLike): Promise<string>;
  /** A card statement that belongs to the instructor, otherwise null. */
  findCardStatement(instructorId: string, statementId: string): Promise<CardStatement | null>;
  now(): number;
}

/** How long an open statement counts as live after its session expired (same as in the migration). */
export const OPEN_STATEMENT_GRACE_MS = 60 * 60 * 1000;
/** Without an attached session it is assumed to expire this long after the statement was created (same as in the migration). */
export const UNATTACHED_EXPIRY_MS = 35 * 60 * 1000;
/**
 * A statement without a session is being created by another request for at most this long (longer than an edge
 * function can run). After that nobody will attach one, and nobody has been given its address: it can be released.
 */
export const CREATING_MS = 10 * 60 * 1000;

export function isLiveStatement(s: Pick<CardStatement, 'expiresAt' | 'createdAt'>, nowMs: number): boolean {
  const expires = s.expiresAt ? Date.parse(s.expiresAt) : Date.parse(s.createdAt) + UNATTACHED_EXPIRY_MS;
  return Number.isNaN(expires) || expires + OPEN_STATEMENT_GRACE_MS > nowMs;
}

/** Stripe's session (retrieve) ⇒ state. Anything unknown counts as no answer. */
export function sessionState(s: PaidSessionLike & { status?: string | null; payment_status?: string | null; url?: string | null }): SessionState {
  if (s.status === 'expired') return { kind: 'expired' };
  if (s.status === 'open') return { kind: 'open', url: s.url?.startsWith('https://') ? s.url : null };
  if (s.status === 'complete') return s.payment_status === 'paid' ? { kind: 'paid', session: s } : { kind: 'processing' };
  return { kind: 'unavailable' };
}

/** What an error when the session is fetched says about it. */
export function sessionErrorState(err: unknown): SessionState {
  if (isMissingInStripe(err)) return { kind: 'missing' };
  if (err instanceof PlatformCallNotSupported || (err instanceof PlatformOpsError && err.code === 'account_mismatch')) return { kind: 'unreadable' };
  return { kind: isKeyRejectedByStripe(err) ? 'rejected' : 'unavailable' };
}

export type PaymentAction = 'resume' | 'cancel';
export type PaymentError =
  | 'checkout_in_progress' | 'stripe_unavailable' | 'stripe_key_rejected' | 'payment_status_unknown' | 'resume_not_supported' | 'payment_not_recorded';
export type PaymentOutcome =
  | { outcome: 'open'; url: string }
  | { outcome: 'paid' | 'processing' | 'released' | 'not_found' }
  | { error: PaymentError };

/** Resumes or cancels an `open` statement. Throws only when the database fails. */
export async function settleOpenStatement(action: PaymentAction, st: CardStatement, deps: OpenPaymentDeps): Promise<PaymentOutcome> {
  if (!st.sessionId) {
    const created = Date.parse(st.createdAt);
    if (Number.isNaN(created) || created + CREATING_MS > deps.now()) return { error: 'checkout_in_progress' };
    await deps.releaseStatement(st.id);
    return { outcome: 'released' };
  }
  const sessionId = st.sessionId;

  let state = await deps.inspectSession(sessionId, st.accountId);
  // A platform that did not answer the question may still end the session, and only an open one can be ended.
  const silentPlatform = state.kind === 'unavailable' && st.accountId !== null;
  if (action === 'cancel' && (state.kind === 'open' || state.kind === 'unreadable' || silentPlatform)) {
    try {
      await deps.expireSession(sessionId, st.accountId);
      state = { kind: 'expired' };
    } catch (e) {
      // Paid or expired in the meantime, or no contact: only a new answer tells which.
      console.warn('[instructor-statement] the session could not be ended:', e instanceof Error ? e.message : 'error');
      state = await deps.inspectSession(sessionId, st.accountId);
      if (state.kind === 'open') return { error: 'stripe_unavailable' };
    }
  }

  switch (state.kind) {
    case 'open':
      return state.url ? { outcome: 'open', url: state.url } : { error: 'stripe_unavailable' };
    case 'paid': {
      const result = await deps.completePayment(st.id, state.session);
      if (result === 'paid' || result === 'already_paid') return { outcome: 'paid' };
      // The money is in but the statement is no longer open: an admin has to sort it out in Stripe.
      console.error('[instructor-statement] paid but could not be recorded:', st.id, sessionId, result);
      return { error: 'payment_not_recorded' };
    }
    case 'processing':
      return { outcome: 'processing' };
    case 'missing':
      if (isLiveStatement(st, deps.now())) return { error: 'payment_status_unknown' };
      console.error('[instructor-statement] not found at Stripe, released after its expiry. Check that it was not paid on another account:', st.id);
      await deps.releaseStatement(st.id, sessionId);
      return { outcome: 'not_found' };
    case 'expired':
      // False = the webhook or another tab was first, with the same result.
      await deps.releaseStatement(st.id, sessionId);
      return { outcome: 'released' };
    case 'unreadable':
      return { error: action === 'resume' ? 'resume_not_supported' : 'payment_status_unknown' };
    case 'rejected':
      return { error: 'stripe_key_rejected' };
    default:
      return { error: 'stripe_unavailable' };
  }
}

const ERROR_STATUS: Record<PaymentError, number> = {
  checkout_in_progress: 409,
  stripe_unavailable: 503,
  stripe_key_rejected: 503,
  payment_status_unknown: 409,
  resume_not_supported: 409,
  payment_not_recorded: 409,
};

/** `{ action: 'resume' | 'cancel', statementId }` from the instructor. `userId` is the verified caller. */
export async function handleOpenPayment(
  action: PaymentAction, statementId: unknown, userId: string, deps: OpenPaymentDeps,
): Promise<{ status: number; body: unknown }> {
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const st = typeof statementId === 'string' && uuid.test(statementId) ? await deps.findCardStatement(userId, statementId) : null;
  if (!st) return { status: 404, body: { error: 'statement_not_found' } };
  // Already settled by the webhook, another tab or an earlier click.
  if (st.status === 'paid') return { status: 200, body: { ok: true, outcome: 'paid' } };
  if (st.status !== 'open') return { status: 200, body: { ok: true, outcome: 'released' } };

  const result = await settleOpenStatement(action, st, deps);
  if ('error' in result) return { status: ERROR_STATUS[result.error], body: { error: result.error } };
  return { status: 200, body: { ok: true, ...result } };
}
