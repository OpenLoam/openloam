// Deno test: deno test --allow-env supabase/functions/confirm-newsletter/
// Mocks fetch (PostgREST). Covers the double opt-in confirmation.
import { assertEquals } from 'jsr:@std/assert@1';
import { generateConfirmToken, hashConfirmToken, startNewsletterConfirmation } from '../_shared/newsletterConsent.ts';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
const { handleConfirmNewsletter } = await import('./handler.ts');

interface Lead { id: string; email: string; user_id: string | null; subscribed_to_newsletter: boolean; newsletter_confirm_expires_at: string | null }
interface Write { path: string; method: string; query: string; body: unknown }

async function call(token: unknown, lead: Lead | null, opts: { profile?: boolean; raceLost?: boolean; method?: string; rawBody?: string } = {}) {
  const orig = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  const writes: Write[] = [];
  const lookups: string[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const res = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    if (method !== 'GET' && method !== 'HEAD') {
      writes.push({ path: url.pathname, method, query: url.search, body: init?.body ? JSON.parse(String(init.body)) : null });
    }
    if (url.pathname === '/rest/v1/campaign_leads') {
      if (method === 'GET') {
        lookups.push(url.searchParams.get('newsletter_confirm_token_hash') ?? '');
        return res(single ? lead : lead ? [lead] : [], single && !lead ? 406 : 200);
      }
      return res(opts.raceLost ? [] : [{ id: lead?.id }]);
    }
    if (url.pathname === '/rest/v1/profiles') {
      const p = opts.profile ? { id: 'user-1' } : null;
      return res(single ? p : p ? [p] : [], single && !p ? 406 : 200);
    }
    if (url.pathname === '/rest/v1/email_preferences') return res([], 201);
    return res({ message: 'unknown ' + url.pathname }, 404);
  }) as typeof fetch;
  try {
    const r = await handleConfirmNewsletter(new Request('https://f.test/', {
      method: opts.method ?? 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: (opts.method ?? 'POST') === 'POST' ? (opts.rawBody ?? JSON.stringify({ token })) : undefined,
    }));
    return { status: r.status, body: await r.json().catch(() => null), writes, lookups };
  } finally {
    globalThis.fetch = orig;
    console.error = origError;
  }
}

const future = () => new Date(Date.now() + 86_400_000).toISOString();
const past = () => new Date(Date.now() - 86_400_000).toISOString();
const lead = (over: Partial<Lead> = {}): Lead => ({
  id: 'lead-1', email: 'a@b.test', user_id: null, subscribed_to_newsletter: false, newsletter_confirm_expires_at: future(), ...over,
});

Deno.test('token: 43 URL-safe characters, unique, and the hash is SHA-256 in hex', async () => {
  const a = generateConfirmToken();
  assertEquals(/^[A-Za-z0-9_-]{43}$/.test(a), true);
  assertEquals(a === generateConfirmToken(), false);
  assertEquals(/^[0-9a-f]{64}$/.test(await hashConfirmToken(a)), true);
  assertEquals(await hashConfirmToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

Deno.test('valid token confirms: the consent is set and looked up via the hash, never via the token', async () => {
  const token = generateConfirmToken();
  const r = await call(token, lead());
  assertEquals(r.status, 200);
  assertEquals(r.body, { success: true });
  assertEquals(r.lookups, [`eq.${await hashConfirmToken(token)}`]);
  const upd = r.writes.find((w) => w.path === '/rest/v1/campaign_leads')!;
  assertEquals(upd.method, 'PATCH');
  const body = upd.body as Record<string, unknown>;
  assertEquals(body.subscribed_to_newsletter, true);
  assertEquals(typeof body.newsletter_confirmed_at, 'string');
  // The condition prevents double confirmation on simultaneous clicks
  assertEquals(upd.query.includes('subscribed_to_newsletter=eq.false'), true);
});

Deno.test('account on the lead: news and marketing get opt-in', async () => {
  const r = await call(generateConfirmToken(), lead({ user_id: 'user-1' }));
  const prefs = r.writes.find((w) => w.path === '/rest/v1/email_preferences')!;
  assertEquals((prefs.body as { category: string; opted_in: boolean }[]).map((p) => `${p.category}=${p.opted_in}`), ['nyheter=true', 'marknadsforing=true']);
});

Deno.test('account created after the lead is found via the email address', async () => {
  const r = await call(generateConfirmToken(), lead(), { profile: true });
  assertEquals(r.writes.some((w) => w.path === '/rest/v1/email_preferences'), true);
});

Deno.test('without an account no email preferences are written', async () => {
  const r = await call(generateConfirmToken(), lead(), { profile: false });
  assertEquals(r.writes.some((w) => w.path === '/rest/v1/email_preferences'), false);
});

Deno.test('the second click is idempotent and changes nothing (an old link cannot reactivate a revoked consent)', async () => {
  const r = await call(generateConfirmToken(), lead({ subscribed_to_newsletter: true }));
  assertEquals(r.status, 200);
  assertEquals(r.body, { success: true, already: true });
  assertEquals(r.writes.length, 0);
});

Deno.test('lost race (another confirmed first) counts as already confirmed, no account consent is written', async () => {
  const r = await call(generateConfirmToken(), lead({ user_id: 'user-1' }), { raceLost: true });
  assertEquals(r.body, { success: true, already: true });
  assertEquals(r.writes.some((w) => w.path === '/rest/v1/email_preferences'), false);
});

Deno.test('expired link gives 410 and nothing is written', async () => {
  const r = await call(generateConfirmToken(), lead({ newsletter_confirm_expires_at: past() }));
  assertEquals(r.status, 410);
  assertEquals(r.body.error, 'expired');
  assertEquals(r.writes.length, 0);
});

Deno.test('unknown token gives 404 without revealing anything', async () => {
  const r = await call(generateConfirmToken(), null);
  assertEquals(r.status, 404);
  assertEquals(r.body, { error: 'invalid_token' });
});

Deno.test('wrong token shape is not looked up at all', async () => {
  for (const t of [undefined, '', 'kort', 'x'.repeat(44), 'å'.repeat(43), 123, null]) {
    const r = await call(t, lead());
    assertEquals(r.status, 404, String(t));
    assertEquals(r.lookups.length, 0, String(t));
  }
});

Deno.test('broken JSON gives 400, GET is denied', async () => {
  assertEquals((await call(null, null, { rawBody: '{inte json' })).status, 400);
  assertEquals((await call(null, null, { method: 'GET' })).status, 405);
});

// ── Stateful fake: the whole life cycle of one lead ──────────────────────────
interface Row {
  id: string; email: string; user_id: string | null; subscribed_to_newsletter: boolean;
  newsletter_requested_at: string | null; newsletter_confirmed_at: string | null;
  newsletter_confirm_token_hash: string | null; newsletter_confirm_expires_at: string | null;
}

function fakeDb(row: Row) {
  const prefs: { category: string; opted_in: boolean }[][] = [];
  const orig = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const res = (b: unknown, st = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: st }));
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    if (url.pathname === '/rest/v1/email_preferences') { prefs.push(JSON.parse(String(init?.body))); return res([], 201); }
    if (url.pathname === '/rest/v1/profiles') return res(single ? null : [], single ? 406 : 200);
    if (url.pathname !== '/rest/v1/campaign_leads') return res({}, 404);
    const matches = [...url.searchParams.entries()].every(([k, v]) => {
      if (!(k in row)) return true;
      const cur = (row as unknown as Record<string, unknown>)[k];
      if (v.startsWith('eq.')) return String(cur) === v.slice(3);
      if (v === 'is.null') return cur === null;
      return true;
    });
    if (method === 'GET') return res(single ? (matches ? row : null) : matches ? [row] : [], single && !matches ? 406 : 200);
    if (!matches) return res([]);
    Object.assign(row, JSON.parse(String(init?.body)));
    return res([{ id: row.id }]);
  }) as typeof fetch;
  return { prefs, restore: () => { globalThis.fetch = orig; console.error = origError; } };
}

Deno.test('lifecycle: confirm, unsubscribe, new request, confirm again ⇒ the consent applies again; the old link does nothing', async () => {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const row: Row = {
    id: 'lead-1', email: 'a@b.test', user_id: 'user-1', subscribed_to_newsletter: false, newsletter_requested_at: null,
    newsletter_confirmed_at: null, newsletter_confirm_token_hash: null, newsletter_confirm_expires_at: null,
  };
  const db = fakeDb(row);
  try {
    const sb = createClient('https://x.supabase.test', 'service');
    const t1 = (await startNewsletterConfirmation(sb, 'lead-1'))!;
    assertEquals(typeof t1, 'string');
    // A valid request exists: no second token, so the first link keeps working
    assertEquals(await startNewsletterConfirmation(sb, 'lead-1'), null);
    assertEquals((await call1(t1)).status, 200);
    assertEquals(row.subscribed_to_newsletter, true);
    assertEquals(db.prefs.length, 1);
    assertEquals((await call1(t1)).body, { success: true, already: true });
    assertEquals(db.prefs.length, 1);
    // Consent applies: never a new request
    assertEquals(await startNewsletterConfirmation(sb, 'lead-1'), null);
    // Unsubscribe (what the unsubscribe function writes)
    Object.assign(row, { subscribed_to_newsletter: false, newsletter_confirm_token_hash: null, newsletter_confirm_expires_at: null });
    // The old link no longer switches the consent on
    assertEquals((await call1(t1)).status, 404);
    assertEquals(row.subscribed_to_newsletter, false);
    // New request, new confirmation
    const t2 = (await startNewsletterConfirmation(sb, 'lead-1'))!;
    assertEquals(t2 !== t1, true);
    assertEquals(row.newsletter_confirmed_at, null);
    assertEquals((await call1(t2)).body, { success: true });
    assertEquals(row.subscribed_to_newsletter, true);
    assertEquals(db.prefs.length, 2);
  } finally {
    db.restore();
  }
});

Deno.test('expired pending request is replaced by a new token', async () => {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const row: Row = {
    id: 'lead-1', email: 'a@b.test', user_id: null, subscribed_to_newsletter: false, newsletter_requested_at: past(),
    newsletter_confirmed_at: null, newsletter_confirm_token_hash: 'old', newsletter_confirm_expires_at: past(),
  };
  const db = fakeDb(row);
  try {
    const t = await startNewsletterConfirmation(createClient('https://x.supabase.test', 'service'), 'lead-1');
    assertEquals(t !== null, true);
    assertEquals(row.newsletter_confirm_token_hash, await hashConfirmToken(t!));
  } finally {
    db.restore();
  }
});

function call1(token: string) {
  return handleConfirmNewsletter(new Request('https://f.test/', { method: 'POST', body: JSON.stringify({ token }) }))
    .then(async (r) => ({ status: r.status, body: await r.json() }));
}
