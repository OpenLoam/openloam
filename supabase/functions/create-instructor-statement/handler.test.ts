// Deno test: deno test --allow-env supabase/functions/create-instructor-statement/
import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import {
  adminStatementMailHtml, handleCreateInstructorStatement,
  type CheckoutStart, type CreateStatementInput, type Deps, type StatementResult,
} from './handler.ts';
import { isLiveStatement, type CardStatement } from './openPayment.ts';
import type { AuthzResult } from '../_shared/authz.ts';
import { DEFAULT_TAX_PROFILE, type TaxProfile } from '../_shared/taxProfile.ts';

const CALLER = 'a0000000-0000-4000-8000-000000000002';
const instructor: AuthzResult = { ok: true, userId: CALLER, email: 'u@ex.test', isAdmin: false, isInstructor: true };
const company = { name: 'Firma <AB>', orgNr: '556677-8899', address: 'Gatan 1\n111 22 Stad', email: 'faktura@firma.test', reference: '' };
const statement: StatementResult = { statementId: 's1', feeCount: 2, currency: 'SEK', netCents: 1500, taxRate: 25, taxCents: 375 };

const NOW = Date.parse('2026-12-12T12:00:00Z');

interface World {
  deps: Deps; created: CreateStatementInput[]; saved: string[]; mails: { subject: string; html: string }[];
  expired: string[]; released: string[]; started: number; attached: [string, string, string, string | null][];
}

type WorldOpts = Partial<Deps> & {
  tax?: TaxProfile; result?: StatementResult | null | 'checkout_in_progress';
  open?: CardStatement[]; checkout?: CheckoutStart;
};

function world(over: WorldOpts = {}): World {
  const w: World = { created: [], saved: [], mails: [], expired: [], released: [], started: 0, attached: [], deps: null as unknown as Deps };
  w.deps = {
    authorize: async () => instructor,
    taxProfile: async () => over.tax ?? DEFAULT_TAX_PROFILE,
    createStatement: async (input) => { w.created.push(input); return over.result === undefined ? statement : over.result; },
    saveProfile: async (userId) => { w.saved.push(userId); },
    notifyAdmin: async (m) => { w.mails.push(m); },
    openCardStatements: async () => over.open ?? [],
    expireSession: async (id) => { w.expired.push(id); },
    releaseStatement: async (id) => { w.released.push(id); return true; },
    inspectSession: async () => ({ kind: 'open', url: 'https://checkout.stripe.com/c/cs_old' }),
    completePayment: async () => 'paid',
    findCardStatement: async () => null,
    startCheckout: async () => { w.started++; return over.checkout ?? { ok: true, sessionId: 'cs_new', url: 'https://checkout.stripe.com/c/cs_new', accountId: null }; },
    attachCheckout: async (id, sessionId, exp, acct) => { w.attached.push([id, sessionId, exp, acct]); },
    now: () => NOW,
    ...over,
  };
  return w;
}

Deno.test('without login ⇒ 401 and no summary', async () => {
  const w = world({ authorize: async () => ({ ok: false, reason: 'no_token' }) });
  const r = await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps);
  assertEquals(r.status, 401);
  assertEquals(w.created.length, 0);
});

Deno.test('unknown payment method ⇒ 400 unsupported_method', async () => {
  const w = world();
  const r = await handleCreateInstructorStatement({ method: 'swish' }, w.deps);
  assertEquals(r, { status: 400, body: { error: 'unsupported_method' } });
  assertEquals(w.created.length, 0);
});

Deno.test('invalid invoice details ⇒ 400 with error code', async () => {
  const w = world();
  const r = await handleCreateInstructorStatement({ method: 'invoice', company: { ...company, orgNr: 'abc' } }, w.deps);
  assertEquals(r, { status: 400, body: { error: 'invalid_org_nr' } });
  assertEquals(w.created.length, 0);
});

Deno.test('the summary applies to the own fees of the caller with the tax profile rate', async () => {
  const w = world();
  const r = await handleCreateInstructorStatement({ method: 'invoice', company, instructorId: 'någon-annan' }, w.deps);
  assertEquals(r.status, 200);
  assertEquals(w.created.length, 1);
  assertEquals(w.created[0].instructorId, CALLER);
  assertEquals(w.created[0].taxRate, 25);
  assertEquals(w.created[0].taxName, 'moms');
  assertEquals(w.created[0].details?.companyName, 'Firma <AB>');
  assertEquals((r.body as { totalCents: number }).totalCents, 1875);
  assertEquals(w.saved, [CALLER]);
});

Deno.test('no tax when the profile is not registered', async () => {
  const w = world({ tax: { ...DEFAULT_TAX_PROFILE, registered: false } });
  await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps);
  assertEquals(w.created[0].taxRate, 0);
});

Deno.test('no fees to summarize ⇒ 409 and no side effects', async () => {
  const w = world({ result: null });
  const r = await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'nothing_to_bill' } });
  assertEquals(w.saved.length, 0);
  assertEquals(w.mails.length, 0);
});

Deno.test('errors in the side effects do not stop the summary', async () => {
  const w = world({
    saveProfile: async () => { throw new Error('profil'); },
    notifyAdmin: async () => { throw new Error('mejl'); },
  });
  const r = await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps);
  assertEquals(r.status, 200);
});

Deno.test('the admin mail escapes user text', () => {
  const html = adminStatementMailHtml({
    instructorEmail: '<x>@ex.se', taxName: 'moms', statement,
    details: { companyName: 'Firma <AB>', orgNr: '556677-8899', address: 'Gatan 1\nStad', email: 'f@firma.test', reference: '<ref>' },
  });
  assertFalse(html.includes('<AB>'));
  assertFalse(html.includes('<ref>'));
  assertStringIncludes(html, 'Firma &lt;AB&gt;');
  assertStringIncludes(html, 'Gatan 1<br>Stad');
  assert(html.includes('18,75 SEK') || html.includes('18.75 SEK'));
});

// ── Card (part 2) ─────────────────────────────────────────────────────────────

Deno.test('card: creates statement and session, attaches them and returns the url', async () => {
  const w = world();
  const r = await handleCreateInstructorStatement({ method: 'card', company: { name: 'ignoreras' }, instructorId: 'annan' }, w.deps);
  assertEquals(r.status, 200);
  const body = r.body as { url: string; totalCents: number };
  assertEquals(body.url, 'https://checkout.stripe.com/c/cs_new');
  assertEquals(body.totalCents, 1875);
  assertEquals(w.created[0].method, 'card');
  assertEquals(w.created[0].instructorId, CALLER);
  assertEquals(w.created[0].details, null);
  assertEquals(w.attached, [['s1', 'cs_new', new Date(NOW + 31 * 60_000).toISOString(), null]]);
  assertEquals(w.released, []);
  assertEquals(w.saved.length + w.mails.length, 0);
});

Deno.test('card: a live earlier session is expired and released before the new one', async () => {
  const order: string[] = [];
  const w = world({
    open: [{ id: 'old', status: 'open', accountId: null, sessionId: 'cs_old', expiresAt: new Date(NOW + 10 * 60_000).toISOString(), createdAt: new Date(NOW).toISOString() }],
    expireSession: async (id) => { order.push('expire:' + id); },
    releaseStatement: async (id) => { order.push('release:' + id); return true; },
    createStatement: async () => { order.push('create'); return statement; },
  });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r.status, 200);
  assertEquals(order, ['expire:cs_old', 'release:old', 'create']);
});

Deno.test('card: earlier session cannot be expired ⇒ 409 and nothing is released', async () => {
  const w = world({
    open: [{ id: 'old', status: 'open', accountId: null, sessionId: 'cs_old', expiresAt: new Date(NOW + 10 * 60_000).toISOString(), createdAt: new Date(NOW).toISOString() }],
    expireSession: async () => { throw new Error('session already complete'); },
  });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'checkout_in_progress' } });
  assertEquals(w.released, []);
  assertEquals(w.created.length, 0);
});

Deno.test('card: open statement without session (another request in flight) ⇒ 409', async () => {
  const w = world({ open: [{ id: 'old', status: 'open', accountId: null, sessionId: null, expiresAt: null, createdAt: new Date(NOW - 60_000).toISOString() }] });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'checkout_in_progress' } });
  assertEquals(w.created.length, 0);
});

const ABANDONED: CardStatement = {
  id: 'old', status: 'open', accountId: null, sessionId: 'cs_old',
  expiresAt: new Date(NOW - 2 * 3600_000).toISOString(), createdAt: new Date(NOW - 3 * 3600_000).toISOString(),
};

for (const body of [{ method: 'card' }, { method: 'invoice', company }]) {
  Deno.test(`${body.method}: an abandoned payment that turns out to be paid is recorded, not billed again`, async () => {
    const order: string[] = [];
    const w = world({
      open: [ABANDONED],
      inspectSession: async () => ({ kind: 'paid', session: { id: 'cs_old', amount_total: 1875, currency: 'sek' } }),
      completePayment: async (id, s) => { order.push(`paid:${id}:${s.id}`); return 'paid'; },
      createStatement: async () => { order.push('create'); return null; },
    });
    const r = await handleCreateInstructorStatement(body, w.deps);
    assertEquals(r, { status: 409, body: { error: 'nothing_to_bill' } });
    assertEquals(order, ['paid:old:cs_old', 'create']);
    assertEquals(w.released, []);
  });

  Deno.test(`${body.method}: no answer about an abandoned payment ⇒ 409, nothing released or created`, async () => {
    const w = world({ open: [ABANDONED], inspectSession: async () => ({ kind: 'unavailable' }) });
    const r = await handleCreateInstructorStatement(body, w.deps);
    assertEquals(r, { status: 409, body: { error: 'checkout_in_progress' } });
    assertEquals([w.released.length, w.created.length], [0, 0]);
  });

  Deno.test(`${body.method}: Stripe rejects the key ⇒ its own error, nothing released or created`, async () => {
    const w = world({ open: [ABANDONED], inspectSession: async () => ({ kind: 'rejected' }) });
    assertEquals(await handleCreateInstructorStatement(body, w.deps), { status: 503, body: { error: 'stripe_key_rejected' } });
    assertEquals([w.released.length, w.created.length], [0, 0]);
  });

  Deno.test(`${body.method}: an abandoned payment that can't be asked about is left to the RPC`, async () => {
    const w = world({
      open: [ABANDONED], inspectSession: async () => ({ kind: 'unreadable' }), expireSession: async () => { throw new Error('no'); },
    });
    assertEquals((await handleCreateInstructorStatement(body, w.deps)).status, 200);
    assertEquals([w.released.length, w.created.length], [0, 1]);
  });
}

Deno.test('card: the earlier payment is being processed ⇒ 409 and nothing created', async () => {
  const w = world({ open: [ABANDONED], inspectSession: async () => ({ kind: 'processing' }) });
  assertEquals(await handleCreateInstructorStatement({ method: 'card' }, w.deps), { status: 409, body: { error: 'checkout_in_progress' } });
  assertEquals(w.created.length, 0);
});

Deno.test('invoice: a live card payment is not touched', async () => {
  const w = world({
    result: 'checkout_in_progress',
    open: [{ ...ABANDONED, expiresAt: new Date(NOW + 60_000).toISOString() }],
    inspectSession: async () => { throw new Error('must not be asked'); },
  });
  assertEquals((await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps)).status, 409);
  assertEquals([w.expired.length, w.released.length], [0, 0]);
});

Deno.test('card: the RPC says checkout_in_progress ⇒ 409', async () => {
  const w = world({ result: 'checkout_in_progress' });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'checkout_in_progress' } });
  assertEquals(w.started, 0);
});

Deno.test('card: no fees ⇒ 409 nothing_to_bill without a session', async () => {
  const w = world({ result: null });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'nothing_to_bill' } });
  assertEquals(w.started, 0);
});

Deno.test('card: amount below the Stripe minimum ⇒ 400 and the statement is released', async () => {
  const w = world({ result: { ...statement, netCents: 200, taxCents: 50 } });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 400, body: { error: 'amount_too_small' } });
  assertEquals(w.released, ['s1']);
  assertEquals(w.started, 0);
});

Deno.test('card: Stripe missing ⇒ the error response is passed on and the statement released', async () => {
  const w = world({ checkout: { ok: false, status: 503, body: { error: 'integration_not_configured', integration: 'stripe' } } });
  const r = await handleCreateInstructorStatement({ method: 'card' }, w.deps);
  assertEquals(r, { status: 503, body: { error: 'integration_not_configured', integration: 'stripe' } });
  assertEquals(w.released, ['s1']);
  assertEquals(w.attached, []);
});

Deno.test('card: Stripe throws ⇒ the statement is released and the error passed on', async () => {
  const w = world({ startCheckout: async () => { throw new Error('network'); } });
  let threw = false;
  try { await handleCreateInstructorStatement({ method: 'card' }, w.deps); } catch { threw = true; }
  assert(threw);
  assertEquals(w.released, ['s1']);
});

Deno.test('card: attaching fails ⇒ the session is expired and the statement released', async () => {
  const w = world({ attachCheckout: async () => { throw new Error('db'); } });
  let threw = false;
  try { await handleCreateInstructorStatement({ method: 'card' }, w.deps); } catch { threw = true; }
  assert(threw);
  assertEquals(w.expired, ['cs_new']);
  assertEquals(w.released, ['s1']);
});

Deno.test('isLiveStatement: expiry + one hour, otherwise created + 35 min', () => {
  const base = { id: 'x', sessionId: 'cs', createdAt: new Date(NOW).toISOString() };
  assert(isLiveStatement({ ...base, expiresAt: new Date(NOW - 59 * 60_000).toISOString() }, NOW));
  assertFalse(isLiveStatement({ ...base, expiresAt: new Date(NOW - 61 * 60_000).toISOString() }, NOW));
  assert(isLiveStatement({ ...base, expiresAt: null, createdAt: new Date(NOW - 90 * 60_000).toISOString() }, NOW));
  assertFalse(isLiveStatement({ ...base, expiresAt: null, createdAt: new Date(NOW - 100 * 60_000).toISOString() }, NOW));
});

Deno.test('invoice while a card session is live ⇒ 409 checkout_in_progress', async () => {
  const w = world({ result: 'checkout_in_progress' });
  const r = await handleCreateInstructorStatement({ method: 'invoice', company }, w.deps);
  assertEquals(r, { status: 409, body: { error: 'checkout_in_progress' } });
  assertEquals(w.saved.length, 0);
});
