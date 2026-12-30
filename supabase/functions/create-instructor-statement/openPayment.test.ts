// Deno test: deno test --allow-env supabase/functions/create-instructor-statement/
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { handleCreateInstructorStatement, type Deps } from './handler.ts';
import { handleOpenPayment, sessionErrorState, sessionState, type CardStatement, type OpenPaymentDeps, type SessionState } from './openPayment.ts';
import { PlatformCallNotSupported, PlatformOpsError } from '../_shared/stripeOps.ts';
import { handleInstructorStatementSession, recordStatementPayment, type StatementDb } from '../stripe-webhook/instructorStatement.ts';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const ME = 'a0000000-0000-4000-8000-000000000002';
const OTHER = 'a0000000-0000-4000-8000-000000000003';
const ID = 'b0000000-0000-4000-8000-000000000001';
const PAY_URL = 'https://checkout.stripe.com/c/cs_1';
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

type StripeSession = { status: 'open' | 'complete' | 'expired'; paid: boolean };

/**
 * The statement as the RPCs treat it (migration 20261212130000) and the session as Stripe treats it, so that
 * the function and the webhook can be run against the same state.
 */
function world(over: Partial<OpenPaymentDeps> = {}, st: Partial<CardStatement> = {}, session: StripeSession = { status: 'open', paid: false }) {
  const row: CardStatement = { id: ID, status: 'open', sessionId: 'cs_1', accountId: null, expiresAt: iso(20), createdAt: iso(-11), ...st };
  const log: string[] = [];
  const stripeSession = () => ({
    id: 'cs_1', status: session.status, payment_status: session.paid ? 'paid' : 'unpaid', url: session.status === 'open' ? PAY_URL : null,
    amount_total: 1875, currency: 'sek', payment_intent: 'pi_1', metadata: { kind: 'instructor_statement', statement_id: ID },
  });
  const db: StatementDb = {
    rpc: async (fn, args) => {
      const bound = args.p_session == null || args.p_session === row.sessionId;
      if (fn === 'release_instructor_statement') {
        if (!bound || row.status !== 'open') return { data: false, error: null };
        row.status = 'cancelled';
        log.push('released');
        return { data: true, error: null };
      }
      if (!bound) return { data: 'not_found', error: null };
      if (row.status === 'paid') return { data: 'already_paid', error: null };
      if (row.status !== 'open') return { data: 'not_open', error: null };
      row.status = 'paid';
      log.push(`paid ${args.p_amount_cents} ${args.p_currency} ${args.p_payment_intent}`);
      return { data: 'paid', error: null };
    },
  };
  const deps: OpenPaymentDeps = {
    findCardStatement: async (user, id) => (user === ME && id === ID ? { ...row } : null),
    inspectSession: async () => sessionState(stripeSession()),
    expireSession: async () => {
      if (session.status !== 'open') throw new Error('not open');
      session.status = 'expired';
      log.push('ended');
    },
    releaseStatement: async (id, s = null) => (await db.rpc('release_instructor_statement', { p_statement: id, p_session: s })).data === true,
    completePayment: async (id, s) => String((await recordStatementPayment(db, id, s)).data),
    now: () => NOW,
    ...over,
  };
  const webhook = (type: string) => handleInstructorStatementSession(type, stripeSession() as never, db);
  const run = (action: 'resume' | 'cancel', user = ME, id: unknown = ID) => handleOpenPayment(action, id, user, deps);
  return { row, log, session, deps, webhook, run };
}
const ok = (outcome: string, extra = {}) => ({ status: 200, body: { ok: true, outcome, ...extra } });
const fail = (status: number, error: string) => ({ status, body: { error } });
const answers = (...states: SessionState[]) => async () => states.length > 1 ? states.shift()! : states[0];
const BOTH = ['resume', 'cancel'] as const;

Deno.test('only the own statement: others, unknown and malformed ids ⇒ 404 without asking Stripe', async () => {
  for (const action of BOTH) {
    const w = world({ inspectSession: async () => { throw new Error('must not be asked'); } });
    for (const [user, id] of [[OTHER, ID], [ME, OTHER], [ME, 'x'], [ME, null], [ME, { id: ID }]] as const) {
      assertEquals(await w.run(action, user, id), fail(404, 'statement_not_found'));
    }
  }
});

Deno.test('the caller comes from the session, never from the body', async () => {
  const w = world();
  const body = { action: 'cancel', statementId: ID, instructorId: ME, userId: ME };
  const as = (authorize: Deps['authorize']) => handleCreateInstructorStatement(body, { ...w.deps, authorize } as Deps);
  assertEquals((await as(async () => ({ ok: false, reason: 'no_token' }))).status, 401);
  assertEquals(await as(async () => ({ ok: true, userId: OTHER, email: 'o@ex.test', isAdmin: false, isInstructor: true })), fail(404, 'statement_not_found'));
  assertEquals(w.log, []);
  assertEquals(await as(async () => ({ ok: true, userId: ME, email: 'm@ex.test', isAdmin: false, isInstructor: true })), ok('released'));
});

Deno.test('resume: an open session gives its address and changes nothing', async () => {
  const w = world();
  assertEquals(await w.run('resume'), ok('open', { url: PAY_URL }));
  assertEquals(await w.run('resume'), ok('open', { url: PAY_URL }));
  assertEquals([w.log, w.row.status], [[], 'open']);
});

Deno.test('cancel: Stripe ends the session before the fees are released', async () => {
  const w = world();
  assertEquals(await w.run('cancel'), ok('released'));
  assertEquals(w.log, ['ended', 'released']);
});

Deno.test('the webhook never arrived: paid is recorded with the amounts from Stripe, expired is released', async () => {
  for (const action of BOTH) {
    const paid = world({}, {}, { status: 'complete', paid: true });
    assertEquals(await paid.run(action), ok('paid'));
    assertEquals(paid.log, ['paid 1875 SEK pi_1']);
    const expired = world({}, { expiresAt: iso(-600) }, { status: 'expired', paid: false });
    assertEquals(await expired.run(action), ok('released'));
    assertEquals(expired.log, ['released']);
  }
});

Deno.test('complete but not paid is being processed: never released', async () => {
  for (const action of BOTH) {
    const w = world({}, {}, { status: 'complete', paid: false });
    assertEquals(await w.run(action), ok('processing'));
    assertEquals(w.log, []);
  }
});

Deno.test('missing at Stripe: released only once it would have expired anyway', async () => {
  for (const action of BOTH) {
    const inspectSession = answers({ kind: 'missing' });
    const live = world({ inspectSession });
    assertEquals(await live.run(action), fail(409, 'payment_status_unknown'));
    assertEquals(live.log, []);
    const old = world({ inspectSession }, { expiresAt: iso(-61) });
    assertEquals(await old.run(action), ok('not_found'));
    assertEquals(old.log, ['released']);
  }
});

Deno.test('no answer from Stripe: nothing is released, however old the statement is', async () => {
  for (const action of BOTH) {
    const w = world({ inspectSession: answers({ kind: 'unavailable' }) }, { expiresAt: iso(-10_000) });
    assertEquals(await w.run(action), fail(503, 'stripe_unavailable'));
    assertEquals(w.log, []);
  }
});

Deno.test('the key is rejected: an error of its own, nothing is released', async () => {
  for (const action of BOTH) {
    const w = world({ inspectSession: answers({ kind: 'rejected' }) }, { expiresAt: iso(-10_000) });
    assertEquals(await w.run(action), fail(503, 'stripe_key_rejected'));
    assertEquals(w.log, []);
  }
});

Deno.test('cancel: Stripe did not end the session', async () => {
  const expireSession = async () => { throw new Error('timeout'); };
  const still = world({ expireSession });
  assertEquals(await still.run('cancel'), fail(503, 'stripe_unavailable'));
  const silent = world({ expireSession, inspectSession: answers({ kind: 'open', url: PAY_URL }, { kind: 'unavailable' }) });
  assertEquals(await silent.run('cancel'), fail(503, 'stripe_unavailable'));
  // The call timed out but went through.
  const done = world({ expireSession, inspectSession: answers({ kind: 'open', url: PAY_URL }, { kind: 'expired' }) });
  assertEquals(await done.run('cancel'), ok('released'));
  assertEquals([still.log, silent.log, done.log], [[], [], ['released']]);
});

Deno.test('platform mode: can be cancelled but not resumed, and a refusal releases nothing', async () => {
  const inspectSession = answers({ kind: 'unreadable' });
  const w = world({ inspectSession }, { accountId: 'acct_1' });
  assertEquals(await w.run('resume'), fail(409, 'resume_not_supported'));
  assertEquals(await w.run('cancel'), ok('released'));
  assertEquals(w.log, ['ended', 'released']);
  const paid = world({ inspectSession }, { accountId: 'acct_1' }, { status: 'complete', paid: true });
  assertEquals(await paid.run('cancel'), fail(409, 'payment_status_unknown'));
  assertEquals(paid.log, []);
});

Deno.test('platform mode: no answer about the status ⇒ cancelled only if the platform ends the session', async () => {
  const inspectSession = answers({ kind: 'unavailable' });
  const w = world({ inspectSession }, { accountId: 'acct_1' });
  assertEquals(await w.run('resume'), fail(503, 'stripe_unavailable'));
  assertEquals(await w.run('cancel'), ok('released'));
  const paid = world({ inspectSession }, { accountId: 'acct_1' }, { status: 'complete', paid: true });
  assertEquals(await paid.run('cancel'), fail(503, 'stripe_unavailable'));
  const ownKey = world({ inspectSession });
  assertEquals(await ownKey.run('cancel'), fail(503, 'stripe_unavailable'));
  assertEquals([w.log, paid.log, ownKey.log], [['ended', 'released'], [], []]);
});

Deno.test('race: paid between the question and the ending ⇒ paid, never released', async () => {
  const w = world();
  w.deps.expireSession = async () => { w.session.status = 'complete'; w.session.paid = true; throw new Error('already complete'); };
  assertEquals(await w.run('cancel'), ok('paid'));
  assertEquals(w.log, ['paid 1875 SEK pi_1']);
  assertEquals((await w.webhook('checkout.session.completed')).status, 200);
  assertEquals(w.log.length, 1);
});

Deno.test('race: the webhook gets there first, in either direction', async () => {
  const expired = world();
  const end = expired.deps.expireSession;
  expired.deps.expireSession = async (...a) => { await end(...a); await expired.webhook('checkout.session.expired'); };
  assertEquals(await expired.run('cancel'), ok('released'));
  assertEquals(expired.log, ['ended', 'released']);

  for (const action of BOTH) {
    const paid = world({}, {}, { status: 'complete', paid: true });
    const inspect = paid.deps.inspectSession;
    paid.deps.inspectSession = async (...a) => { await paid.webhook('checkout.session.completed'); return inspect(...a); };
    assertEquals(await paid.run(action), ok('paid'));
    assertEquals(paid.log.length, 1);
  }
});

Deno.test('double click and two tabs: one release or one payment, the same answer', async () => {
  const w = world();
  assertEquals(await Promise.all([w.run('cancel'), w.run('cancel')]), [ok('released'), ok('released')]);
  assertEquals(w.log, ['ended', 'released']);
  assertEquals(await w.run('resume'), ok('released'));

  const paid = world({}, {}, { status: 'complete', paid: true });
  assertEquals(await Promise.all([paid.run('resume'), paid.run('cancel')]), [ok('paid'), ok('paid')]);
  assertEquals(await paid.run('cancel'), ok('paid'));
  assertEquals(paid.log.length, 1);
});

Deno.test('no session attached: left alone while it may be being created, then released without Stripe', async () => {
  const none = { sessionId: null, expiresAt: null };
  const inspectSession = async () => { throw new Error('must not be asked'); };
  for (const action of BOTH) {
    const fresh = world({ inspectSession }, { ...none, createdAt: iso(-9) });
    assertEquals(await fresh.run(action), fail(409, 'checkout_in_progress'));
    assertEquals(fresh.log, []);
    const old = world({ inspectSession }, { ...none, createdAt: iso(-11) });
    assertEquals(await old.run(action), ok('released'));
  }
});

Deno.test('paid at Stripe but released here ⇒ an error, not a thank you', async () => {
  const w = world({ completePayment: async () => 'not_open' }, {}, { status: 'complete', paid: true });
  assertEquals(await w.run('resume'), fail(409, 'payment_not_recorded'));
});

Deno.test('a database error is thrown (500), never taken as done', async () => {
  const w = world({ releaseStatement: async () => { throw new Error('db'); } });
  await assertRejects(() => w.run('cancel'));
});

Deno.test('sessionState: a status or address that is not understood is never trusted', () => {
  assertEquals(sessionState({ id: 'x', status: 'open', url: 'http://pay.example' }), { kind: 'open', url: null });
  assertEquals(sessionState({ id: 'x', status: 'complete', payment_status: 'no_payment_required' }), { kind: 'processing' });
  assertEquals(sessionState({ id: 'x', status: 'new_status', payment_status: 'paid' }), { kind: 'unavailable' });
  assertEquals(sessionState({ id: 'x' }), { kind: 'unavailable' });
});

Deno.test('what an error from Stripe or the platform says about the session', () => {
  const kind = (err: unknown) => sessionErrorState(err).kind;
  assertEquals(kind(new PlatformCallNotSupported()), 'unreadable');
  assertEquals(kind(new PlatformOpsError('account_mismatch')), 'unreadable');
  assertEquals(kind(new PlatformOpsError('stripe_error', { code: 'resource_missing' })), 'missing');
  assertEquals(kind(new PlatformOpsError('platform_unavailable')), 'unavailable');
  assertEquals(kind(Object.assign(new Error(), { code: 'resource_missing', statusCode: 404 })), 'missing');
  assertEquals(kind(Object.assign(new Error(), { statusCode: 401 })), 'rejected');
  assertEquals(kind(new Error('timeout')), 'unavailable');
});
