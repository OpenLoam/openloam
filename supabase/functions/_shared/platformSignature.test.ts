// Deno test: deno test --allow-env supabase/functions/_shared/platformSignature.test.ts
// The vectors are in platformSignature.vectors.json (computed with openssl) so
// that the private platform repo can run the same.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  eventSignedPayload,
  parseSignatureHeader,
  requestSignedPayload,
  sha256Hex,
  signEvent,
  signRequest,
  timingSafeEqual,
  verifyEventSignature,
  verifyRequestSignature,
  type VerifyResult,
} from './platformSignature.ts';

import V from './platformSignature.vectors.json' with { type: 'json' };

const T: number = V.t;
const S1: string = V.secret;
const S2: string = V.secretNext;

Deno.test('vectors: sha256 of body', async () => {
  assertEquals(await sha256Hex(''), V.emptyBodySha256);
  for (const r of V.requests) assertEquals(await sha256Hex(r.body), r.bodySha256, r.name);
});

Deno.test('vectors: signRequest gives the expected header', async () => {
  for (const r of V.requests) {
    assertEquals(await signRequest(S1, r.method, r.path, r.body, T), `t=${T},v1=${r.v1}`, r.name);
    // the method is normalized to upper case
    assertEquals(await signRequest(S1, r.method.toLowerCase(), r.path, r.body, T), `t=${T},v1=${r.v1}`);
  }
  assertEquals(
    await signRequest(S2, 'POST', V.requests[0].path, V.requests[0].body, T),
    `t=${T},v1=${V.requests[0].v1WithSecretNext}`,
  );
});

Deno.test('vectors: signEvent gives the expected header, two v1 on rotation', async () => {
  const e = V.events[0];
  assertEquals(await signEvent(S1, e.body, T), `t=${T},v1=${e.v1}`);
  assertEquals(await signEvent([S1, S2], e.body, T), `t=${T},v1=${e.v1},v1=${e.v1WithSecretNext}`);
});

Deno.test('vectors: what is signed has exactly the format in the plan', async () => {
  const r = V.requests[0];
  assertEquals(
    await requestSignedPayload(T, 'POST', r.path, r.body),
    `${T}.POST.${r.path}.${r.bodySha256}`,
  );
  assertEquals(eventSignedPayload(T, 'abc'), `${T}.abc`);
});

Deno.test('verify request: valid, exactly at the tolerance limit', async () => {
  const r = V.requests[0];
  const header = `t=${T},v1=${r.v1}`;
  assertEquals(await verifyRequestSignature(S1, r.method, r.path, r.body, header, { now: T }), { ok: true, t: T });
  assertEquals((await verifyRequestSignature(S1, r.method, r.path, r.body, header, { now: T + 300 })).ok, true);
  assertEquals((await verifyRequestSignature(S1, r.method, r.path, r.body, header, { now: T - 300 })).ok, true);
});

Deno.test('verify request: empty body (GET)', async () => {
  const r = V.requests[1];
  const res = await verifyRequestSignature(S1, 'GET', r.path, '', `t=${T},v1=${r.v1}`, { now: T });
  assertEquals(res.ok, true);
});

Deno.test('verify request: wrong method, path or body is denied', async () => {
  const r = V.requests[0];
  const header = `t=${T},v1=${r.v1}`;
  const o = { now: T };
  const mism: VerifyResult = { ok: false, reason: 'signature_mismatch' };
  assertEquals(await verifyRequestSignature(S1, 'PUT', r.path, r.body, header, o), mism);
  assertEquals(await verifyRequestSignature(S1, r.method, '/v1/stripe/refunds', r.body, header, o), mism);
  assertEquals(await verifyRequestSignature(S1, r.method, r.path, r.body + ' ', header, o), mism);
  assertEquals(await verifyRequestSignature(S1, r.method, r.path, '', header, o), mism);
});

Deno.test('verify event: valid and wrong body', async () => {
  const e = V.events[0];
  const header = `t=${T},v1=${e.v1}`;
  assertEquals(await verifyEventSignature(S1, e.body, header, { now: T + 10 }), { ok: true, t: T });
  assertEquals(await verifyEventSignature(S1, e.body.replace('evt_1', 'evt_2'), header, { now: T }), {
    ok: false,
    reason: 'signature_mismatch',
  });
});

Deno.test('wrong time: too old and too new (future) are denied', async () => {
  const e = V.events[0];
  const header = `t=${T},v1=${e.v1}`;
  const late: VerifyResult = { ok: false, reason: 'timestamp_out_of_tolerance' };
  assertEquals(await verifyEventSignature(S1, e.body, header, { now: T + 301 }), late);
  assertEquals(await verifyEventSignature(S1, e.body, header, { now: T - 301 }), late);
  // own tolerance
  assertEquals((await verifyEventSignature(S1, e.body, header, { now: T + 31, toleranceSec: 30 })).ok, false);
  assertEquals((await verifyEventSignature(S1, e.body, header, { now: T + 30, toleranceSec: 30 })).ok, true);
});

Deno.test('changed timestamp in the header gives a mismatch (t is part of the signature)', async () => {
  const e = V.events[0];
  const res = await verifyEventSignature(S1, e.body, `t=${T + 1},v1=${e.v1}`, { now: T + 1 });
  assertEquals(res, { ok: false, reason: 'signature_mismatch' } as VerifyResult);
});

Deno.test('wrong secret is denied, empty secret gives no_secret', async () => {
  const e = V.events[0];
  const header = `t=${T},v1=${e.v1}`;
  assertEquals<VerifyResult>(await verifyEventSignature('fel-hemlighet', e.body, header, { now: T }), {
    ok: false,
    reason: 'signature_mismatch',
  });
  for (const s of ['', [], ['', '']]) {
    assertEquals(await verifyEventSignature(s, e.body, header, { now: T }), { ok: false, reason: 'no_secret' } as VerifyResult);
  }
});

Deno.test('rotation: verification accepts both secrets, signing uses the first', async () => {
  const e = V.events[0];
  const now = { now: T };
  // the platform has switched to the new secret, the installation has both (old first)
  const withNew = `t=${T},v1=${e.v1WithSecretNext}`;
  assertEquals((await verifyEventSignature([S1, S2], e.body, withNew, now)).ok, true);
  // old secret still signs
  assertEquals((await verifyEventSignature([S1, S2], e.body, `t=${T},v1=${e.v1}`, now)).ok, true);
  // header with two v1 (the platform signs with both during rotation) is accepted by a single secret
  const both = await signEvent([S1, S2], e.body, T);
  assertEquals((await verifyEventSignature(S1, e.body, both, now)).ok, true);
  assertEquals((await verifyEventSignature(S2, e.body, both, now)).ok, true);
  // only the new secret configured is not enough for old signatures
  assertEquals((await verifyEventSignature(S2, e.body, `t=${T},v1=${e.v1}`, now)).ok, false);
  // signing uses the first secret
  assertEquals(await signRequest([S1, S2], 'POST', V.requests[0].path, V.requests[0].body, T), `t=${T},v1=${V.requests[0].v1}`);
  assertEquals(await signRequest(['', S2], 'POST', V.requests[0].path, V.requests[0].body, T), `t=${T},v1=${V.requests[0].v1WithSecretNext}`);
});

Deno.test('rotation: one invalid v1 next to a valid one is enough', async () => {
  const e = V.events[0];
  const bad = '0'.repeat(64);
  assertEquals((await verifyEventSignature(S1, e.body, `t=${T},v1=${bad},v1=${e.v1}`, { now: T })).ok, true);
  assertEquals((await verifyEventSignature(S1, e.body, `t=${T},v1=${e.v1},v1=${bad}`, { now: T })).ok, true);
  assertEquals((await verifyEventSignature(S1, e.body, `t=${T},v1=${bad}`, { now: T })).ok, false);
});

Deno.test('malformed header', async () => {
  const e = V.events[0];
  const h = (header: string | null | undefined) => verifyEventSignature(S1, e.body, header, { now: T });
  const bad: VerifyResult = { ok: false, reason: 'malformed_header' };
  for (const header of [
    null,
    undefined,
    '',
    'v1=' + e.v1,                       // lacks t
    `t=${T}`,                           // lacks v1
    `t=${T},v1=`,                       // empty v1
    `t=${T},v1=xyz`,                    // invalid hex/length
    `t=${T},v1=${e.v1.slice(0, 62)}`,   // too short
    `t=abc,v1=${e.v1}`,                 // non-numeric t
    `t=-5,v1=${e.v1}`,                  // negative t
    `t=${T},t=${T},v1=${e.v1}`,         // duplicate t
    `t=${T};v1=${e.v1}`,                // wrong delimiter
    `${T},${e.v1}`,                     // lacks keys
    `t=${T},=${e.v1}`,                  // empty key
    'x'.repeat(2000),                   // absurdly long
  ]) {
    assertEquals(await h(header), bad, String(header).slice(0, 40));
  }
});

Deno.test('unknown keys in the header are ignored and upper case in hex is accepted', async () => {
  const e = V.events[0];
  const header = `t=${T}, v2=abc, v1=${e.v1.toUpperCase()}`;
  assertEquals((await verifyEventSignature(S1, e.body, header, { now: T })).ok, true);
});

Deno.test('parseSignatureHeader', () => {
  assertEquals(parseSignatureHeader(`t=5,v1=${'a'.repeat(64)}`), { t: 5, v1: ['a'.repeat(64)] });
  assertEquals(parseSignatureHeader('nonsense'), null);
});

Deno.test('timingSafeEqual', () => {
  assert(timingSafeEqual('abc', 'abc'));
  assert(!timingSafeEqual('abc', 'abd'));
  assert(!timingSafeEqual('abc', 'abcd'));
  assert(timingSafeEqual('', ''));
});

Deno.test('signRequest without a secret throws', async () => {
  let threw = false;
  try { await signRequest('', 'GET', '/v1/ping', '', T); } catch { threw = true; }
  assert(threw);
});

// The cases in `verification` (contract docs/stripe-platform-contract.md): the same data a platform's own tests should run.
Deno.test('vectors: the verification cases give the expected outcome', async () => {
  for (const c of V.verification) {
    const r: VerifyResult = c.kind === 'request'
      ? await verifyRequestSignature([S1], c.method!, c.path!, c.body, c.header, { now: c.now })
      : await verifyEventSignature([S1], c.body, c.header, { now: c.now });
    assertEquals(r.ok ? 'ok' : r.reason, c.expect, c.name);
  }
});
