// Deno test: deno test --allow-env supabase/functions/send-welcome-email/
// Mocks fetch: a small stand-in for the tables the function touches, and the mail provider.
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';

Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
Deno.env.set('SUPABASE_ANON_KEY', 'anon');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
const { handleWelcomeEmail } = await import('./handler.ts');

const ENV = { SITE_URL: 'https://kurs.test', FROM_EMAIL: 'hej@kurs.test', RESEND_API_KEY: 'test-key', MAIL_PROVIDER: 'resend' };

interface World {
  /** The caller's own row for the course, or null. */
  enrollment: { status: string; sentAt?: string | null; enrolledAt?: string } | null;
  /** false = the migration has not been run. */
  migrated?: boolean;
  claimError?: boolean;
  /** Status per call to the mail provider ('throw' = network error); the last one repeats. */
  mail?: (number | 'throw')[];
}

function setup(w: World) {
  const mails: { to: string; html: string }[] = [];
  const cohorts: (string | null)[] = [];
  const statusFilters: (string | null)[] = [];
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  const active = () => ['free', 'paid', 'invoiced'].includes(w.enrollment?.status ?? '');
  const mock = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const q = url.searchParams;
    const single = new Headers(init?.headers).get('Accept')?.includes('vnd.pgrst.object');
    const rows = (r: unknown[]) => json(single ? r[0] ?? null : r);
    if (url.host === 'api.resend.com') {
      const outcome = (w.mail?.length ?? 0) > 1 ? w.mail!.shift()! : w.mail?.[0] ?? 200;
      if (outcome === 'throw') return Promise.reject(new TypeError('network'));
      if (outcome === 200) mails.push(JSON.parse(String(init?.body)));
      return json({ id: 'm' }, outcome);
    }
    switch (url.pathname) {
      case '/auth/v1/user': return json({ id: 'u1', email: 'anna@x.test' });
      case '/rest/v1/enrollments': {
        if (method === 'GET') {
          assertEquals(q.get('user_id'), 'eq.u1');
          assertEquals(q.get('course_id'), 'eq.c1');
          statusFilters.push(q.get('payment_status'));
          return json(active() ? [{ id: 'e1', cohort_id: 'own-cohort', enrolled_at: w.enrollment!.enrolledAt ?? new Date().toISOString() }] : []);
        }
        assertEquals(method, 'PATCH');
        assertEquals(q.get('id'), 'eq.e1');
        if (w.migrated === false) return json({ code: 'PGRST204', message: "Could not find the 'welcome_email_sent_at' column" }, 400);
        if (w.claimError) return json({ code: '57014', message: 'timeout' }, 500);
        const value = JSON.parse(String(init?.body)).welcome_email_sent_at;
        if (value !== null) {
          // The condition is what makes it safe for simultaneous calls: it must be in the same statement.
          assertEquals(q.get('welcome_email_sent_at'), 'is.null');
          if (w.enrollment!.sentAt) return json([]);
        }
        w.enrollment!.sentAt = value;
        return json([{ id: 'e1' }]);
      }
      case '/rest/v1/courses': return rows([{ title: 'Kursen', slug: 'kursen', description: null, language: 'en' }]);
      case '/rest/v1/profiles': return rows([{ name: 'Anna', email: 'anna@x.test', unsubscribe_token: 't' }]);
      case '/rest/v1/cohorts': cohorts.push(q.get('id')); return rows([]);
      case '/rest/v1/sent_emails': return json(null, 201);
      default: return json([]);
    }
  }) as typeof fetch;

  async function call(body: unknown = { courseId: 'c1', cohortId: 'someone-elses' }) {
    const res = await handleWelcomeEmail(new Request('https://f.test/', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt' }, body: JSON.stringify(body),
    }));
    return { status: res.status, body: await res.json() };
  }
  return { mock, call, mails, cohorts, statusFilters, w };
}

function test(name: string, w: World, run: (s: ReturnType<typeof setup>) => Promise<void>) {
  Deno.test({ name, async fn() {
    const s = setup(w);
    const saved = { fetch: globalThis.fetch, error: console.error, env: Object.keys(ENV).map((k) => [k, Deno.env.get(k)] as const) };
    globalThis.fetch = s.mock;
    console.error = () => {};
    for (const [k, v] of Object.entries(ENV)) Deno.env.set(k, v);
    try { await run(s); } finally {
      globalThis.fetch = saved.fetch; console.error = saved.error;
      for (const [k, v] of saved.env) if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
    }
  } });
}

for (const status of ['free', 'paid', 'invoiced']) {
  test(`${status}: one mail, the second call is a quiet success`, { enrollment: { status } }, async (s) => {
    assertEquals(await s.call(), { status: 200, body: { ok: true } });
    assertEquals(await s.call(), { status: 200, body: { ok: true, alreadySent: true } });
    assertEquals(s.mails.map((m) => m.to), ['anna@x.test']);
    assertEquals(s.statusFilters[0], 'in.(free,paid,invoiced)');
  });
}

test('the cohort is the one in the enrolment, not the one in the call', { enrollment: { status: 'free' } }, async (s) => {
  await s.call();
  assertEquals(s.cohorts, ['eq.own-cohort']);
});

test('simultaneous calls send one mail', { enrollment: { status: 'free' } }, async (s) => {
  const all = await Promise.all(Array.from({ length: 8 }, () => s.call()));
  assert(all.every((r) => r.status === 200 && r.body.ok));
  assertEquals(s.mails.length, 1);
});

for (const status of ['pending', 'failed', 'refunded', 'removed', 'cancelled']) {
  test(`${status}: refused`, { enrollment: { status } }, async (s) => {
    assertEquals(await s.call(), { status: 403, body: { error: 'not_enrolled' } });
    assertEquals(s.mails.length, 0);
  });
}

test('not enrolled: refused', { enrollment: null }, async (s) => {
  assertEquals((await s.call()).status, 403);
  assertEquals(s.mails.length, 0);
});

for (const failure of [500, 'throw'] as const) {
  test(`provider failure (${failure}) releases the claim, so a retry sends`, { enrollment: { status: 'free' }, mail: [failure, 200] }, async (s) => {
    assertEquals((await s.call()).status, 500);
    assertEquals(s.w.enrollment!.sentAt, null);
    assertEquals(await s.call(), { status: 200, body: { ok: true } });
    assertEquals((await s.call()).body.alreadySent, true);
    assertEquals(s.mails.length, 1);
  });
}

test('the claim fails: nothing is sent', { enrollment: { status: 'free' }, claimError: true }, async (s) => {
  assertEquals((await s.call()).status, 500);
  assertEquals(s.mails.length, 0);
});

test('before the migration: a new enrolment gets its mail', { enrollment: { status: 'free' }, migrated: false }, async (s) => {
  assertEquals(await s.call(), { status: 200, body: { ok: true } });
  assertEquals(s.mails.length, 1);
});

for (const [name, offset] of [['past', -11 * 60_000], ['future', 3_600_000]] as const) {
  test(`before the migration: an enrolment with a time in the ${name} gets none`,
    { enrollment: { status: 'free', enrolledAt: new Date(Date.now() + offset).toISOString() }, migrated: false }, async (s) => {
      const r = await s.call();
      assertEquals(r.status, 200);
      assertFalse(s.mails.length > 0);
    });
}
