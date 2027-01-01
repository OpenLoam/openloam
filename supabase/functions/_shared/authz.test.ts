// Deno test: deno test --allow-env supabase/functions/_shared/authz.test.ts
// Mocks fetch: Auth (/auth/v1/user) and PostgREST (profiles, course_instructors).
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { requireAdmin, requireCourseOwnerOrAdmin } from './authz.ts';

const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const OTHER_COURSE = 'c0000000-0000-4000-8000-00000000000b';

interface World {
  /** token -> user; missing token ⇒ invalid session */
  tokens: Record<string, { id: string; email?: string }>;
  profiles: Record<string, { is_admin: boolean; is_instructor: boolean }>;
  links: { course_id: string; user_id: string }[];
  /** token -> what my_access() answers. Left out ⇒ the function does not exist (before the migration). */
  access?: Record<string, { is_admin: boolean; is_instructor: boolean; code_needed: boolean }>;
}

const calls: string[] = [];

async function withWorld(world: World, fn: () => Promise<void>) {
  const origFetch = globalThis.fetch;
  const env = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const saved = env.map((k) => Deno.env.get(k));
  Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
  calls.length = 0;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    calls.push(url.pathname);
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

    if (url.pathname === '/auth/v1/user') {
      const user = world.tokens[(headers.get('Authorization') ?? '').replace('Bearer ', '')];
      return user ? json(user) : json({ msg: 'invalid JWT' }, 401);
    }
    if (url.pathname === '/rest/v1/rpc/my_access') {
      if (!world.access) return json({ code: 'PGRST202' }, 404);
      // Asked as the caller, never with the service role: the answer depends on the caller's session.
      if (headers.get('apikey') !== 'anon') return json({ message: 'nej' }, 401);
      const a = world.access[(headers.get('Authorization') ?? '').replace('Bearer ', '')];
      return a ? json(a) : json({ message: 'nej' }, 401);
    }
    // PostgREST requires service role
    if (headers.get('apikey') !== 'service') return json({ message: 'nej' }, 401);
    const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '');
    if (url.pathname === '/rest/v1/profiles') {
      const p = world.profiles[eq('id') ?? ''];
      return json(p ? [p] : []);
    }
    if (url.pathname === '/rest/v1/course_instructors') {
      return json(world.links.filter((l) => l.course_id === eq('course_id') && l.user_id === eq('user_id')));
    }
    return json({ message: 'okänd väg' }, 404);
  }) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = origFetch;
    env.forEach((k, i) => (saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)));
  }
}

const world = (): World => ({
  tokens: {
    adm: { id: 'u-admin', email: 'a@x.test' },
    deltagare: { id: 'u-part' },
    instr: { id: 'u-instr' },
    indragen: { id: 'u-revoked' },
    nylig: { id: 'u-nolink' },
    adminOchUtb: { id: 'u-both' },
  },
  profiles: {
    'u-admin': { is_admin: true, is_instructor: false },
    'u-part': { is_admin: false, is_instructor: false },
    'u-instr': { is_admin: false, is_instructor: true },
    'u-revoked': { is_admin: false, is_instructor: false }, // role revoked, link remains
    'u-nolink': { is_admin: false, is_instructor: true },
    'u-both': { is_admin: true, is_instructor: true },
  },
  links: [
    { course_id: COURSE, user_id: 'u-instr' },
    { course_id: COURSE, user_id: 'u-revoked' },
  ],
});

const req = (token?: string, raw?: string) =>
  new Request('https://f.test', {
    method: 'POST',
    headers: raw !== undefined ? { Authorization: raw } : token ? { Authorization: `Bearer ${token}` } : {},
  });

Deno.test('requireAdmin: admin ok', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireAdmin(req('adm')), {
      ok: true, userId: 'u-admin', email: 'a@x.test', isAdmin: true, isInstructor: false,
    });
  });
});

Deno.test('requireAdmin: participants and instructors are forbidden', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireAdmin(req('deltagare')), { ok: false, reason: 'forbidden' });
    assertEquals(await requireAdmin(req('instr')), { ok: false, reason: 'forbidden' });
  });
});

Deno.test('requireAdmin: missing header, wrong scheme and invalid token', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireAdmin(req()), { ok: false, reason: 'no_token' });
    assertEquals(await requireAdmin(req(undefined, 'Basic abc')), { ok: false, reason: 'no_token' });
    assertEquals(await requireAdmin(req('hittepå')), { ok: false, reason: 'invalid_session' });
    assertEquals(calls.filter((c) => c.startsWith('/rest/')).length, 0, 'ingen profilläsning utan giltig session');
  });
});

Deno.test('requireAdmin: user without a profile row is locked out', async () => {
  const w = world();
  w.tokens.spok = { id: 'u-ghost' };
  await withWorld(w, async () => {
    assertEquals(await requireAdmin(req('spok')), { ok: false, reason: 'forbidden' });
  });
});

Deno.test('requireAdmin: error reading the profile fails closed (403, not 200)', async () => {
  await withWorld(world(), async () => {
    const real = globalThis.fetch;
    globalThis.fetch = ((i: Request | URL | string, init?: RequestInit) =>
      String(i).includes('/rest/v1/') ? Promise.reject(new Error('nät')) : real(i, init)) as typeof fetch;
    assertEquals(await requireAdmin(req('adm')), { ok: false, reason: 'forbidden' });
  });
});

Deno.test('the rights in the session decide, not the role in the profile', async () => {
  const w = world();
  w.access = {
    adm: { is_admin: false, is_instructor: false, code_needed: true }, // an authenticator, no code entered
    adminOchUtb: { is_admin: true, is_instructor: true, code_needed: false },
    instr: { is_admin: false, is_instructor: false, code_needed: true },
  };
  await withWorld(w, async () => {
    assertEquals(await requireAdmin(req('adm')), { ok: false, reason: 'forbidden' });
    assertEquals((await requireAdmin(req('adminOchUtb'))).ok, true);
    assertEquals(await requireCourseOwnerOrAdmin(req('instr'), COURSE), { ok: false, reason: 'forbidden' });
    assertEquals(calls.includes('/rest/v1/profiles'), false, 'the profile is not asked when my_access() answers');
  });
});

Deno.test('requireAdmin: my_access() fails ⇒ forbidden, without falling back to the profile', async () => {
  const w = world();
  w.access = {}; // answers 401 for everyone
  await withWorld(w, async () => {
    assertEquals(await requireAdmin(req('adm')), { ok: false, reason: 'forbidden' });
    assertEquals(calls.includes('/rest/v1/profiles'), false);
  });
});

Deno.test('requireAdmin: missing configuration throws (as createClient did)', async () => {
  const saved = Deno.env.get('SUPABASE_URL');
  Deno.env.delete('SUPABASE_URL');
  try {
    await assertRejects(() => requireAdmin(req('adm')));
  } finally {
    if (saved !== undefined) Deno.env.set('SUPABASE_URL', saved);
  }
});

Deno.test('requireCourseOwnerOrAdmin: admin gets all courses without a link lookup', async () => {
  await withWorld(world(), async () => {
    const r = await requireCourseOwnerOrAdmin(req('adm'), OTHER_COURSE);
    assertEquals(r.ok, true);
    assertEquals(calls.includes('/rest/v1/course_instructors'), false);
  });
});

Deno.test('requireCourseOwnerOrAdmin: instructor with a link ok, without a link forbidden', async () => {
  await withWorld(world(), async () => {
    const ok = await requireCourseOwnerOrAdmin(req('instr'), COURSE);
    assertEquals(ok.ok && ok.userId, 'u-instr');
    assertEquals(await requireCourseOwnerOrAdmin(req('instr'), OTHER_COURSE), { ok: false, reason: 'forbidden' });
    // Active role but no link at all
    assertEquals(await requireCourseOwnerOrAdmin(req('nylig'), COURSE), { ok: false, reason: 'forbidden' });
  });
});

Deno.test('requireCourseOwnerOrAdmin: a revoked instructor is denied despite the remaining link', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireCourseOwnerOrAdmin(req('indragen'), COURSE), { ok: false, reason: 'forbidden' });
    // The role alone is not enough either: the link is checked, and the lookup is never made for non-instructors
    assertEquals(calls.includes('/rest/v1/course_instructors'), false);
  });
});

Deno.test('requireCourseOwnerOrAdmin: participant, invalid token, missing token and empty course id', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireCourseOwnerOrAdmin(req('deltagare'), COURSE), { ok: false, reason: 'forbidden' });
    assertEquals(await requireCourseOwnerOrAdmin(req('hittepå'), COURSE), { ok: false, reason: 'invalid_session' });
    assertEquals(await requireCourseOwnerOrAdmin(req(), COURSE), { ok: false, reason: 'no_token' });
    assertEquals(await requireCourseOwnerOrAdmin(req('instr'), ''), { ok: false, reason: 'forbidden' });
  });
});

Deno.test('requireCourseOwnerOrAdmin: course id is not inserted raw into the query', async () => {
  await withWorld(world(), async () => {
    assertEquals(await requireCourseOwnerOrAdmin(req('instr'), `${COURSE}&user_id=neq.x`), { ok: false, reason: 'forbidden' });
  });
});
