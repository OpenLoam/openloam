// Deno test: deno test --allow-env supabase/functions/_shared/payments.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import {
  PAYMENTS_DISABLED_ERROR, paymentsAllowed, paymentsDisabled, paymentsEnabledFromModules, type SettingsReader,
} from './payments.ts';

Deno.test('missing, broken or unknown setting ⇒ payments allowed', () => {
  for (const raw of [null, undefined, '', '{inte json', 'null', '42', JSON.stringify({ v: 2, enabled: { payments: false } })]) {
    assertEquals(paymentsEnabledFromModules(raw), true, String(raw));
  }
});

Deno.test('only an explicit payments: false turns it off', () => {
  assertEquals(paymentsEnabledFromModules(JSON.stringify({ v: 1, enabled: { payments: false } })), false);
  assertEquals(paymentsEnabledFromModules(JSON.stringify({ v: 1, enabled: { payments: true } })), true);
  assertEquals(paymentsEnabledFromModules(JSON.stringify({ v: 1, enabled: { blog: false } })), true);
  assertEquals(paymentsEnabledFromModules(JSON.stringify({ v: 1, enabled: { payments: 'nej' } })), true);
  assertEquals(paymentsEnabledFromModules(JSON.stringify({ v: 1 })), true);
});

function fakeClient(result: { data: { value: string } | null; error: { message: string } | null }): SettingsReader {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve(result),
  };
  return { from: () => chain };
}

Deno.test('paymentsAllowed reads admin_settings.modules', async () => {
  const off = JSON.stringify({ v: 1, enabled: { payments: false } });
  assertEquals(await paymentsAllowed(fakeClient({ data: { value: off }, error: null })), false);
  assertEquals(await paymentsAllowed(fakeClient({ data: null, error: null })), true);
});

Deno.test('read error ⇒ allowed (the default), not a blocked purchase', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    assertEquals(await paymentsAllowed(fakeClient({ data: null, error: { message: 'boom' } })), true);
  } finally {
    console.error = orig;
  }
});

Deno.test('paymentsDisabled gives 403 with payments_disabled and CORS', async () => {
  const res = paymentsDisabled({ 'Access-Control-Allow-Origin': '*' });
  assertEquals(res.status, 403);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*');
  assertEquals(await res.json(), { error: PAYMENTS_DISABLED_ERROR });
});
