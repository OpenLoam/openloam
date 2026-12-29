// Deno test: deno test --allow-env supabase/functions/_shared/discordStructureAuth.test.ts
// Mocks fetch (Auth + PostgREST) just like authz.test.ts.
import { assertEquals } from 'jsr:@std/assert@1';
import { authorizeCourseDiscord } from './discordStructureAuth.ts';

const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const OTHER = 'c0000000-0000-4000-8000-00000000000b';

const tokens: Record<string, string> = {
  adm: 'u-admin', del: 'u-part', utb: 'u-instr', indragen: 'u-revoked',
};
const profiles: Record<string, { is_admin: boolean; is_instructor: boolean }> = {
  'u-admin': { is_admin: true, is_instructor: false },
  'u-part': { is_admin: false, is_instructor: false },
  'u-instr': { is_admin: false, is_instructor: true },
  'u-revoked': { is_admin: false, is_instructor: false }, // revoked, link remains
};
const links = [
  { course_id: COURSE, user_id: 'u-instr' },
  { course_id: COURSE, user_id: 'u-revoked' },
];

async function call(token: string | null, body: unknown) {
  const origFetch = globalThis.fetch;
  const env = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const saved = env.map((k) => Deno.env.get(k));
  Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const json = (b: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(b), { status }));
    if (url.pathname === '/auth/v1/user') {
      const id = tokens[(headers.get('Authorization') ?? '').replace('Bearer ', '')];
      return id ? json({ id }) : json({ msg: 'invalid JWT' }, 401);
    }
    const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '');
    if (url.pathname === '/rest/v1/profiles') return json(profiles[eq('id') ?? ''] ? [profiles[eq('id') ?? '']] : []);
    if (url.pathname === '/rest/v1/course_instructors') {
      return json(links.filter((l) => l.course_id === eq('course_id') && l.user_id === eq('user_id')));
    }
    return json({}, 404);
  }) as typeof fetch;
  try {
    const req = new Request('https://x.test/fn', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return await authorizeCourseDiscord(req);
  } finally {
    globalThis.fetch = origFetch;
    env.forEach((k, i) => (saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)));
  }
}

Deno.test('instructor for own course ⇒ OK', async () => {
  assertEquals(await call('utb', { courseId: COURSE }), { ok: true, courseId: COURSE });
});
Deno.test('instructor for another course ⇒ 403', async () => {
  const r = await call('utb', { courseId: OTHER });
  assertEquals(r.ok === false && r.status, 403);
});
Deno.test('revoked instructor (link remains) ⇒ 403', async () => {
  const r = await call('indragen', { courseId: COURSE });
  assertEquals(r.ok === false && r.status, 403);
});
Deno.test('participant ⇒ 403', async () => {
  const r = await call('del', { courseId: COURSE });
  assertEquals(r.ok === false && r.status, 403);
});
Deno.test('admin ⇒ OK for any course', async () => {
  assertEquals(await call('adm', { courseId: OTHER }), { ok: true, courseId: OTHER });
});
Deno.test('admin without courseId ⇒ 400', async () => {
  const r = await call('adm', {});
  assertEquals(r.ok === false && r.status, 400);
});
Deno.test('instructor without courseId ⇒ 403', async () => {
  const r = await call('utb', 'inte json');
  assertEquals(r.ok === false && r.status, 403);
});
Deno.test('missing/invalid token ⇒ 401', async () => {
  const a = await call(null, { courseId: COURSE });
  const b = await call('fel', { courseId: COURSE });
  assertEquals(a.ok === false && a.status, 401);
  assertEquals(b.ok === false && b.status, 401);
});
