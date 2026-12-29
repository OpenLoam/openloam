// deno test --allow-env supabase/functions/cal-webhook/
import { assertEquals } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
Deno.env.set('SITE_URL', 'https://sajt.test');
Deno.env.set('RESEND_API_KEY', 're_test');
Deno.env.set('FROM_EMAIL', 'info@sajt.test');
const { saveAttendeeLead } = await import('./lead.ts');
const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');

async function run(opts: { existing?: { id: string; subscribed_to_newsletter: boolean } | null; pendingValid?: boolean; newsletter: boolean }) {
  const orig = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  const writes: { path: string; method: string; body: Record<string, unknown> | unknown[] | null }[] = [];
  const mails: { to: string; html: string }[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const res = (b: unknown, st = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: st }));
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    if (url.host !== 'x.supabase.test') { mails.push(JSON.parse(String(init?.body))); return res({ id: 'm' }); }
    if (method !== 'GET') writes.push({ path: url.pathname, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.pathname === '/rest/v1/profiles') return res(single ? null : [], single ? 406 : 200);
    if (url.pathname === '/rest/v1/admin_settings') return res([]);
    if (url.pathname === '/rest/v1/campaign_leads') {
      if (method === 'GET') {
        if (url.searchParams.get('id') === 'eq.lead-1') {
          const exp = opts.pendingValid ? new Date(Date.now() + 86_400_000).toISOString() : null;
          const row = { ...(opts.existing ?? { id: 'lead-1', subscribed_to_newsletter: false }), newsletter_confirm_token_hash: opts.pendingValid ? 'h' : null, newsletter_confirm_expires_at: exp };
          return res(single ? row : [row]);
        }
        return res(single ? opts.existing ?? null : opts.existing ? [opts.existing] : [], single && !opts.existing ? 406 : 200);
      }
      return res(method === 'POST' ? (single ? { id: 'lead-1' } : [{ id: 'lead-1' }]) : [{ id: 'lead-1' }], method === 'POST' ? 201 : 200);
    }
    return res({}, 404);
  }) as typeof fetch;
  try {
    const supabase = createClient('https://x.supabase.test', 'service');
    const ok = await saveAttendeeLead(supabase, 'camp-1', { email: 'a@b.test', name: 'Anna' }, opts.newsletter);
    return { ok, writes, mails };
  } finally {
    globalThis.fetch = orig;
    console.error = origError;
  }
}

const touchesConsent = (w: { path: string; body: unknown }) =>
  w.path === '/rest/v1/email_preferences' || (w.body !== null && typeof w.body === 'object' && 'subscribed_to_newsletter' in (w.body as object));

Deno.test('box checked: pending request and confirmation mail, no consent is written', async () => {
  const r = await run({ newsletter: true });
  assertEquals(r.ok, true);
  assertEquals(r.writes.some(touchesConsent), false);
  assertEquals(r.writes.some((w) => w.body && 'newsletter_confirm_token_hash' in (w.body as object)), true);
  assertEquals(r.mails.length, 1);
  assertEquals(r.mails[0].html.includes('/bekrafta-prenumeration?token='), true);
});

Deno.test('box not checked: no request and no mail', async () => {
  const r = await run({ newsletter: false });
  assertEquals(r.ok, true);
  assertEquals(r.writes.some(touchesConsent), false);
  assertEquals(r.mails.length, 0);
});

Deno.test('the consent already applies: no new request, no mail, the consent untouched', async () => {
  const r = await run({ newsletter: true, existing: { id: 'lead-1', subscribed_to_newsletter: true } });
  assertEquals(r.writes.some(touchesConsent), false);
  assertEquals(r.writes.some((w) => w.body && 'newsletter_confirm_token_hash' in (w.body as object)), false);
  assertEquals(r.mails.length, 0);
});

Deno.test('valid pending request: no new token and no new mail', async () => {
  const r = await run({ newsletter: true, existing: { id: 'lead-1', subscribed_to_newsletter: false }, pendingValid: true });
  assertEquals(r.writes.some((w) => w.body && 'newsletter_confirm_token_hash' in (w.body as object)), false);
  assertEquals(r.mails.length, 0);
});
