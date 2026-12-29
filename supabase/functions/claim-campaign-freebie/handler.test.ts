// Deno test: deno test --allow-env supabase/functions/claim-campaign-freebie/
// Mocks fetch: PostgREST and the mail provider.
import { assertEquals } from 'jsr:@std/assert@1';
import { handleClaimFreebie } from './handler.ts';

const CAMPAIGN = 'a0000000-0000-4000-8000-000000000001';
const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const USER = 'u0000000-0000-4000-8000-000000000001';

interface Opts {
  profile?: boolean;
  /** Response from the RPC enroll_campaign_freebie; default = enrolled */
  rpcResult?: string | null;
  rpcError?: boolean;
  freebieType?: 'course' | 'pdf';
  siteUrl?: string;
  /** Authorization header; default = the anon key (as the campaign page sends it) */
  authorization?: string | null;
  /** Extra fields in the call (e.g. subscribed_to_newsletter, captcha_token) */
  body?: Record<string, unknown>;
  /** TURNSTILE_SECRET_KEY set and what siteverify responds; default = no secret */
  turnstile?: 'ok' | 'fail';
  /** The client's IP (x-forwarded-for); without it no limit */
  ip?: string;
  /** Number of calls from the IP in the last hour, including this one */
  attempts?: number;
  /** The lead already exists with a valid newsletter consent */
  existingConsent?: boolean;
  /** The lead has had its mail */
  delivered?: boolean;
  /** Number of mails to the address in the last day, including this one; null = the counting fails */
  mails?: number | null;
  /** The lead already has a valid pending request */
  pendingValid?: boolean;
}

interface Write { path: string; prefer: string; query: string; body: unknown }

async function run(opts: Opts = {}) {
  const { profile = true, rpcResult = 'enrolled', rpcError = false, freebieType = 'course', siteUrl = 'https://sajt.test' } = opts;
  opts = { ...opts, authorization: opts.authorization === undefined ? 'Bearer anon' : opts.authorization };
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const env = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SITE_URL', 'RESEND_API_KEY', 'FROM_EMAIL', 'TURNSTILE_SECRET_KEY'];
  const saved = env.map((k) => Deno.env.get(k));
  Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
  Deno.env.set('RESEND_API_KEY', 're_test');
  Deno.env.set('FROM_EMAIL', 'info@sajt.test');
  if (siteUrl) Deno.env.set('SITE_URL', siteUrl); else Deno.env.delete('SITE_URL');
  if (opts.turnstile) Deno.env.set('TURNSTILE_SECRET_KEY', 'ts-secret'); else Deno.env.delete('TURNSTILE_SECRET_KEY');
  let turnstileCalls = 0;
  let counted = 0;
  let mailKey = '';

  const writes: Write[] = [];
  const errors: string[] = [];
  const mailBodies: { subject: string; html: string }[] = [];
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };

  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const res = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '');
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    const rows = (r: unknown[]) => res(single ? (r[0] ?? null) : r, single && !r.length ? 406 : 200);

    if (url.pathname === '/auth/v1/user') return res({ message: 'invalid JWT' }, 401);
    if (url.host === 'challenges.cloudflare.com') {
      turnstileCalls++;
      return res({ success: opts.turnstile === 'ok', 'error-codes': opts.turnstile === 'ok' ? [] : ['invalid-input-response'] });
    }
    if (url.host !== 'x.supabase.test') {
      mailBodies.push(JSON.parse(String(init?.body ?? '{}')));
      return res({ id: 'mail-1' });
    }
    if (method !== 'GET' && method !== 'HEAD') {
      writes.push({
        path: url.pathname,
        prefer: new Headers(init?.headers).get('Prefer') ?? '',
        query: url.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
    }
    switch (url.pathname) {
      case '/rest/v1/campaigns':
        return rows([{ id: CAMPAIGN, status: 'active', freebie_type: freebieType, freebie_file_url: freebieType === 'pdf' ? 'https://cdn.test/fil.pdf' : null, freebie_course_id: freebieType === 'course' ? COURSE : null, freebie_title: null, name: 'Kampanj' }]);
      case '/rest/v1/campaign_leads':
        if (method === 'GET' && url.searchParams.get('id') === 'eq.lead-1') {
          return rows([{ id: 'lead-1', unsubscribe_token: 'tok', subscribed_to_newsletter: false, newsletter_confirm_token_hash: opts.pendingValid ? 'h' : null, newsletter_confirm_expires_at: opts.pendingValid ? new Date(Date.now() + 86_400_000).toISOString() : null }]);
        }
        if (method === 'GET') return rows(opts.delivered ? [{ id: 'lead-1', freebie_delivered: true, subscribed_to_newsletter: false, unsubscribe_token: 'tok' }] : opts.existingConsent ? [{ id: 'lead-1', freebie_delivered: false, subscribed_to_newsletter: true }] : []);
        return rows([{ id: 'lead-1', unsubscribe_token: 'tok' }]);
      case '/rest/v1/profiles':
        return rows(profile ? [{ id: USER, email: 'a@b.test', unsubscribe_token: 'ptok' }] : []);
      case '/rest/v1/rpc/enroll_campaign_freebie':
        if (rpcError) return res({ code: 'P0001', message: 'boom' }, 400);
        return res(rpcResult === null ? [] : [{ result: rpcResult, enrolled_cohort_id: rpcResult === 'enrolled' ? 'std' : null }]);
      case '/rest/v1/enrollments':
        return res({ message: 'enrollments ska inte skrivas direkt' }, 500);
      case '/rest/v1/email_preferences':
        return res([], 201);
      case '/rest/v1/freebie_claim_attempts':
        if (method === 'POST') {
          mailKey = JSON.parse(String(init!.body)).ip_hash;
          return res([], 201);
        }
        // With an IP the first count is for the address on the network, the last one always for the mail address.
        counted++;
        if (counted > (opts.ip ? 1 : 0)) {
          if (opts.mails === null) return res({ message: 'down' }, 500);
          return Promise.resolve(new Response(null, { status: 200, headers: { 'Content-Range': `0-0/${opts.mails ?? 1}` } }));
        }
        return Promise.resolve(new Response(method === 'HEAD' ? null : '[]', {
          status: 200, headers: { 'Content-Range': `0-0/${opts.attempts ?? 1}` },
        }));
      case '/rest/v1/admin_settings':
        return rows([]);
      case '/rest/v1/courses':
        return rows([{ title: 'Kursen', slug: 'kursen' }]);
      default:
        return res({ message: 'okänd väg ' + url.pathname }, 404);
    }
  }) as typeof fetch;

  try {
    const r = await handleClaimFreebie(new Request('https://f.test/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(opts.authorization ? { Authorization: opts.authorization } : {}),
        ...(opts.ip ? { 'x-forwarded-for': `${opts.ip}, 10.0.0.1` } : {}),
      },
      body: JSON.stringify({ campaign_id: CAMPAIGN, email: 'A@b.test', name: 'Anna', ...opts.body }),
    }));
    const rpcCalls = writes.filter((w) => w.path === '/rest/v1/rpc/enroll_campaign_freebie');
    const enrollWrites = writes.filter((w) => w.path === '/rest/v1/enrollments');
    const leadWrites = writes.filter((w) => w.path === '/rest/v1/campaign_leads');
    const leadStatus = leadWrites
      .map((w) => (w.body as { freebie_enrollment_status?: string | null } | null)?.freebie_enrollment_status)
      .filter((v) => v !== undefined);
    const prefWrites = writes.filter((w) => w.path === '/rest/v1/email_preferences');
    const attemptWrites = writes.filter((w) => w.path === '/rest/v1/freebie_claim_attempts');
    return {
      status: r.status, body: await r.json(), rpcCalls, enrollWrites, leadWrites, leadStatus, prefWrites, attemptWrites,
      errors, mailKey, mails: mailBodies.length, mailBodies, turnstileCalls,
    };
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
    env.forEach((k, i) => (saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)));
  }
}

Deno.test('enrolls via enroll_campaign_freebie and saves the outcome on the lead', async () => {
  const r = await run();
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
  assertEquals(r.rpcCalls.length, 1);
  assertEquals(r.rpcCalls[0].body, { p_user: USER, p_course: COURSE });
  // The seat rule is in the database: the edge function never writes enrollments directly
  assertEquals(r.enrollWrites.length, 0);
  assertEquals(r.leadStatus, [null, 'enrolled']);
  assertEquals(r.mails, 1);
  assertEquals(r.mailBodies[0].subject, 'Din gratis kurs: Kursen');
});

Deno.test('all cohorts full: the lead is saved with cohort_full, the mail promises no seat', async () => {
  const r = await run({ rpcResult: 'cohort_full' });
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
  assertEquals(r.leadStatus, [null, 'cohort_full']);
  assertEquals(r.errors.some((e) => e.includes('all cohorts are full')), true);
  assertEquals(r.mails, 1);
  assertEquals(r.mailBodies[0].subject, 'Din anmälan: Kursen');
  assertEquals(r.mailBodies[0].html.includes('Du har nu tillgång'), false);
  assertEquals(r.mailBodies[0].html.includes('ingen ledig plats'), true);
});

Deno.test('no cohort: no_cohort is saved and logged, the lead and the mail go out anyway', async () => {
  const r = await run({ rpcResult: 'no_cohort' });
  assertEquals(r.status, 200);
  assertEquals(r.leadStatus, [null, 'no_cohort']);
  assertEquals(r.errors.some((e) => e.includes('has no default cohort')), true);
  assertEquals(r.mails, 1);
});

Deno.test('existing enrollment: already_enrolled, ordinary mail', async () => {
  const r = await run({ rpcResult: 'already_enrolled' });
  assertEquals(r.leadStatus, [null, 'already_enrolled']);
  assertEquals(r.mailBodies[0].subject, 'Din gratis kurs: Kursen');
});

Deno.test('error from the RPC: failed is saved and logged but does not stop the response', async () => {
  const r = await run({ rpcError: true });
  assertEquals(r.status, 200);
  assertEquals(r.body.success, true);
  assertEquals(r.leadStatus, [null, 'failed']);
  assertEquals(r.errors.some((e) => e.includes('the enrollment failed')), true);
});

Deno.test('unexpected response from the RPC gives failed', async () => {
  const r = await run({ rpcResult: null });
  assertEquals(r.errors.some((e) => e.includes('unexpected answer')), true);
});

Deno.test('without an account no enrollment is made, the lead is marked no_account', async () => {
  const r = await run({ profile: false });
  assertEquals(r.status, 200);
  assertEquals(r.rpcCalls.length, 0);
  assertEquals(r.leadStatus, ['no_account']);
});

Deno.test('pdf freebie: no enrollment and no outcome', async () => {
  const r = await run({ freebieType: 'pdf' });
  assertEquals(r.status, 200);
  assertEquals(r.rpcCalls.length, 0);
  assertEquals(r.leadStatus, [null]);
});

Deno.test('missing SITE_URL only stops the mail, the enrollment is saved', async () => {
  const r = await run({ siteUrl: '' });
  assertEquals(r.status, 200);
  assertEquals(r.rpcCalls.length, 1);
  assertEquals(r.mails, 0);
});

// Regression: the campaign page is public; an unknown key must not stop the registration.
Deno.test('unknown key (sb_publishable_…) or no key does not stop the registration', async () => {
  for (const authorization of ['Bearer sb_publishable_okand', null]) {
    const r = await run({ authorization });
    assertEquals(r.status, 200);
  }
});

// ── Consent and abuse protection ──────────────────────────────────────

Deno.test('without subscribed_to_newsletter: no consent, no request and no email preferences', async () => {
  const r = await run();
  assertEquals(r.status, 200);
  // The consent column is never written by the form: new leads get the column default (false) 
  assertEquals('subscribed_to_newsletter' in (r.leadWrites[0].body as object), false);
  assertEquals(r.leadWrites.some((w) => 'newsletter_confirm_token_hash' in ((w.body ?? {}) as object)), false);
  assertEquals(r.prefWrites.length, 0);
  assertEquals(r.mailBodies[0].html.includes('/bekrafta-prenumeration'), false);
});

Deno.test('only true is a request ("true" as text does not count)', async () => {
  const r = await run({ body: { subscribed_to_newsletter: 'true' } });
  assertEquals(r.leadWrites.some((w) => 'newsletter_confirm_token_hash' in ((w.body ?? {}) as object)), false);
});

Deno.test('yes in the box gives only a pending consent: hash saved, the mail has the link, the account is untouched', async () => {
  const r = await run({ body: { subscribed_to_newsletter: true } });
  assertEquals(r.status, 200);
  const pending = r.leadWrites.map((w) => w.body as Record<string, unknown>).find((b) => b && 'newsletter_confirm_token_hash' in b)!;
  assertEquals('subscribed_to_newsletter' in pending, false);
  const hash = String(pending.newsletter_confirm_token_hash);
  assertEquals(/^[0-9a-f]{64}$/.test(hash), true);
  assertEquals(typeof pending.newsletter_confirm_expires_at, 'string');
  // The link carries the token in plain text, the database only the hash
  const m = r.mailBodies[0].html.match(/https:\/\/sajt\.test\/bekrafta-prenumeration\?token=([A-Za-z0-9_-]{43})/);
  assertEquals(m !== null, true);
  assertEquals(hash === m![1], false);
  // Opt-in in email_preferences is written only by confirm-newsletter
  assertEquals(r.prefWrites.length, 0);
});

Deno.test('valid pending request exists: no new link, no new token', async () => {
  const r = await run({ body: { subscribed_to_newsletter: true }, pendingValid: true });
  assertEquals(r.leadWrites.some((w) => 'newsletter_confirm_token_hash' in ((w.body ?? {}) as object)), false);
  assertEquals(r.mailBodies[0].html.includes('/bekrafta-prenumeration'), false);
});

Deno.test('existing consent: no new request and no confirmation link', async () => {
  const r = await run({ body: { subscribed_to_newsletter: true }, existingConsent: true });
  assertEquals(r.leadWrites.some((w) => 'newsletter_confirm_token_hash' in ((w.body ?? {}) as object)), false);
  assertEquals(r.mailBodies[0].html.includes('/bekrafta-prenumeration'), false);
});

Deno.test('Turnstile without secret: the check is skipped', async () => {
  const r = await run({ body: { captcha_token: 'x' } });
  assertEquals(r.status, 200);
  assertEquals(r.turnstileCalls, 0);
});

Deno.test('Turnstile with secret: missing or denied token ⇒ 403, nothing is saved or sent', async () => {
  for (const body of [{}, { captcha_token: 'fel' }]) {
    const r = await run({ turnstile: 'fail', body });
    assertEquals(r.status, 403);
    assertEquals(r.body.error, 'captcha_failed');
    assertEquals(r.leadWrites.length, 0);
    assertEquals(r.mails, 0);
  }
});

Deno.test('Turnstile with secret and approved token ⇒ proceeds', async () => {
  const r = await run({ turnstile: 'ok', body: { captcha_token: 'bra' } });
  assertEquals(r.status, 200);
  assertEquals(r.turnstileCalls, 1);
});

Deno.test('limit per IP: only an HMAC is saved, the sixth call within an hour ⇒ 429', async () => {
  const ok = await run({ ip: '203.0.113.7', attempts: 5 });
  assertEquals(ok.status, 200);
  const hash = (ok.attemptWrites[0].body as { ip_hash: string }).ip_hash;
  assertEquals(/^[0-9a-f]{64}$/.test(hash), true);
  assertEquals(hash.includes('203'), false);

  const stopped = await run({ ip: '203.0.113.7', attempts: 6 });
  assertEquals(stopped.status, 429);
  assertEquals(stopped.body.error, 'rate_limited');
  assertEquals(stopped.leadWrites.length, 0);
  assertEquals(stopped.mails, 0);
});

Deno.test('without an IP no limit is counted', async () => {
  const r = await run({ attempts: 99 });
  assertEquals(r.status, 200);
  assertEquals(r.attemptWrites.length, 1); // only the count of mails to the address
});

// ── The same answer for everyone ─────────────────────────────────────
Deno.test('the answer is the same whatever the address already has', async () => {
  const newsletter = { subscribed_to_newsletter: true };
  for (const opts of [
    {}, { profile: false }, { delivered: true }, { delivered: true, profile: false }, { mails: 4 }, { mails: null, delivered: true },
    { rpcResult: 'cohort_full' }, { rpcResult: 'already_enrolled' }, { rpcError: true }, { siteUrl: '' }, { freebieType: 'pdf' },
    { body: newsletter }, { body: newsletter, existingConsent: true }, { body: newsletter, pendingValid: true },
  ] as Opts[]) {
    const r = await run(opts);
    assertEquals([r.status, r.body], [200, { success: true }], JSON.stringify(opts));
  }
});

Deno.test('someone who has had the mail gets it again, and the lead is left as it is', async () => {
  const r = await run({ delivered: true, rpcResult: 'already_enrolled' });
  assertEquals(r.mails, 1);
  assertEquals(r.leadStatus, []);
  assertEquals(r.leadWrites.map((w) => w.body), [{ freebie_delivered: true }]);
});

Deno.test('a repeated claim can give the seat that was missing the first time', async () => {
  assertEquals((await run({ delivered: true, rpcResult: 'enrolled' })).leadStatus, ['enrolled']);
});

Deno.test('at most three mails a day to an address, and a repeated one only when it can be counted', async () => {
  assertEquals((await run({ mails: 3, delivered: true })).mails, 1);
  for (const opts of [{ mails: 4 }, { mails: 4, delivered: true }, { mails: null, delivered: true }]) {
    const r = await run(opts);
    assertEquals([r.mails, r.leadWrites.length, r.rpcCalls.length], [0, 0, 0]);
  }
  assertEquals((await run({ mails: null })).mails, 1);
  const { mailKey } = await run();
  assertEquals(/^[0-9a-f]{64}$/.test(mailKey), true); // never the address itself
});
