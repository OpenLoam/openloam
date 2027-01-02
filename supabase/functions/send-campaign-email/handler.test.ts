// Deno test: deno test --allow-env supabase/functions/send-campaign-email/
// Mocks fetch. Tests the caller check: without a token 401, wrong role 403, admin/service role pass.
import { assertEquals } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('SITE_URL', 'https://sajt.test');
const { handleSendCampaignEmail } = await import('./handler.ts');

const TOKENS: Record<string, { id: string; is_admin: boolean }> = {
  adm: { id: 'u-admin', is_admin: true },
  deltagare: { id: 'u-part', is_admin: false },
};

async function call(authorization: string | undefined, body: unknown = {}) {
  const origFetch = globalThis.fetch;
  const hosts: string[] = [];
  let mails = 0;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const json = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    if (url.host !== 'x.supabase.test') { mails++; return json({ id: 'm' }); }
    hosts.push(url.pathname);
    if (url.pathname === '/auth/v1/user') {
      const u = TOKENS[(new Headers(init?.headers).get('Authorization') ?? '').replace('Bearer ', '')];
      return u ? json({ id: u.id }) : json({ msg: 'invalid JWT' }, 401);
    }
    if (url.pathname === '/rest/v1/rpc/my_access') return json({ code: 'PGRST202' }, 404);
    if (url.pathname === '/rest/v1/profiles') {
      const id = url.searchParams.get('id')?.replace(/^eq\./, '');
      const u = Object.values(TOKENS).find((t) => t.id === id);
      return json(u ? [{ is_admin: u.is_admin, is_instructor: false }] : []);
    }
    return json([]);
  }) as typeof fetch;
  try {
    const res = await handleSendCampaignEmail(new Request('https://f.test/', {
      method: 'POST',
      headers: authorization ? { Authorization: authorization } : {},
      body: JSON.stringify(body),
    }));
    return { status: res.status, hosts, mails };
  } finally {
    globalThis.fetch = origFetch;
  }
}

Deno.test('without a token ⇒ 401 and nothing is read or sent', async () => {
  const r = await call(undefined, { campaign_email_id: 'x' });
  assertEquals(r.status, 401);
  assertEquals(r.hosts.length, 0);
  assertEquals(r.mails, 0);
});

Deno.test('invalid token and the anon key ⇒ 401', async () => {
  assertEquals((await call('Bearer hittepa')).status, 401);
  assertEquals((await call('Bearer anon')).status, 401);
});

Deno.test('logged-in non-admin ⇒ 403', async () => {
  const r = await call('Bearer deltagare', { campaign_email_id: 'x' });
  assertEquals(r.status, 403);
  assertEquals(r.mails, 0);
});

Deno.test('admin and service role pass the check (400 = missing campaign_email_id)', async () => {
  assertEquals((await call('Bearer adm')).status, 400);
  assertEquals((await call('Bearer service')).status, 400);
});
