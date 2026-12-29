// Deno test: deno test --allow-env supabase/functions/retention-purge/
import { assertEquals } from 'jsr:@std/assert@1';
import { handlePurge, type PurgeDeps } from './handler.ts';

const SECRET = 's'.repeat(40);
const req = (auth?: string) => new Request('https://x.test/functions/v1/retention-purge', {
  method: 'POST',
  headers: auth ? { Authorization: auth } : {},
});

function deps(over: Partial<PurgeDeps> = {}) {
  const calls = { purge: 0 };
  const d: PurgeDeps = {
    cronSecret: SECRET,
    purge: () => { calls.purge++; return Promise.resolve({ data: { leads_deleted: 3 }, error: null }); },
    ...over,
  };
  return { calls, d };
}

Deno.test('wrong secret gives 401 and does not purge', async () => {
  const { calls, d } = deps();
  assertEquals((await handlePurge(req('Bearer nope'), d)).status, 401);
  assertEquals(calls.purge, 0);
});

Deno.test('missing header gives 401', async () => {
  const { calls, d } = deps();
  assertEquals((await handlePurge(req(), d)).status, 401);
  assertEquals(calls.purge, 0);
});

Deno.test('empty configured secret never matches', async () => {
  const { calls, d } = deps({ cronSecret: '' });
  assertEquals((await handlePurge(req('Bearer '), d)).status, 401);
  assertEquals(calls.purge, 0);
});

Deno.test('right secret calls the RPC and returns the counts', async () => {
  const { calls, d } = deps();
  const res = await handlePurge(req(`Bearer ${SECRET}`), d);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { ok: true, result: { leads_deleted: 3 } });
  assertEquals(calls.purge, 1);
});

Deno.test('RPC error gives 500 without leaking the message', async () => {
  const { d } = deps({ purge: () => Promise.resolve({ data: null, error: { message: 'secret detail' } }) });
  const res = await handlePurge(req(`Bearer ${SECRET}`), d);
  assertEquals(res.status, 500);
  assertEquals(await res.json(), { error: 'purge_failed' });
});
