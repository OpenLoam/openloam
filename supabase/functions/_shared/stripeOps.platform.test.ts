// Deno test: deno test --allow-env supabase/functions/_shared/stripeOps.platform.test.ts
// Stripe Connect stage 5: choice between own keys and the platform, and platform mode against a mocked platform.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  type ConnectionInfo,
  createPlatformOps,
  isMissingInStripe,
  PlatformCallNotSupported,
  PlatformOpsError,
  platformErrorResponse,
  resolveCheckoutOps,
  resolveRefundOps,
  resolveWebhookOps,
  type StripeClientLike,
  type StripeOpsDeps,
} from './stripeOps.ts';
import type { PlatformConfig, PlatformRequest, PlatformResult } from './platformClient.ts';

const cors = { 'Access-Control-Allow-Origin': '*' };
const CONFIG: PlatformConfig = { url: 'https://platform.example', installationId: 'inst_1', secrets: ['s'] };
const ACCT = 'acct_1ABC';
const CONNECTED: ConnectionInfo = { status: 'connected', account_id: ACCT, livemode: false, active: true };

function keysClient(calls: string[]): StripeClientLike {
  return {
    checkout: { sessions: {
      create: () => { calls.push('keys.create'); return Promise.resolve({ id: 'cs_keys', url: 'https://checkout.stripe.com/k' } as never); },
      expire: () => { calls.push('keys.expire'); return Promise.resolve({}); },
      retrieve: () => { calls.push('keys.retrieve'); return Promise.resolve({ id: 'cs_keys', status: 'open' } as never); },
    } },
    refunds: { create: () => { calls.push('keys.refund'); return Promise.resolve({ id: 're_keys', status: 'succeeded' }); } },
    webhooks: { constructEventAsync: () => Promise.reject(new Error('unused')) },
  };
}

function setup(opts: {
  conn?: ConnectionInfo | null | 'throw';
  config?: PlatformConfig | null;
  key?: string;
  reply?: (req: PlatformRequest) => PlatformResult<unknown>;
} = {}) {
  const calls: string[] = [];
  const requests: PlatformRequest[] = [];
  const deps: StripeOpsDeps = {
    getEnv: (n) => (n === 'STRIPE_SECRET_KEY' ? (opts.key ?? 'sk_test_x') : undefined),
    createClient: () => keysClient(calls),
    loadConnection: () => opts.conn === 'throw' ? Promise.reject(new Error('x')) : Promise.resolve(opts.conn === undefined ? CONNECTED : opts.conn),
    platformConfig: opts.config === undefined ? CONFIG : opts.config,
    platform: (<T>(_c: PlatformConfig, req: PlatformRequest) => {
      requests.push(req);
      calls.push('platform ' + req.path);
      const r = opts.reply ? opts.reply(req) : defaultReply(req);
      return Promise.resolve(r as PlatformResult<T>);
    }) as StripeOpsDeps['platform'],
  };
  return { deps, calls, requests };
}

function defaultReply(req: PlatformRequest): PlatformResult<unknown> {
  if (req.path === '/v1/stripe/checkout-sessions') {
    return { ok: true, status: 200, data: { id: 'cs_test_plat', url: 'https://checkout.stripe.com/c/pay/cs_test_plat', expires_at: 1, livemode: false } };
  }
  if (req.path === '/v1/stripe/refunds') return { ok: true, status: 200, data: { id: 're_plat', status: 'succeeded' } };
  return { ok: true, status: 200, data: { ok: true } };
}

async function errorBody(res: Response) {
  return { status: res.status, body: await res.json() };
}

// ── New purchases ────────────────────────────────────────────────────────

Deno.test('without a platform everything is as in stage 1: no row, inactive connection or no loadConnection ⇒ keys', async () => {
  for (const conn of [null, { ...CONNECTED, active: false }, { status: 'disconnected', account_id: null, livemode: null, active: false } as ConnectionInfo]) {
    const t = setup({ conn });
    const ops = await resolveCheckoutOps(cors, t.deps);
    assert(!(ops instanceof Response));
    assertEquals(ops.mode, 'keys');
    assertEquals(ops.accountId, null);
    await ops.createCheckoutSession({ mode: 'payment' });
    assertEquals(t.calls, ['keys.create']);
    assertEquals(t.requests.length, 0);
  }
  const t = setup();
  const ops = await resolveCheckoutOps(cors, { getEnv: t.deps.getEnv, createClient: t.deps.createClient });
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'keys');
});

Deno.test('without a platform: a read error on stripe_connection does not stop own keys', async () => {
  const t = setup({ conn: 'throw', config: null });
  const ops = await resolveCheckoutOps(cors, t.deps);
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'keys');
});

Deno.test('active connection ⇒ proxy call with the account id and exactly the same parameters', async () => {
  const t = setup({ key: '' }); // own key is not needed in platform mode
  const ops = await resolveCheckoutOps(cors, t.deps);
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'platform');
  assertEquals(ops.accountId, ACCT);

  const params = { mode: 'payment', metadata: { course_id: 'c1' }, expires_at: 123, automatic_tax: { enabled: true } } as never;
  const session = await ops.createCheckoutSession(params, 'idem-1');
  assertEquals(session.id, 'cs_test_plat');
  assertEquals(session.url, 'https://checkout.stripe.com/c/pay/cs_test_plat');
  assertEquals(t.requests[0].method, 'POST');
  assertEquals(t.requests[0].path, '/v1/stripe/checkout-sessions');
  assertEquals(t.requests[0].body, { account_id: ACCT, params });
  assert((t.requests[0].body as { params: unknown }).params === params, 'samma objekt, inte en kopia');
  assertEquals(t.requests[0].idempotencyKey, 'idem-1');

  await ops.expireCheckoutSession('cs_test_plat');
  assertEquals(t.requests[1].path, '/v1/stripe/checkout-sessions/cs_test_plat/expire');
  assertEquals(t.requests[1].body, { account_id: ACCT });
  assertEquals(t.calls.filter((c) => c.startsWith('keys')), []);
});

Deno.test('active connection but the platform is missing, the account invalid or the table unreadable ⇒ 503, never keys', async () => {
  const cases: Parameters<typeof setup>[0][] = [
    { config: null },
    { conn: { ...CONNECTED, account_id: null } },
    { conn: { ...CONNECTED, account_id: 'acct_bad!' } },
    { conn: { ...CONNECTED, status: 'disconnected' } },
    { conn: 'throw' },
  ];
  for (const c of cases) {
    const t = setup(c);
    const res = await resolveCheckoutOps(cors, t.deps);
    assert(res instanceof Response);
    assertEquals(await errorBody(res), { status: 503, body: { error: 'platform_unavailable' } });
    assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
    assertEquals(t.calls, []);
  }
});

// ── The platform's responses and errors ──────────────────────────────────────────

Deno.test('platform errors: unknown codes and 401 ⇒ platform_unavailable, known codes are passed on', async () => {
  const cases: [PlatformResult<unknown>, string][] = [
    [{ ok: false, code: 'platform_unavailable' }, 'platform_unavailable'],
    [{ ok: false, code: 'invalid_signature', status: 401 }, 'platform_unavailable'],
    [{ ok: false, code: 'platform_rejected', status: 404 }, 'platform_unavailable'],
    [{ ok: false, code: 'account_mismatch', status: 409 }, 'account_mismatch'],
    [{ ok: false, code: 'stripe_error', status: 400, stripe: { type: 'invalid_request_error', code: 'parameter_invalid' } }, 'stripe_error'],
  ];
  for (const [reply, code] of cases) {
    const ops = createPlatformOps(CONFIG, ACCT, false, (() => Promise.resolve(reply)) as never);
    const err = await assertRejects(() => ops.createCheckoutSession({ mode: 'payment' }), PlatformOpsError);
    assertEquals(err.code, code);
  }
});

Deno.test('invalid response or wrong livemode ⇒ platform_unavailable (the session is never handed out)', async () => {
  const bad = [
    { id: 'cs_x', url: 'http://inte-https.example' },
    { id: 'pi_x', url: 'https://checkout.stripe.com/x' },
    { url: 'https://checkout.stripe.com/x' },
    { id: 'cs_x', url: 'https://checkout.stripe.com/x', livemode: true }, // the connection is test mode
  ];
  for (const data of bad) {
    const ops = createPlatformOps(CONFIG, ACCT, false, (() => Promise.resolve({ ok: true, status: 200, data })) as never);
    const err = await assertRejects(() => ops.createCheckoutSession({ mode: 'payment' }), PlatformOpsError);
    assertEquals(err.code, 'platform_unavailable');
  }
});

Deno.test('platformErrorResponse: 503/409/502 and null for other errors', async () => {
  assertEquals(await errorBody(platformErrorResponse(new PlatformOpsError('platform_unavailable'), cors)!), { status: 503, body: { error: 'platform_unavailable' } });
  assertEquals(await errorBody(platformErrorResponse(new PlatformOpsError('account_mismatch'), cors)!), { status: 409, body: { error: 'account_mismatch' } });
  assertEquals(
    await errorBody(platformErrorResponse(new PlatformOpsError('stripe_error', { code: 'parameter_invalid' }), cors)!),
    { status: 502, body: { error: 'stripe_error', stripe_code: 'parameter_invalid' } },
  );
  assertEquals(platformErrorResponse(new Error('annat'), cors), null);
});

// ── Refund ──────────────────────────────────────────────────────────────

Deno.test('old payment (stripe_account_id null) is refunded with keys even when the platform is active', async () => {
  const t = setup();
  const ops = await resolveRefundOps(cors, t.deps, null);
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'keys');
  await ops.createRefund({ payment_intent: 'pi_1' });
  assertEquals(t.calls, ['keys.refund']);
});

Deno.test('payment on the connected account ⇒ the platform with exactly that account and an idempotency key', async () => {
  const t = setup({ conn: { ...CONNECTED, active: false } }); // even when new purchases have gone back to own keys
  const ops = await resolveRefundOps(cors, t.deps, ACCT);
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'platform');
  const refund = await ops.createRefund({ payment_intent: 'pi_9' }, 'refund:p1');
  assertEquals(refund, { id: 're_plat', status: 'succeeded' });
  assertEquals(t.requests[0].path, '/v1/stripe/refunds');
  assertEquals(t.requests[0].body, { account_id: ACCT, payment_intent: 'pi_9' });
  assertEquals(t.requests[0].idempotencyKey, 'refund:p1');
});

Deno.test('wrong account is rejected: another connected account or disconnected ⇒ 409 payment_account_not_connected', async () => {
  for (const conn of [{ ...CONNECTED, account_id: 'acct_OTHER' }, null, { ...CONNECTED, status: 'disconnected' as const }]) {
    const t = setup({ conn });
    const res = await resolveRefundOps(cors, t.deps, ACCT);
    assert(res instanceof Response);
    assertEquals(await errorBody(res), { status: 409, body: { error: 'payment_account_not_connected' } });
    assertEquals(t.calls, []);
  }
});

Deno.test('refund via platform without platform configuration ⇒ 503 stripe_platform; read error ⇒ 503', async () => {
  const noCfg = await resolveRefundOps(cors, setup({ config: null }).deps, ACCT);
  assert(noCfg instanceof Response);
  assertEquals(await errorBody(noCfg), { status: 503, body: { error: 'integration_not_configured', integration: 'stripe_platform' } });
  const readErr = await resolveRefundOps(cors, setup({ conn: 'throw' }).deps, ACCT);
  assert(readErr instanceof Response);
  assertEquals(await errorBody(readErr), { status: 503, body: { error: 'platform_unavailable' } });
});

Deno.test('the webhook ops are always own keys', async () => {
  const t = setup();
  const ops = await resolveWebhookOps(cors, t.deps);
  assert(!(ops instanceof Response));
  assertEquals(ops.mode, 'keys');
});

// ── The status of a session ─────────────────────────────────────────────

const PAID = {
  id: 'cs_test_1', status: 'complete', payment_status: 'paid', url: null, amount_total: 1875, currency: 'sek',
  payment_intent: 'pi_1', livemode: false,
};
const statusOps = (reply: PlatformResult<unknown>) => {
  const t = setup({ reply: () => reply });
  return { t, ops: createPlatformOps(CONFIG, ACCT, false, t.deps.platform) };
};
const answered = (data: unknown) => statusOps({ ok: true, status: 200, data }).ops.getCheckoutSession('cs_test_1');

Deno.test('status: asks the platform with the account id and passes on only the known fields', async () => {
  const { t, ops } = statusOps({ ok: true, status: 200, data: { ...PAID, customer_details: { email: 'x@example.com' } } });
  const session = await ops.getCheckoutSession('cs_test_1');
  assertEquals(session as unknown, PAID);
  assertEquals(t.requests, [{ method: 'POST', path: '/v1/stripe/checkout-sessions/cs_test_1/retrieve', body: { account_id: ACCT } }]);

  const open = { ...PAID, status: 'open', payment_status: 'unpaid', payment_intent: null };
  assertEquals((await answered({ ...open, url: 'https://checkout.stripe.com/c' })).url, 'https://checkout.stripe.com/c');
  assertEquals((await answered({ ...open, url: 'http://checkout.stripe.com/c' })).url, null);
});

Deno.test('status: an answer that cannot be trusted is no answer', async () => {
  for (const wrong of [
    null, {}, { ...PAID, id: 'cs_test_2' }, { ...PAID, livemode: true }, { ...PAID, livemode: undefined }, { ...PAID, status: 'done' },
    { ...PAID, amount_total: null }, { ...PAID, amount_total: '1875' }, { ...PAID, currency: undefined },
    { ...PAID, payment_intent: null }, { ...PAID, payment_intent: { id: 'pi_1' } }, { ...PAID, payment_status: undefined },
  ]) {
    const err = await assertRejects(() => answered(wrong), PlatformOpsError);
    assertEquals(err.code, 'platform_unavailable', JSON.stringify(wrong));
  }
});

Deno.test('status: a platform without the endpoint, a session Stripe does not know, and no contact are kept apart', async () => {
  const fails = (r: { code: string; status?: number; stripe?: { type?: string; code?: string } }) =>
    assertRejects(() => statusOps({ ok: false, ...r }).ops.getCheckoutSession('cs_test_1'));
  for (const status of [404, 405]) assert(await fails({ code: 'platform_rejected', status }) instanceof PlatformCallNotSupported);
  assert(await fails({ code: 'platform_unavailable', status: 501 }) instanceof PlatformCallNotSupported);
  for (const status of [400, 404]) {
    const err = await fails({ code: 'x', status, stripe: { type: 'invalid_request_error', code: 'resource_missing' } });
    assert(isMissingInStripe(err) && !(err instanceof PlatformCallNotSupported));
  }
  for (const r of [{ code: 'platform_unavailable' }, { code: 'platform_unavailable', status: 503 }, { code: 'bad_signature', status: 401 }, { code: 'bad_request', status: 400 }]) {
    const err = await fails(r);
    assert(err instanceof PlatformOpsError && err.code === 'platform_unavailable' && !isMissingInStripe(err));
  }
  assertEquals((await fails({ code: 'account_mismatch', status: 409 }) as PlatformOpsError).code, 'account_mismatch');
});
