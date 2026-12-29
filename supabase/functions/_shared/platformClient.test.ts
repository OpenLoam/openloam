// Deno test: deno test --allow-env supabase/functions/_shared/platformClient.test.ts
// Mocks fetch. Checks that calls are signed according to the contract and that errors are mapped.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  type PlatformConfig,
  type PlatformResult,
  normalizePlatformUrl,
  platformRequest,
  readPlatformConfig,
} from './platformClient.ts';
import { verifyRequestSignature } from './platformSignature.ts';

const SECRET = 'a'.repeat(64);
const NEXT = 'b'.repeat(64);
const CONFIG: PlatformConfig = { url: 'https://platform.example', installationId: 'inst_1', secrets: [SECRET] };

interface Captured { url: string; init: RequestInit & { headers: Record<string, string> } }

function mockFetch(respond: () => Response | Promise<Response>, captured?: Captured[]): typeof fetch {
  return ((url: string, init: Captured['init']) => {
    captured?.push({ url, init });
    return Promise.resolve(respond());
  }) as unknown as typeof fetch;
}

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Quiet in the test output
const origError = console.error;
console.error = () => {};
addEventListener('unload', () => { console.error = origError; });

Deno.test('signed POST: headers, URL and body match the contract', async () => {
  const calls: Captured[] = [];
  const body = { account_id: 'acct_1', params: { mode: 'payment' } };
  const res = await platformRequest<{ id: string }>(CONFIG, {
    method: 'POST',
    path: '/v1/stripe/checkout-sessions',
    body,
    idempotencyKey: 'idem-1',
    fetchImpl: mockFetch(() => jsonRes({ id: 'cs_1' }), calls),
  });
  assertEquals(res, { ok: true, status: 200, data: { id: 'cs_1' } });
  const { url, init } = calls[0];
  assertEquals(url, 'https://platform.example/v1/stripe/checkout-sessions');
  assertEquals(init.method, 'POST');
  assertEquals(init.body, JSON.stringify(body));
  assertEquals(init.headers['X-Platform-Installation'], 'inst_1');
  assertEquals(init.headers['Idempotency-Key'], 'idem-1');
  assertEquals(init.headers['Content-Type'], 'application/json');
  assertEquals(init.redirect, 'error');
  const v = await verifyRequestSignature(
    SECRET, 'POST', '/v1/stripe/checkout-sessions', init.body as string, init.headers['X-Platform-Signature'],
  );
  assert(v.ok);
});

Deno.test('signed GET without body: hash of empty string, no body or Content-Type', async () => {
  const calls: Captured[] = [];
  await platformRequest(CONFIG, { method: 'GET', path: '/v1/ping', fetchImpl: mockFetch(() => jsonRes({ ok: true }), calls) });
  const { init } = calls[0];
  assertEquals(init.body, undefined);
  assertEquals(init.headers['Content-Type'], undefined);
  assert((await verifyRequestSignature(SECRET, 'GET', '/v1/ping', '', init.headers['X-Platform-Signature'])).ok);
});

Deno.test('rotation: the call is signed with the first secret', async () => {
  const calls: Captured[] = [];
  await platformRequest({ ...CONFIG, secrets: [SECRET, NEXT] }, {
    method: 'GET', path: '/v1/ping', fetchImpl: mockFetch(() => jsonRes({}), calls),
  });
  const header = calls[0].init.headers['X-Platform-Signature'];
  assert((await verifyRequestSignature(SECRET, 'GET', '/v1/ping', '', header)).ok);
  assert(!(await verifyRequestSignature(NEXT, 'GET', '/v1/ping', '', header)).ok);
});

Deno.test('5xx and 429 ⇒ platform_unavailable', async () => {
  for (const status of [500, 502, 503, 504, 429]) {
    const res = await platformRequest(CONFIG, {
      method: 'GET', path: '/v1/ping',
      fetchImpl: mockFetch(() => jsonRes({ error: { code: 'internal', message: 'hemligt internt' } }, status)),
    });
    assertEquals(res, { ok: false, code: 'platform_unavailable', status });
  }
});

Deno.test('timeout ⇒ platform_unavailable', async () => {
  const res = await platformRequest(CONFIG, {
    method: 'GET', path: '/v1/ping', timeoutMs: 20,
    fetchImpl: ((_u: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
      })) as unknown as typeof fetch,
  });
  assertEquals(res, { ok: false, code: 'platform_unavailable', message: 'timeout' });
});

Deno.test('network error ⇒ platform_unavailable', async () => {
  const res = await platformRequest(CONFIG, {
    method: 'GET', path: '/v1/ping',
    fetchImpl: (() => Promise.reject(new TypeError('connection refused'))) as unknown as typeof fetch,
  });
  assertEquals(res, { ok: false, code: 'platform_unavailable', message: 'network_error' });
});

Deno.test('2xx that is not JSON ⇒ platform_unavailable', async () => {
  const res = await platformRequest(CONFIG, {
    method: 'GET', path: '/v1/ping', fetchImpl: mockFetch(() => new Response('<html>', { status: 200 })),
  });
  assertEquals(res, { ok: false, code: 'platform_unavailable', status: 200, message: 'invalid_response' });
});

Deno.test('4xx with an error body: the platform code, status and Stripe error are passed on', async () => {
  const res = await platformRequest(CONFIG, {
    method: 'POST', path: '/v1/stripe/refunds', body: { account_id: 'acct_1', payment_intent: 'pi_1' },
    fetchImpl: mockFetch(() =>
      jsonRes({
        error: {
          code: 'stripe_error', message: 'Your card was declined.',
          stripe: { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds', secret: 'läcker-inte' },
        },
      }, 402)),
  });
  assertEquals(res, {
    ok: false, code: 'stripe_error', status: 402, message: 'Your card was declined.',
    stripe: { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds' },
  });
});

Deno.test('409 account_mismatch and 400 invalid_code get the platform code', async () => {
  for (const [status, code] of [[409, 'account_mismatch'], [400, 'invalid_code']] as const) {
    const res = await platformRequest(CONFIG, {
      method: 'POST', path: '/v1/connect/complete', body: { code: 'x' },
      fetchImpl: mockFetch(() => jsonRes({ error: { code, message: 'nej' } }, status)),
    });
    assertEquals((res as Extract<PlatformResult, { ok: false }>).code, code);
    assertEquals((res as Extract<PlatformResult, { ok: false }>).status, status);
  }
});

Deno.test('4xx without a readable error body ⇒ platform_rejected', async () => {
  for (const make of [
    () => new Response('nej', { status: 401 }),
    () => jsonRes({ error: 'text' }, 403),
    () => jsonRes(null, 404),
  ]) {
    const res = await platformRequest(CONFIG, { method: 'GET', path: '/v1/ping', fetchImpl: mockFetch(make) });
    assertEquals((res as Extract<PlatformResult, { ok: false }>).code, 'platform_rejected');
  }
});

Deno.test('path with a query or without a leading slash is a programming error', async () => {
  for (const path of ['/v1/ping?x=1', 'v1/ping', '/v1/ping#a']) {
    let threw = false;
    try { await platformRequest(CONFIG, { method: 'GET', path, fetchImpl: mockFetch(() => jsonRes({})) }); } catch { threw = true; }
    assert(threw, path);
  }
});

Deno.test('normalizePlatformUrl: only https without credentials, query or fragment', () => {
  assertEquals(normalizePlatformUrl('https://platform.example/'), 'https://platform.example');
  assertEquals(normalizePlatformUrl(' https://platform.example/api/ '), 'https://platform.example/api');
  for (const bad of [
    'http://platform.example', 'https://user:pw@platform.example', 'https://platform.example?x=1',
    'https://platform.example#a', 'ftp://x.example', 'javascript:alert(1)', '//platform.example', 'inte en url', '', null, undefined,
  ]) {
    assertEquals(normalizePlatformUrl(bad), null, String(bad));
  }
});

Deno.test('readPlatformConfig: requires all three, _NEXT optional, read at call time', () => {
  const env: Record<string, string> = {
    STRIPE_PLATFORM_URL: 'https://platform.example/',
    STRIPE_PLATFORM_INSTALLATION_ID: 'inst_1',
    STRIPE_PLATFORM_SECRET: SECRET,
  };
  const get = (n: string) => env[n];
  assertEquals(readPlatformConfig(get), { url: 'https://platform.example', installationId: 'inst_1', secrets: [SECRET] });
  env.STRIPE_PLATFORM_SECRET_NEXT = NEXT;
  assertEquals(readPlatformConfig(get)?.secrets, [SECRET, NEXT]);
  for (const k of ['STRIPE_PLATFORM_URL', 'STRIPE_PLATFORM_INSTALLATION_ID', 'STRIPE_PLATFORM_SECRET']) {
    const saved = env[k];
    delete env[k];
    assertEquals(readPlatformConfig(get), null, k);
    env[k] = saved;
  }
  env.STRIPE_PLATFORM_URL = 'http://platform.example';
  assertEquals(readPlatformConfig(get), null);
});
