// Deno test: deno test --allow-env supabase/functions/discord-assign-module-role/
// Mocks fetch: Auth, PostgREST and Discord.
import { assertEquals } from 'jsr:@std/assert@1';
import { handleAssignModuleRole } from './handler.ts';

const COURSE = 'c0000000-0000-4000-8000-00000000000a';
const OTHER_COURSE = 'c0000000-0000-4000-8000-00000000000b';
const MOD = 'd0000000-0000-4000-8000-000000000001';
const MOD_OTHER = 'd0000000-0000-4000-8000-000000000002';

const tokens: Record<string, string> = { deltagare: 'u-part', utomstaende: 'u-out', adm: 'u-admin', utb: 'u-instr' };

type Drip = { available_after_days?: number | null; available_from?: string | null };

async function run(
  token: string,
  body: unknown,
  opts: { enrolled?: string[]; drip?: Drip; cohort?: { start_date: string; drip_base: string } | null; instructor?: boolean } = {},
) {
  const enrolled = opts.enrolled ?? ['u-part'];
  const origFetch = globalThis.fetch;
  const env = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'DISCORD_GUILD_ID', 'DISCORD_BOT_TOKEN'];
  const saved = env.map((k) => Deno.env.get(k));
  Deno.env.set('SUPABASE_URL', 'https://x.supabase.test');
  Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service');
  Deno.env.set('DISCORD_GUILD_ID', 'guild1');
  Deno.env.set('DISCORD_BOT_TOKEN', 'bot');
  const discordPuts: string[] = [];
  const upserts: unknown[] = [];
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const res = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    const eq = (k: string) => url.searchParams.get(k)?.replace(/^eq\./, '');
    if (url.host === 'discord.com') {
      if (init?.method === 'PUT') discordPuts.push(url.pathname);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.pathname === '/auth/v1/user') {
      const id = tokens[(new Headers(init?.headers).get('Authorization') ?? '').replace('Bearer ', '')];
      return id ? res({ id }) : res({}, 401);
    }
    switch (url.pathname) {
      case '/rest/v1/profiles': {
        const id = eq('id');
        return res([{ is_admin: id === 'u-admin', is_instructor: id === 'u-instr', discord_user_id: 'disc-1' }]);
      }
      case '/rest/v1/enrollments':
        return res(enrolled.includes(eq('user_id') ?? '') && eq('course_id') === COURSE
          ? [{ id: 'e1', enrolled_at: '2026-06-01T00:00:00Z', cohorts: opts.cohort ?? null }]
          : []);
      case '/rest/v1/course_instructors':
        return res(opts.instructor !== false && eq('user_id') === 'u-instr' && eq('course_id') === COURSE ? [{ course_id: COURSE }] : []);
      case '/rest/v1/modules': {
        const id = eq('id');
        if (id === MOD) return res([{ course_id: COURSE, discord_role_id: 'role1', discord_role_name: 'Modul 1', ...(opts.drip ?? {}) }]);
        if (id === MOD_OTHER) return res([{ course_id: OTHER_COURSE, discord_role_id: 'role2', discord_role_name: 'X' }]);
        return res([]);
      }
      case '/rest/v1/discord_user_roles':
        if (init?.method === 'POST') { upserts.push(JSON.parse(String(init.body))); return res([]); }
        return res([]);
      default:
        return res({ message: 'okänd väg' }, 404);
    }
  }) as typeof fetch;
  try {
    const r = await handleAssignModuleRole(new Request('https://f.test/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
    return { status: r.status, body: await r.json(), discordPuts, upserts };
  } finally {
    globalThis.fetch = origFetch;
    env.forEach((k, i) => (saved[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, saved[i]!)));
  }
}

Deno.test('enrolled participant gets the module role', async () => {
  const r = await run('deltagare', { courseId: COURSE, moduleId: MOD });
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
  assertEquals(r.discordPuts, ['/api/v10/guilds/guild1/members/disc-1/roles/role1']);
  assertEquals(r.upserts.length, 1);
});

Deno.test('not enrolled is denied (403) and no role is given', async () => {
  const r = await run('utomstaende', { courseId: COURSE, moduleId: MOD });
  assertEquals(r.status, 403);
  assertEquals(r.discordPuts.length, 0);
  assertEquals(r.upserts.length, 0);
});

Deno.test('module from another course is denied even for an enrolled user', async () => {
  const r = await run('deltagare', { courseId: COURSE, moduleId: MOD_OTHER });
  assertEquals(r.status, 403);
  assertEquals(r.discordPuts.length, 0);
});

Deno.test('unknown module is denied', async () => {
  const r = await run('deltagare', { courseId: COURSE, moduleId: 'finns-inte' });
  assertEquals(r.status, 403);
});

Deno.test('admin bypasses the enrollment requirement but not the module/course check', async () => {
  const ok = await run('adm', { courseId: COURSE, moduleId: MOD }, { enrolled: [] });
  assertEquals(ok.status, 200);
  assertEquals(ok.body.ok, true);
  const fel = await run('adm', { courseId: COURSE, moduleId: MOD_OTHER }, { enrolled: [] });
  assertEquals(fel.status, 403);
});

Deno.test('invalid token gives 401, missing fields 400', async () => {
  assertEquals((await run('trasig', { courseId: COURSE, moduleId: MOD })).status, 401);
  assertEquals((await run('deltagare', { courseId: COURSE })).status, 400);
});

const FUTURE = new Date(Date.now() + 30 * 86400000).toISOString();
const PAST = new Date(Date.now() - 30 * 86400000).toISOString();

Deno.test('fixed drip in the future: participant is denied with module_locked', async () => {
  const r = await run('deltagare', { courseId: COURSE, moduleId: MOD }, { drip: { available_from: FUTURE } });
  assertEquals(r.status, 403);
  assertEquals(r.body.error, 'module_locked');
  assertEquals(r.discordPuts.length, 0);
  assertEquals(r.upserts.length, 0);
});

Deno.test('fixed drip in the past: participant gets the role', async () => {
  const r = await run('deltagare', { courseId: COURSE, moduleId: MOD }, { drip: { available_from: PAST } });
  assertEquals(r.status, 200);
  assertEquals(r.body.ok, true);
});

Deno.test('relative drip from enrollment: locked until the days have passed', async () => {
  const locked = await run('deltagare', { courseId: COURSE, moduleId: MOD }, {
    drip: { available_after_days: 100000 },
    cohort: { start_date: PAST, drip_base: 'enrolled_at' },
  });
  assertEquals(locked.status, 403);
  assertEquals(locked.body.error, 'module_locked');
  const open = await run('deltagare', { courseId: COURSE, moduleId: MOD }, {
    drip: { available_after_days: 1 },
    cohort: { start_date: FUTURE, drip_base: 'enrolled_at' },
  });
  assertEquals(open.status, 200);
});

Deno.test('relative drip from the cohort start is used (cohort_start)', async () => {
  const locked = await run('deltagare', { courseId: COURSE, moduleId: MOD }, {
    drip: { available_after_days: 7 },
    cohort: { start_date: FUTURE, drip_base: 'cohort_start' },
  });
  assertEquals(locked.status, 403);
  const open = await run('deltagare', { courseId: COURSE, moduleId: MOD }, {
    drip: { available_after_days: 7 },
    cohort: { start_date: PAST, drip_base: 'cohort_start' },
  });
  assertEquals(open.status, 200);
});

Deno.test('admin and the course instructor are exempt from drip', async () => {
  const drip = { available_from: FUTURE };
  assertEquals((await run('adm', { courseId: COURSE, moduleId: MOD }, { enrolled: [], drip })).status, 200);
  assertEquals((await run('utb', { courseId: COURSE, moduleId: MOD }, { enrolled: [], drip })).status, 200);
});
