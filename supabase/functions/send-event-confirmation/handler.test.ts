// Deno test: deno test --allow-env supabase/functions/send-event-confirmation/
// Mocks fetch: a small stand-in for the tables, the RPC and the mail provider. The RPC itself (once per sign-up,
// daily limit) is tested in supabase/tests/confirmation_mail_once.sql.
import { assertEquals } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
const { handleEventConfirmation } = await import('./handler.ts');

const ENV = { SITE_URL: 'https://kurs.test', FROM_EMAIL: 'hej@kurs.test', RESEND_API_KEY: 'test-key', MAIL_PROVIDER: 'resend', DISCORD_BOT_TOKEN: 'test-bot' };

interface World {
  signup?: { created_at?: string; stripe_session_id?: string | null } | null;
  /** The RPC's answers in order; the last one repeats. 'missing' = the migration has not been run. */
  claim?: string[];
  mail?: (number | 'throw')[];
  discordUser?: string;
}

function setup(w: World) {
  const mails: string[] = [];
  const releases: unknown[] = [];
  let claims = 0;
  let dms = 0;
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  const next = <T>(list: T[] | undefined, fallback: T): T => list && list.length > 1 ? list.shift()! : list?.[0] ?? fallback;
  const mock = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    const rows = (r: unknown[]) => json(single ? r[0] ?? null : r);
    if (url.host === 'api.resend.com') {
      const outcome = next(w.mail, 200);
      if (outcome === 'throw') return Promise.reject(new TypeError('network'));
      if (outcome === 200) mails.push([JSON.parse(String(init?.body)).to].flat().join());
      return json({ id: 'm' }, outcome);
    }
    if (url.host === 'discord.com') {
      if (url.pathname.endsWith('/messages')) dms++;
      return json({ id: 'channel' });
    }
    switch (url.pathname) {
      case '/auth/v1/user': return json({ id: 'u1', email: 'anna@x.test' });
      case '/rest/v1/event_signups':
        if (method === 'PATCH') { releases.push(JSON.parse(String(init?.body))); return json([]); }
        assertEquals(url.searchParams.get('user_id'), 'eq.u1');
        assertEquals(url.searchParams.get('payment_status'), 'eq.paid');
        return json(w.signup === null ? [] : [{ id: 's1', created_at: new Date().toISOString(), stripe_session_id: null, ...w.signup }]);
      case '/rest/v1/rpc/claim_event_confirmation': {
        claims++;
        assertEquals(JSON.parse(String(init?.body)), { p_signup: 's1' });
        const answer = next(w.claim, 'claimed');
        if (answer === 'missing') return json({ code: 'PGRST202', message: 'Could not find the function' }, 404);
        if (answer === 'error') return json({ code: '57014', message: 'timeout' }, 500);
        return json(answer);
      }
      case '/rest/v1/events':
        return rows([{ id: 'ev', title: 'Träff', description: null, start_time: '2027-01-10T18:00:00Z', duration_minutes: 60, location_type: 'online', location_url: null }]);
      case '/rest/v1/profiles': return rows([{ name: 'Anna', email: 'anna@x.test', discord_user_id: w.discordUser ?? null, preferred_language: 'en' }]);
      case '/rest/v1/admin_private_settings': return rows([{ key: 'admin_email', value: 'admin@x.test' }]);
      default: return json([]);
    }
  }) as typeof fetch;

  async function call() {
    const res = await handleEventConfirmation(new Request('https://f.test/', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt' }, body: JSON.stringify({ event_id: 'ev', event_date: '2027-01-10' }),
    }));
    return { status: res.status, body: await res.json() };
  }
  return { mock, call, mails, releases, claims: () => claims, dms: () => dms };
}

function test(name: string, w: World, run: (s: ReturnType<typeof setup>) => Promise<void>) {
  Deno.test({ name, async fn() {
    const s = setup(w);
    const saved = { fetch: globalThis.fetch, error: console.error, warn: console.warn, env: Object.keys(ENV).map((k) => [k, Deno.env.get(k)] as const) };
    globalThis.fetch = s.mock;
    console.error = console.warn = () => {};
    for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v);
    try { await run(s); } finally {
      globalThis.fetch = saved.fetch; console.error = saved.error; console.warn = saved.warn;
      for (const [k, v] of saved.env) if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
    }
  } });
}

const QUIET = { status: 200, body: { ok: true, emailSent: false, discordSent: false, nothingToSend: true } };

test('a claimed sign-up: the participant and the admin get one mail each, also after a second call', { claim: ['claimed', 'already_sent'] }, async (s) => {
  assertEquals(await s.call(), { status: 200, body: { ok: true, emailSent: true, discordSent: false } });
  assertEquals(await s.call(), QUIET);
  assertEquals(s.mails, ['anna@x.test', 'admin@x.test']);
  assertEquals(s.releases, []);
});

test('over the daily limit: nobody gets mail or a Discord message', { claim: ['limit'], discordUser: 'd1' }, async (s) => {
  assertEquals(await s.call(), QUIET);
  assertEquals([s.mails.length, s.dms()], [0, 0]);
});

test('no valid sign-up: 404 without a claim', { signup: null }, async (s) => {
  assertEquals((await s.call()).status, 404);
  assertEquals([s.claims(), s.mails.length], [0, 0]);
});

test('a sign-up paid through Stripe is left to the webhook', { signup: { stripe_session_id: 'cs_1' } }, async (s) => {
  assertEquals(await s.call(), QUIET);
  assertEquals([s.claims(), s.mails.length], [0, 0]);
});

for (const failure of [500, 'throw'] as const) {
  test(`provider failure (${failure}): the claim is released and the admin is still told`, { mail: [failure, 200] }, async (s) => {
    assertEquals(await s.call(), { status: 200, body: { ok: true, emailSent: false, discordSent: false } });
    assertEquals(s.releases, [{ confirmation_sent_at: null }]);
    assertEquals(s.mails, ['admin@x.test']);
  });
}

test('the Discord message arrived: the claim is kept although the mail failed', { mail: [500], discordUser: 'd1' }, async (s) => {
  assertEquals((await s.call()).body, { ok: true, emailSent: false, discordSent: true });
  assertEquals(s.releases, []);
});

test('the claim fails: nothing is sent', { claim: ['error'] }, async (s) => {
  assertEquals((await s.call()).status, 500);
  assertEquals(s.mails.length, 0);
});

test('before the migration: a new sign-up is confirmed, and nothing is released', { claim: ['missing'], mail: [500, 200] }, async (s) => {
  assertEquals((await s.call()).body.emailSent, false);
  assertEquals((await s.call()).body.emailSent, true);
  assertEquals(s.releases, []);
});

test('before the migration: a sign-up with a time in the future is not confirmed',
  { claim: ['missing'], signup: { created_at: new Date(Date.now() + 3_600_000).toISOString() } }, async (s) => {
    assertEquals(await s.call(), QUIET);
    assertEquals(s.mails.length, 0);
  });
