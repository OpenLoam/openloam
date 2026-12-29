// Deno test: deno test --allow-env supabase/functions/_shared/stripeOps.test.ts
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import Stripe from 'npm:stripe@14';
import { createKeysOps, isKeyRejectedByStripe, isMissingInStripe, resolveCheckoutOps, resolveRefundOps, STRIPE_API_VERSION, type StripeClientLike } from './stripeOps.ts';

const env = (vars: Record<string, string>) => (n: string) => vars[n];
const cors = { 'Access-Control-Allow-Origin': '*' };

Deno.test('apiVersion is unchanged', () => {
  assertEquals(STRIPE_API_VERSION, '2023-10-16');
});

Deno.test('missing key gives 503 integration_not_configured (checkout and refund)', async () => {
  for (const resolve of [resolveCheckoutOps, resolveRefundOps]) {
    for (const vars of [{} as Record<string, string>, { STRIPE_SECRET_KEY: "" }]) {
      const res = await resolve(cors, { getEnv: env(vars) });
      assert(res instanceof Response);
      assertEquals(res.status, 503);
      assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
      assertEquals(res.headers.get('Content-Type'), 'application/json');
      assertEquals(await res.json(), { error: 'integration_not_configured', integration: 'stripe' });
    }
  }
});

Deno.test('keys: the client gets the key and apiVersion, the parameters are passed on unchanged', async () => {
  const calls: unknown[][] = [];
  let ctorArgs: string[] = [];
  const client: StripeClientLike = {
    checkout: { sessions: {
      create: (...a) => { calls.push(['create', ...a]); return Promise.resolve({ id: 'cs_1', url: 'u' } as never); },
      expire: (...a) => { calls.push(['expire', ...a]); return Promise.resolve({}); },
      retrieve: (...a) => { calls.push(['retrieve', ...a]); return Promise.resolve({ id: 'cs_1', status: 'open' } as never); },
    } },
    refunds: { create: (...a) => { calls.push(['refund', ...a]); return Promise.resolve({ id: 're_1', status: 'succeeded' }); } },
    webhooks: { constructEventAsync: () => Promise.reject(new Error('unused')) },
  };
  const ops = await resolveCheckoutOps(cors, {
    getEnv: env({ STRIPE_SECRET_KEY: 'sk_test_x' }),
    createClient: (k, v) => { ctorArgs = [k, v]; return client; },
  });
  assert(!(ops instanceof Response));
  assertEquals(ctorArgs, ['sk_test_x', '2023-10-16']);
  assertEquals(ops.mode, 'keys');
  assertEquals(ops.accountId, null);

  const params = { mode: 'payment', metadata: { a: '1' } } as never;
  await ops.createCheckoutSession(params);
  await ops.expireCheckoutSession('cs_1');
  await ops.createRefund({ payment_intent: 'pi_1' });
  // Without an idempotency key the calls are identical to before: no second argument.
  assertEquals(calls[0].length, 2);
  assert(calls[0][1] === params);
  assertEquals(calls[1], ['expire', 'cs_1']);
  assertEquals(calls[2], ['refund', { payment_intent: 'pi_1' }]);

  await ops.createCheckoutSession(params, 'k1');
  await ops.createRefund({ payment_intent: 'pi_1' }, 'refund:1');
  assertEquals(calls[3][2], { idempotencyKey: 'k1' });
  assertEquals(calls[4][2], { idempotencyKey: 'refund:1' });

  assertEquals((await ops.getCheckoutSession!('cs_1')).status, 'open');
  assertEquals(calls[5], ['retrieve', 'cs_1']);
});

/** Real Stripe SDK, but with a fetch client and mocked fetch: shows exactly what goes over the wire. */
Deno.test('keys against the real SDK: URL, auth, Stripe-Version and form body', async () => {
  const requests: { url: string; method: string; headers: Headers; body: string }[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: String(init?.body ?? '') });
    const body = url.includes('/refunds')
      ? { id: 're_1', object: 'refund', status: 'succeeded' }
      : url.endsWith('/expire') ? { id: 'cs_1', object: 'checkout.session', status: 'expired' }
      : { id: 'cs_1', object: 'checkout.session', url: 'https://pay.example/cs_1' };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  }) as typeof fetch;
  try {
    const ops = await resolveCheckoutOps(cors, {
      getEnv: env({ STRIPE_SECRET_KEY: 'sk_test_x' }),
      createClient: (k, v) => new Stripe(k, { apiVersion: v as '2023-10-16', httpClient: Stripe.createFetchHttpClient() }) as unknown as StripeClientLike,
    });
    assert(!(ops instanceof Response));
    const session = await ops.createCheckoutSession({
      mode: 'payment',
      customer_email: 'a@b.test',
      line_items: [{ price_data: { currency: 'sek', product_data: { name: 'Kurs' }, unit_amount: 1000 }, quantity: 1 }],
      metadata: { user_id: 'u1' },
    });
    assertEquals(session.id, 'cs_1');
    await ops.expireCheckoutSession('cs_1');
    const refund = await ops.createRefund({ payment_intent: 'pi_1' });
    assertEquals(refund.id, 're_1');

    const [create, expire, ref] = requests;
    for (const r of requests) {
      assertEquals(r.method, 'POST');
      assertEquals(r.headers.get('Authorization'), 'Bearer sk_test_x');
      assertEquals(r.headers.get('Stripe-Version'), '2023-10-16');
      assertEquals(r.headers.get('Idempotency-Key') !== null, true); // The SDK adds one itself for POST
    }
    assertEquals(create.url, 'https://api.stripe.com/v1/checkout/sessions');
    const form = new URLSearchParams(create.body);
    assertEquals(form.get('mode'), 'payment');
    assertEquals(form.get('customer_email'), 'a@b.test');
    assertEquals(form.get('line_items[0][price_data][unit_amount]'), '1000');
    assertEquals(form.get('metadata[user_id]'), 'u1');
    assertEquals(expire.url, 'https://api.stripe.com/v1/checkout/sessions/cs_1/expire');
    assertEquals(ref.url, 'https://api.stripe.com/v1/refunds');
    assertEquals(new URLSearchParams(ref.body).get('payment_intent'), 'pi_1');
    assertEquals([...new URLSearchParams(ref.body).keys()], ['payment_intent']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('createKeysOps: errors from Stripe reach the caller unchanged', async () => {
  const boom = new Error('card_declined');
  const ops = createKeysOps({
    checkout: { sessions: { create: () => Promise.reject(boom), expire: () => Promise.reject(boom), retrieve: () => Promise.reject(boom) } },
    refunds: { create: () => Promise.reject(boom) },
    webhooks: { constructEventAsync: () => Promise.reject(boom) },
  });
  assertEquals((await assertRejects(() => ops.createCheckoutSession({} as never))), boom);
  await assertRejects(() => ops.expireCheckoutSession('x'));
  await assertRejects(() => ops.createRefund({ payment_intent: 'p' }));
});

Deno.test('a session is read with GET, and a missing one is told apart from other errors by the real SDK', async () => {
  const requests: string[] = [];
  let status = 200;
  let reply: unknown = { id: 'cs_1', object: 'checkout.session', status: 'complete', payment_status: 'paid' };
  const client = new Stripe('sk_test_x', {
    apiVersion: '2023-10-16',
    maxNetworkRetries: 0,
    httpClient: Stripe.createFetchHttpClient(((url: string, init?: RequestInit) => {
      requests.push(`${init?.method} ${url}`);
      return Promise.resolve(new Response(JSON.stringify(reply), { status, headers: { 'Content-Type': 'application/json' } }));
    }) as unknown as typeof fetch),
  });
  const ops = createKeysOps(client as unknown as StripeClientLike);
  assertEquals((await ops.getCheckoutSession!('cs_1')).payment_status, 'paid');
  assertEquals(requests, ['GET https://api.stripe.com/v1/checkout/sessions/cs_1']);

  status = 404;
  reply = { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such checkout.session' } };
  assert(isMissingInStripe(await assertRejects(() => ops.getCheckoutSession!('cs_1'))));
  reply = { error: { type: 'api_error', message: 'x' } };
  for (status of [401, 403, 429, 500]) {
    const err = await assertRejects(() => ops.getCheckoutSession!('cs_1'));
    assertEquals([isMissingInStripe(err), isKeyRejectedByStripe(err)], [false, status < 429]);
  }
});

Deno.test('constructEvent: verifies the signature with the real SDK and throws on a wrong signature', async () => {
  const { default: Stripe } = await import('npm:stripe@14');
  const stripe = new Stripe('sk_test_x', { apiVersion: '2023-10-16' });
  const ops = createKeysOps(stripe as unknown as StripeClientLike);
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'charge.refunded' });
  const secret = 'whsec_test';
  const t = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`)));
  const header = `t=${t},v1=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const event = await ops.constructEvent(payload, header, secret);
  assertEquals(event.id, 'evt_1');
  await assertRejects(() => ops.constructEvent(payload, header, 'whsec_other'));
});
