// Deno test: deno test --allow-env supabase/functions/unsubscribe/
// Mocks fetch. Tests that the token flow works regardless of key.
import { assertEquals } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
const { handleUnsubscribe } = await import('./handler.ts');

async function call(authorization: string | undefined, query = '?token=t1&category=nyheter', method = 'GET') {
  const origFetch = globalThis.fetch;
  const writes: string[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const m = init?.method ?? 'GET';
    if (url.pathname === '/auth/v1/user') return Promise.resolve(new Response('{}', { status: 401 }));
    if (m !== 'GET') writes.push(m + ' ' + url.pathname);
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    if (url.pathname === '/rest/v1/profiles' && m === 'GET') {
      return Promise.resolve(new Response(JSON.stringify(single ? { id: 'u1' } : [{ id: 'u1' }]), { status: 200 }));
    }
    return Promise.resolve(new Response(single ? 'null' : '[]', { status: single ? 200 : 201 }));
  }) as typeof fetch;
  try {
    const res = await handleUnsubscribe(new Request('https://f.test/' + query, {
      method,
      headers: authorization ? { Authorization: authorization } : {},
    }));
    return { status: res.status, body: await res.json().catch(() => null), writes };
  } finally {
    globalThis.fetch = origFetch;
  }
}

// Regression: the token in the link is the authorization. A key the function
// does not recognize (e.g. sb_publishable_…) or no key at all must not stop the unsubscribe.
Deno.test('without Authorization unsubscribes (the token in the link is enough)', async () => {
  const r = await call(undefined);
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
});

Deno.test('unknown key (sb_publishable_…) unsubscribes anyway', async () => {
  const r = await call('Bearer sb_publishable_okand');
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
});

Deno.test('anon key unsubscribes as before', async () => {
  const r = await call('Bearer anon');
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
});

// a code for the page to translate; the text stays for tabs opened before the code existed.
Deno.test('an error answer has both the old text and a code', async () => {
  const r = await call('Bearer anon', '?token=t1&category=kursinfo');
  assertEquals(r.status, 400);
  assertEquals(r.body.code, 'mandatory_category');
  assertEquals(r.body.error.startsWith('Kursinformation är obligatorisk'), true);
  assertEquals((await call('Bearer anon', '?category=nyheter')).body.code, 'bad_request');
});

// leads: the confirmation token is cleared in a separate update whose failure never blocks
// the unsubscribe (it must work before the migration has run).
async function leadUnsub(failTokenUpdate: boolean) {
  const origFetch = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  const patches: Record<string, unknown>[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const m = init?.method ?? 'GET';
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    if (url.pathname === '/rest/v1/profiles') return Promise.resolve(new Response(single ? 'null' : '[]', { status: single ? 406 : 200 }));
    if (url.pathname === '/rest/v1/campaign_leads' && m === 'GET') {
      return Promise.resolve(new Response(JSON.stringify({ id: 'lead-1', email: 'a@b.test' }), { status: 200 }));
    }
    if (url.pathname === '/rest/v1/campaign_leads' && m === 'PATCH') {
      const body = JSON.parse(String(init?.body));
      patches.push(body);
      if (failTokenUpdate && 'newsletter_confirm_token_hash' in body) {
        return Promise.resolve(new Response(JSON.stringify({ code: 'PGRST204', message: 'column missing' }), { status: 400 }));
      }
      return Promise.resolve(new Response('[]', { status: 200 }));
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
  try {
    const res = await handleUnsubscribe(new Request('https://f.test/?token=t1&category=nyheter'));
    return { status: res.status, body: await res.json(), patches };
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
  }
}

Deno.test('lead: the consent is turned off and the confirmation token is cleared', async () => {
  const r = await leadUnsub(false);
  assertEquals(r.status, 200);
  assertEquals(r.patches[0], { subscribed_to_newsletter: false });
  assertEquals(r.patches[1], { newsletter_confirm_token_hash: null, newsletter_confirm_expires_at: null });
});

Deno.test('lead: the unsubscribe succeeds even when clearing the token fails (migration not run)', async () => {
  const r = await leadUnsub(true);
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
  assertEquals(r.patches[0], { subscribed_to_newsletter: false });
});
