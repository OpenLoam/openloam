// Deno test: deno test --allow-env supabase/functions/_shared/signedState.test.ts
import { assertEquals, assertNotEquals } from 'jsr:@std/assert@1';
import { b64url, b64urlDecode, signState, signStateWith, verifyState, verifyStatePayload } from './signedState.ts';

const SECRET = 'test-secret-for-state';
const USER = 'u0000000-0000-4000-8000-000000000001';

Deno.test('signState/verifyState: round trip gives the user id', async () => {
  assertEquals(await verifyState(SECRET, await signState(SECRET, USER)), USER);
});

Deno.test('verifyState: wrong secret is denied', async () => {
  assertEquals(await verifyState('annan', await signState(SECRET, USER)), null);
});

Deno.test('verifyState: changed payload is denied', async () => {
  const [payload, sig] = (await signState(SECRET, USER)).split('.');
  const evil = b64url(new TextEncoder().encode(JSON.stringify({ u: 'admin', e: 9999999999, n: 'x' })));
  assertNotEquals(evil, payload);
  assertEquals(await verifyState(SECRET, `${evil}.${sig}`), null);
});

Deno.test('verifyState: expired state is denied', async () => {
  assertEquals(await verifyState(SECRET, await signState(SECRET, USER, -1)), null);
});

Deno.test('verifyState: broken format is denied', async () => {
  for (const s of ['', 'abc', 'abc.', '.abc', 'a.b.c']) {
    assertEquals(await verifyState(SECRET, s), null, s);
  }
});

Deno.test('signState: the payload has the same fields as before (u, e, n)', async () => {
  const [payload] = (await signState(SECRET, USER)).split('.');
  const parsed = JSON.parse(b64urlDecode(payload));
  assertEquals(Object.keys(parsed).sort(), ['e', 'n', 'u']);
  assertEquals(parsed.u, USER);
  const left = parsed.e - Math.floor(Date.now() / 1000);
  assertEquals(left >= 599 && left <= 600, true);
});

Deno.test('signState: two calls give different state (nonce)', async () => {
  assertNotEquals(await signState(SECRET, USER), await signState(SECRET, USER));
});

Deno.test('signStateWith/verifyStatePayload: extra fields come along, u/e/n cannot be overwritten', async () => {
  const state = await signStateWith(SECRET, USER, { m: 'test', u: 'evil', n: 'evil' });
  const p = await verifyStatePayload(SECRET, state);
  assertEquals(p?.u, USER);
  assertEquals(p?.m, 'test');
  assertNotEquals(p?.n, 'evil');
  assertEquals(await verifyStatePayload('annan', state), null);
  assertEquals(await verifyStatePayload(SECRET, `${state}.x`), null);
  assertEquals(await verifyStatePayload(SECRET, await signStateWith(SECRET, USER, {}, -1)), null);
});
