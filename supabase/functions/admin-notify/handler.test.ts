// Deno test: deno test --allow-env supabase/functions/admin-notify/
// Mocks fetch: Supabase Auth/REST, the mail provider and Discord.
import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1';
import { createAdminNotifyHandler } from './handler.ts';
import { RateLimiter } from './notifications.ts';

const USER = 'a0000000-0000-4000-8000-000000000001';
const OTHER = 'a0000000-0000-4000-8000-000000000002';
const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const SERVICE = 'b0000000-0000-4000-8000-00000000000b';
const NOW = Date.parse('2026-12-09T12:00:00Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

interface World {
  authUsers?: Record<string, { id: string; email: string; created_at: string; user_metadata?: Record<string, unknown> }>;
  /** Token ⇒ user id for /auth/v1/user. */
  sessions?: Record<string, string>;
  reviews?: Record<string, unknown>[];
  bookings?: Record<string, unknown>[];
  discord?: boolean;
}

interface Seen { mails: { subject: string; html: string }[]; discord: string[]; rest: string[] }

function setEnv() {
  Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
  Deno.env.set('SITE_URL', 'https://sajt.test');
  Deno.env.set('RESEND_API_KEY', 're_test');
  Deno.env.set('FROM_EMAIL', 'info@sajt.test');
  Deno.env.set('DISCORD_BOT_TOKEN', 'bot');
}

async function withWorld<T>(world: World, fn: (seen: Seen) => Promise<T>): Promise<T> {
  setEnv();
  const seen: Seen = { mails: [], discord: [], rest: [] };
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const origWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const res = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });

    if (url.host === 'discord.com') {
      seen.discord.push(String(init?.body ?? ''));
      return res({ id: 'm1' });
    }
    if (url.host !== 'x.supabase.test') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      seen.mails.push({ subject: body.subject, html: body.html });
      return res({ id: 'mail-1' });
    }

    if (url.pathname === '/auth/v1/user') {
      const token = (headers.get('Authorization') ?? '').replace(/^Bearer /, '');
      const id = world.sessions?.[token];
      return id ? res({ id }) : res({ msg: 'invalid' }, 401);
    }
    if (url.pathname.startsWith('/auth/v1/admin/users/')) {
      if (headers.get('Authorization') !== 'Bearer service') return res({}, 401);
      const id = decodeURIComponent(url.pathname.split('/').pop()!);
      const u = world.authUsers?.[id];
      return u ? res(u) : res({ msg: 'not found' }, 404);
    }

    seen.rest.push(url.pathname + url.search);
    const eqp = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '');
    switch (url.pathname) {
      case '/rest/v1/admin_settings':
        // Both the notification settings and getSiteConfig read from here.
        return res([
          { key: 'site_url', value: 'https://sajt.test' },
          { key: 'sender_email', value: 'info@sajt.test' },
          ...(world.discord
            ? [{ key: 'discord_notify_new_users', value: 'true' }]
            : []),
        ]);
      case '/rest/v1/admin_private_settings':
        return res([
          { key: 'admin_email', value: 'admin@sajt.test' },
          ...(world.discord ? [{ key: 'discord_admin_channel_id', value: '123' }] : []),
        ]);
      case '/rest/v1/profiles':
        return res([{ name: 'Profilnamn', discord_user_id: null }]);
      case '/rest/v1/courses':
        return res([{ title: 'Kursen <b>' }]);
      case '/rest/v1/services':
        return res([{ title: 'Tjänsten' }]);
      case '/rest/v1/reviews':
        return res((world.reviews ?? []).filter((r) =>
          r.user_id === eqp('user_id') && (r.course_id === eqp('course_id') || r.service_id === eqp('service_id'))));
      case '/rest/v1/service_bookings':
        return res((world.bookings ?? []).filter((r) => r.user_id === eqp('user_id') && r.service_id === eqp('service_id')));
    }
    return res([]);
  }) as typeof fetch;
  try {
    return await fn(seen);
  } finally {
    globalThis.fetch = origFetch;
    console.error = origError;
    console.warn = origWarn;
  }
}

function handler(opts: { callerMax?: number } = {}) {
  return createAdminNotifyHandler({
    now: () => NOW,
    callerLimiter: new RateLimiter(opts.callerMax ?? 10, 10 * 60_000),
  });
}

function post(body: unknown, token?: string, extra: Record<string, string> = {}) {
  return new Request('https://f.test/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra },
    body: JSON.stringify(body),
  });
}

const freshUser = { id: USER, email: 'ny@x.test', created_at: minutesAgo(2), user_metadata: { name: 'Ny <script>' } };

// ── Types that only edge functions may send ─────────────────────────────────

Deno.test('service types with the anon key or a user session ⇒ 403, nothing is sent', async () => {
  await withWorld({ sessions: { 'user-jwt': USER } }, async (seen) => {
    const h = handler();
    for (const type of ['new_enrollment', 'new_reflection', 'new_event_signup', 'new_discord_comment']) {
      for (const token of ['anon', 'user-jwt', undefined]) {
        const res = await h(post({ type, payload: { course_name: 'Fritt innehåll' } }, token));
        assertEquals(res.status, 403, `${type} ${token}`);
      }
    }
    assertEquals(seen.mails.length, 0);
    assertEquals(seen.rest.length, 0);
  });
});

Deno.test('service type with service role ⇒ mail with escaped payload', async () => {
  await withWorld({}, async (seen) => {
    const res = await handler()(post({
      type: 'new_enrollment',
      payload: { course_name: '<img src=x onerror=alert(1)>', user_email: 'k@x.test', amount_cents: '19900', currency: 'sek' },
    }, 'service'));
    assertEquals(res.status, 200);
    assertEquals((await res.json()).emailSent, true);
    assertEquals(seen.mails.length, 1);
    assertFalse(seen.mails[0].html.includes('<img'));
    assertStringIncludes(seen.mails[0].html, '&lt;img src=x');
    assertStringIncludes(seen.mails[0].subject, '<img src=x'); // subject line = plain text
  });
});

Deno.test('unknown type ⇒ 400, GET ⇒ 405, OPTIONS ⇒ 200, broken JSON ⇒ 400', async () => {
  await withWorld({}, async () => {
    const h = handler();
    assertEquals((await h(post({ type: 'hack' }, 'service'))).status, 400);
    assertEquals((await h(new Request('https://f.test/', { method: 'GET' }))).status, 405);
    assertEquals((await h(new Request('https://f.test/', { method: 'OPTIONS' }))).status, 200);
    assertEquals((await h(new Request('https://f.test/', { method: 'POST', body: '{' }))).status, 400);
  });
});

// ── new_user ─────────────────────────────────────────────────────────────────

Deno.test('new_user: newly created account ⇒ mail with details from auth, not from the call', async () => {
  await withWorld({ authUsers: { [USER]: freshUser } }, async (seen) => {
    const res = await handler()(post({
      type: 'new_user',
      payload: { user_id: USER, name: 'Klicka här http://phish.test', email: 'fake@evil.test' },
    }, 'anon'));
    assertEquals(res.status, 200);
    assertEquals(seen.mails.length, 1);
    const { subject, html } = seen.mails[0];
    assertStringIncludes(html, 'ny@x.test');
    assertStringIncludes(html, 'Ny &lt;script&gt;');
    assertFalse(html.includes('phish') || subject.includes('phish') || html.includes('evil.test'));
  });
});

Deno.test('new_user: old account, unknown id or invalid id ⇒ no mail, same response', async () => {
  await withWorld({ authUsers: { [USER]: { ...freshUser, created_at: minutesAgo(60 * 24) } } }, async (seen) => {
    const h = handler();
    for (const user_id of [USER, OTHER, 'inte-ett-id', `${USER}/../x`]) {
      const res = await h(post({ type: 'new_user', payload: { user_id } }, 'anon'));
      assertEquals(res.status, 200);
      assertEquals((await res.json()).skipped, 'no_matching_event');
    }
    assertEquals(seen.mails.length, 0);
  });
});

Deno.test('new_user: the same account is notified only once', async () => {
  await withWorld({ authUsers: { [USER]: freshUser } }, async (seen) => {
    const h = handler();
    assertEquals((await (await h(post({ type: 'new_user', payload: { user_id: USER } }, 'anon'))).json()).emailSent, true);
    assertEquals((await (await h(post({ type: 'new_user', payload: { user_id: USER } }, 'anon'))).json()).skipped, 'duplicate');
    assertEquals(seen.mails.length, 1);
  });
});

Deno.test('new_user: limit per IP ⇒ 429', async () => {
  await withWorld({}, async () => {
    const h = handler({ callerMax: 3 });
    const ip = { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' };
    for (let i = 0; i < 3; i++) {
      assertEquals((await h(post({ type: 'new_user', payload: { user_id: OTHER } }, 'anon', ip))).status, 200);
    }
    assertEquals((await h(post({ type: 'new_user', payload: { user_id: OTHER } }, 'anon', ip))).status, 429);
    // Another IP is not affected
    assertEquals((await h(post({ type: 'new_user', payload: { user_id: OTHER } }, 'anon', { 'x-forwarded-for': '198.51.100.1' }))).status, 200);
  });
});

Deno.test('new_user: Discord embed is built from looked-up details', async () => {
  await withWorld({ authUsers: { [USER]: freshUser }, discord: true }, async (seen) => {
    await handler()(post({ type: 'new_user', payload: { user_id: USER, name: '@everyone fritt' } }, 'anon'));
    assertEquals(seen.discord.length, 1);
    assertFalse(seen.discord[0].includes('@everyone'));
    assertStringIncludes(seen.discord[0], 'Profilnamn');
  });
});

// ── new_review ───────────────────────────────────────────────────────────────

const review = (over: Record<string, unknown> = {}) => ({
  user_id: USER, course_id: COURSE, service_id: null, status: 'pending',
  display_name: 'Anna', rating: 5, review_text: 'Bra <a href="http://x">kurs</a>', submitted_at: minutesAgo(1), ...over,
});

Deno.test('new_review: requires a logged-in user (the anon key is not enough)', async () => {
  await withWorld({ reviews: [review()] }, async (seen) => {
    assertEquals((await handler()(post({ type: 'new_review', payload: { course_id: COURSE } }, 'anon'))).status, 401);
    assertEquals((await handler()(post({ type: 'new_review', payload: { course_id: COURSE } }))).status, 401);
    assertEquals(seen.mails.length, 0);
  });
});

Deno.test('new_review: the own review submitted by the caller is read from the database and escaped', async () => {
  await withWorld({ sessions: { 'user-jwt': USER }, reviews: [review()] }, async (seen) => {
    const res = await handler()(post({
      type: 'new_review',
      payload: { course_id: COURSE, review_text: 'FRITT INNEHÅLL', display_name: 'Falskt' },
    }, 'user-jwt'));
    assertEquals(res.status, 200);
    assertEquals(seen.mails.length, 1);
    const { html } = seen.mails[0];
    assertStringIncludes(html, 'Bra &lt;a href=&quot;http://x&quot;&gt;kurs&lt;/a&gt;');
    assertStringIncludes(html, 'Kursen &lt;b&gt;');
    assertFalse(html.includes('FRITT INNEHÅLL') || html.includes('Falskt'));
    // The lookup is locked to the caller's own id and status pending
    const q = seen.rest.find((r) => r.startsWith('/rest/v1/reviews'))!;
    assertStringIncludes(q, `user_id=eq.${USER}`);
    assertStringIncludes(q, 'status=eq.pending');
  });
});

Deno.test('new_review: another user review, an old review or the wrong target ⇒ no mail', async () => {
  await withWorld({
    sessions: { 'user-jwt': USER },
    reviews: [review({ user_id: OTHER }), review({ course_id: OTHER, submitted_at: minutesAgo(90) })],
  }, async (seen) => {
    const h = handler();
    for (const payload of [{ course_id: COURSE }, { course_id: OTHER }, { course_id: COURSE, service_id: SERVICE }, {}]) {
      const res = await h(post({ type: 'new_review', payload }, 'user-jwt'));
      assertEquals(res.status, 200);
      assertEquals((await res.json()).skipped, 'no_matching_event');
    }
    assertEquals(seen.mails.length, 0);
  });
});

Deno.test('new_review: service review', async () => {
  await withWorld({
    sessions: { 'user-jwt': USER },
    reviews: [review({ course_id: null, service_id: SERVICE })],
  }, async (seen) => {
    await handler()(post({ type: 'new_review', payload: { service_id: SERVICE } }, 'user-jwt'));
    assertEquals(seen.mails.length, 1);
    assertStringIncludes(seen.mails[0].html, 'Tjänsten');
  });
});

Deno.test('new_review: limit per user ⇒ 429', async () => {
  await withWorld({ sessions: { 'user-jwt': USER } }, async () => {
    const h = handler({ callerMax: 2 });
    for (let i = 0; i < 2; i++) assertEquals((await h(post({ type: 'new_review', payload: { course_id: COURSE } }, 'user-jwt'))).status, 200);
    assertEquals((await h(post({ type: 'new_review', payload: { course_id: COURSE } }, 'user-jwt'))).status, 429);
  });
});

// ── new_booking ──────────────────────────────────────────────────────────────

Deno.test('new_booking: the fresh registration of the caller ⇒ mail, escaped, once', async () => {
  await withWorld({
    sessions: { 'user-jwt': USER },
    bookings: [{
      id: 'b1', user_id: USER, service_id: SERVICE, name: 'Bo <i>',
      email: 'bo@x.test', message: '<script>x</script>', created_at: minutesAgo(1),
    }],
  }, async (seen) => {
    const h = handler();
    const res = await h(post({ type: 'new_booking', payload: { service_id: SERVICE, message: 'FRITT' } }, 'user-jwt'));
    assertEquals(res.status, 200);
    assertEquals(seen.mails.length, 1);
    const { html } = seen.mails[0];
    assertStringIncludes(html, '&lt;script&gt;x&lt;/script&gt;');
    assertStringIncludes(html, 'Bo &lt;i&gt;');
    assertFalse(html.includes('FRITT'));
    assertEquals((await (await h(post({ type: 'new_booking', payload: { service_id: SERVICE } }, 'user-jwt'))).json()).skipped, 'duplicate');
    assertEquals(seen.mails.length, 1);
  });
});

Deno.test('new_booking: no fresh registration ⇒ no mail', async () => {
  await withWorld({
    sessions: { 'user-jwt': USER },
    bookings: [{ id: 'b1', user_id: USER, service_id: SERVICE, name: 'Bo', email: 'bo@x.test', message: '', created_at: minutesAgo(120) }],
  }, async (seen) => {
    const res = await handler()(post({ type: 'new_booking', payload: { service_id: SERVICE } }, 'user-jwt'));
    assertEquals((await res.json()).skipped, 'no_matching_event');
    assertEquals(seen.mails.length, 0);
  });
});

Deno.test('service role is not covered by the rate limit', async () => {
  await withWorld({}, async (seen) => {
    const h = handler({ callerMax: 1 });
    for (let i = 0; i < 3; i++) {
      assertEquals((await h(post({ type: 'new_reflection', payload: { lesson_title: 'L' } }, 'service'))).status, 200);
    }
    assert(seen.mails.length === 3);
  });
});
