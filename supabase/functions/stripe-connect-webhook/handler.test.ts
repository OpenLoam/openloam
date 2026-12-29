// Deno test: deno test --allow-env --node-modules-dir=auto supabase/functions/stripe-connect-webhook/
import { assertEquals } from 'jsr:@std/assert@1';
import type Stripe from 'npm:stripe@14';
import type { PlatformConfig } from '../_shared/platformClient.ts';
import { INSTALLATION_HEADER, SIGNATURE_HEADER, signEvent } from '../_shared/platformSignature.ts';
import type { LogDb } from '../stripe-webhook/eventLog.ts';
import { handleRequest, type ConnectionRow, type WebhookDeps } from './handler.ts';

const INSTALL = 'inst_test';
const SECRET = 'a'.repeat(40);
const NEXT = 'b'.repeat(40);
const ACCT = 'acct_ABC123';
const CFG: PlatformConfig = { url: 'https://platform.example', installationId: INSTALL, secrets: [SECRET, NEXT] };
const CONNECTED: ConnectionRow = { status: 'connected', account_id: ACCT, livemode: false };

const evt = (over: Record<string, unknown> = {}) => ({
  id: 'evt_1', type: 'checkout.session.completed', livemode: false, account: ACCT, data: { object: {} }, ...over,
});

function setup(row: ConnectionRow | null = CONNECTED, cfg: PlatformConfig | null = CFG) {
  const calls = { handled: [] as string[], cleared: 0, clearedAccount: '' };
  const deps: WebhookDeps = {
    platformConfig: cfg,
    store: {
      getRow: () => Promise.resolve(row),
      clearConnection: (a: string) => { calls.cleared++; calls.clearedAccount = a; return Promise.resolve(true); },
    },
    handleEvent: (e: Stripe.Event) => { calls.handled.push(e.id); return Promise.resolve(new Response('{"received":true}', { status: 200 })); },
  };
  return { calls, deps };
}

async function send(
  deps: WebhookDeps,
  body: unknown,
  o: { secret?: string | string[]; t?: number; installation?: string | null; header?: string | null; method?: string } = {},
) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const t = o.t ?? Math.floor(Date.now() / 1000);
  const headers: Record<string, string> = {};
  const inst = o.installation === undefined ? INSTALL : o.installation;
  if (inst !== null) headers[INSTALLATION_HEADER] = inst;
  const sig = o.header === undefined ? await signEvent(o.secret ?? SECRET, raw, t) : o.header;
  if (sig !== null) headers[SIGNATURE_HEADER] = sig;
  return handleRequest(new Request('https://x/functions/v1/stripe-connect-webhook', {
    method: o.method ?? 'POST', headers, body: o.method === 'GET' ? undefined : raw,
  }), deps);
}

Deno.test('valid event ⇒ handleStripeEvent is called and the response is passed on', async () => {
  const { calls, deps } = setup();
  const res = await send(deps, evt());
  assertEquals(res.status, 200);
  assertEquals(calls.handled, ['evt_1']);
});

Deno.test('rotation: signature with NEXT is accepted', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt(), { secret: NEXT })).status, 200);
  assertEquals(calls.handled.length, 1);
});

Deno.test('wrong signature ⇒ 401, the handler does not run', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt(), { secret: 'c'.repeat(40) })).status, 401);
  assertEquals(calls.handled.length, 0);
});

Deno.test('body changed after signing ⇒ 401', async () => {
  const { calls, deps } = setup();
  const header = await signEvent(SECRET, JSON.stringify(evt()));
  assertEquals((await send(deps, evt({ id: 'evt_2' }), { header })).status, 401);
  assertEquals(calls.handled.length, 0);
});

Deno.test('missing or broken signature header ⇒ 401', async () => {
  const { deps } = setup();
  assertEquals((await send(deps, evt(), { header: null })).status, 401);
  assertEquals((await send(deps, evt(), { header: 'nonsense' })).status, 401);
});

Deno.test('old t ⇒ 401', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt(), { t: Math.floor(Date.now() / 1000) - 301 })).status, 401);
  assertEquals((await send(deps, evt(), { t: Math.floor(Date.now() / 1000) + 301 })).status, 401);
  assertEquals(calls.handled.length, 0);
});

Deno.test('wrong or missing installation ⇒ 401', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt(), { installation: 'inst_other' })).status, 401);
  assertEquals((await send(deps, evt(), { installation: null })).status, 401);
  assertEquals(calls.handled.length, 0);
});

Deno.test('wrong account ⇒ 400, event without an account ⇒ 400', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt({ account: 'acct_OTHER' }))).status, 400);
  assertEquals((await send(deps, evt({ account: undefined }))).status, 400);
  assertEquals(calls.handled.length, 0);
});

Deno.test('wrong livemode ⇒ 400', async () => {
  const { calls, deps } = setup();
  assertEquals((await send(deps, evt({ livemode: true }))).status, 400);
  assertEquals(calls.handled.length, 0);
});

Deno.test('disconnected account ⇒ 200 and ignored (also deauthorize)', async () => {
  for (const row of [null, { status: 'disconnected', account_id: null, livemode: null } as ConnectionRow]) {
    const { calls, deps } = setup(row);
    assertEquals((await send(deps, evt())).status, 200);
    assertEquals((await send(deps, evt({ type: 'account.application.deauthorized' }))).status, 200);
    assertEquals(calls.handled.length, 0);
    assertEquals(calls.cleared, 0);
  }
});

Deno.test('deauthorize ⇒ the row is cleared, the handler does not run', async () => {
  const { calls, deps } = setup();
  const res = await send(deps, evt({ id: 'evt_d', type: 'account.application.deauthorized' }));
  assertEquals(res.status, 200);
  assertEquals(calls.cleared, 1);
  assertEquals(calls.handled.length, 0);
});

Deno.test('deauthorize for the wrong account does not clear', async () => {
  const { calls, deps } = setup();
  const res = await send(deps, evt({ type: 'account.application.deauthorized', account: 'acct_OTHER' }));
  assertEquals(res.status, 400);
  assertEquals(calls.cleared, 0);
});

Deno.test('deauthorize: failed clearing ⇒ 500 so that the platform retries', async () => {
  const { deps } = setup();
  deps.store.clearConnection = () => Promise.resolve(false);
  assertEquals((await send(deps, evt({ type: 'account.application.deauthorized' }))).status, 500);
});

Deno.test('platform not configured ⇒ 503 integration_not_configured, even with a "valid" signature', async () => {
  const { calls, deps } = setup(CONNECTED, null);
  const res = await send(deps, evt());
  assertEquals(res.status, 503);
  assertEquals(await res.json(), { error: 'integration_not_configured', integration: 'stripe_platform' });
  assertEquals(calls.handled.length, 0);
});

Deno.test('wrong method ⇒ 405; invalid JSON with a valid signature ⇒ 400', async () => {
  const { deps } = setup();
  assertEquals((await send(deps, evt(), { method: 'GET' })).status, 405);
  assertEquals((await send(deps, 'not json')).status, 400);
  assertEquals((await send(deps, { foo: 1 })).status, 400);
});

// ── The event log ────────────────────────────────────────────────────

function fakeLogDb(existing: string | null) {
  const updates: unknown[] = [];
  let chainKind = '';
  const q: Record<string, unknown> = {};
  const done = (data: unknown) => ({ data, error: null });
  const thenable = () => ({
    then: (res: (v: unknown) => unknown) => res(chainKind === 'upsert' ? done(existing === null ? [{ event_id: 'x' }] : []) : chainKind === 'update-take' ? done([]) : done(null)),
  });
  q.upsert = () => { chainKind = 'upsert'; return q; };
  q.update = (patch: unknown) => { updates.push(patch); chainKind = 'update-take'; return q; };
  q.select = () => q;
  q.eq = () => q;
  q.or = () => q;
  q.maybeSingle = () => Promise.resolve({ data: existing ? { result: existing } : null, error: null });
  Object.assign(q, thenable());
  return { db: { from: () => q } as unknown as LogDb, updates };
}

Deno.test('already processed event (stripe_events) ⇒ 200 without the handler running', async () => {
  const { calls, deps } = setup();
  deps.logDb = fakeLogDb('processed').db;
  assertEquals((await send(deps, evt())).status, 200);
  assertEquals(calls.handled.length, 0);
});

Deno.test('ongoing event ⇒ 409', async () => {
  const { calls, deps } = setup();
  deps.logDb = fakeLogDb('processing').db;
  assertEquals((await send(deps, evt())).status, 409);
  assertEquals(calls.handled.length, 0);
});

Deno.test('new event with a log ⇒ claimed, handled and logged as done', async () => {
  const { calls, deps } = setup();
  const log = fakeLogDb(null);
  deps.logDb = log.db;
  assertEquals((await send(deps, evt())).status, 200);
  assertEquals(calls.handled, ['evt_1']);
  assertEquals(log.updates.length, 1); // finishEvent
});

Deno.test('deauthorize older than the connection (resend after a switch) ⇒ 200 and the row is not touched', async () => {
  const connectedAt = new Date(Date.now() - 60_000).toISOString();
  const { calls, deps } = setup({ ...CONNECTED, connected_at: connectedAt });
  const old = Math.floor((Date.now() - 3_600_000) / 1000);
  const res = await send(deps, evt({ type: 'account.application.deauthorized', created: old }));
  assertEquals(res.status, 200);
  assertEquals(calls.cleared, 0);
});

Deno.test('deauthorize newer than the connection is cleared and conditioned on the account', async () => {
  const connectedAt = new Date(Date.now() - 3_600_000).toISOString();
  const { calls, deps } = setup({ ...CONNECTED, connected_at: connectedAt });
  const res = await send(deps, evt({ type: 'account.application.deauthorized', created: Math.floor(Date.now() / 1000) }));
  assertEquals(res.status, 200);
  assertEquals(calls.cleared, 1);
  assertEquals(calls.clearedAccount, ACCT);
});
