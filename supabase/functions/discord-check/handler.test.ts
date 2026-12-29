// Deno test: deno test --allow-env supabase/functions/discord-check/
// Mocks fetch: Auth, PostgREST and Discord. No real calls.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { handleDiscordCheck } from './handler.ts';

const GUILD = '900000000000000001';
const BOT = '900000000000000002';
const TOKEN = 'secret-bot-token';
const ROLE = { bot: '900000000000000010', m1: '900000000000000011', m2: '900000000000000012', member: '900000000000000013' };

// All seven required permissions (the invite link's number).
const REQUIRED = '326685953040';

const role = (id: string, name: string, position: number, permissions = '0', managed = false) =>
  ({ id, name, position, permissions, managed });

const everyone = role(GUILD, '@everyone', 0, '1024');
const goodRoles = [
  everyone,
  role(ROLE.bot, 'Bot', 5, REQUIRED, true),
  role(ROLE.m1, 'yoga_modul_1', 2),
  role(ROLE.m2, 'yoga_modul_2', 3),
  role(ROLE.member, 'Member', 4),
  role('900000000000000099', 'Moderator', 9),
];

type Reply = { status?: number; body?: unknown } | 'network' | 'timeout';
interface Opts {
  caller?: 'adm' | 'user' | 'none';
  env?: Record<string, string | undefined>;
  /** Overrides per Discord path (after /api/v10). */
  discord?: Record<string, Reply>;
  /** null = the database call fails. */
  setting?: string | null;
  modules?: unknown[] | null;
  method?: string;
}

const ENV_NAMES = [
  'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID',
  'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_MEMBER_ROLE_ID',
];

async function run(opts: Opts = {}) {
  const env: Record<string, string | undefined> = {
    SUPABASE_URL: 'https://x.supabase.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service',
    DISCORD_BOT_TOKEN: TOKEN, DISCORD_GUILD_ID: GUILD, DISCORD_CLIENT_ID: 'cid', DISCORD_CLIENT_SECRET: 'csecret',
    DISCORD_MEMBER_ROLE_ID: ROLE.member, ...opts.env,
  };
  const saved = ENV_NAMES.map((k) => Deno.env.get(k));
  const setEnv = (k: string, v: string | undefined) => (v === undefined ? Deno.env.delete(k) : Deno.env.set(k, v));
  ENV_NAMES.forEach((k) => setEnv(k, env[k]));

  const replies: Record<string, Reply> = {
    '/users/@me': { body: { id: BOT, username: 'coursebot' } },
    [`/guilds/${GUILD}`]: { body: { id: GUILD, owner_id: '1' } },
    [`/guilds/${GUILD}/members/${BOT}`]: { body: { roles: [ROLE.bot] } },
    [`/guilds/${GUILD}/roles`]: { body: goodRoles },
    ...opts.discord,
  };
  const discordCalls: string[] = [];
  const logs: string[] = [];
  const orig = { fetch: globalThis.fetch, log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const res = (b: unknown, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s }));
    if (url.host === 'discord.com') {
      const path = url.pathname.replace('/api/v10', '');
      discordCalls.push(`${init?.method} ${path}`);
      assert(init?.signal, 'every Discord call has a time limit');
      assertEquals(new Headers(init?.headers).get('Authorization'), `Bot ${TOKEN}`);
      const reply = replies[path];
      if (reply === 'network') return Promise.reject(new TypeError(`could not send Bot ${TOKEN}`));
      if (reply === 'timeout') return Promise.reject(new DOMException('timed out', 'TimeoutError'));
      return reply ? res(reply.body ?? {}, reply.status) : res({ code: 0 }, 404);
    }
    if (url.pathname === '/auth/v1/user') {
      const token = new Headers(init?.headers).get('Authorization')?.replace('Bearer ', '');
      return token === 'adm' || token === 'user' ? res({ id: token }) : res({}, 401);
    }
    if (url.pathname === '/rest/v1/profiles') return res([{ is_admin: url.searchParams.get('id') === 'eq.adm', is_instructor: true }]);
    if (url.pathname === '/rest/v1/admin_settings') {
      if (opts.setting === null) return res({}, 500);
      return res(opts.setting === undefined ? [] : [{ value: opts.setting }]);
    }
    if (url.pathname === '/rest/v1/modules') {
      if (opts.modules === null) return res({}, 500);
      return res(opts.modules ?? [
        { discord_role_id: ROLE.m1, discord_role_name: 'yoga_modul_1' },
        { discord_role_id: ROLE.m2, discord_role_name: 'yoga_modul_2' },
      ]);
    }
    return res({}, 404);
  }) as typeof fetch;

  try {
    const caller = opts.caller ?? 'adm';
    const method = opts.method ?? 'POST';
    const r = await handleDiscordCheck(new Request('https://f.test/', {
      method,
      headers: caller === 'none' ? {} : { Authorization: `Bearer ${caller}` },
      body: method === 'POST' ? '{}' : undefined,
    }));
    const text = await r.text();
    // Never in the answer or the logs, whatever happened.
    for (const secret of [TOKEN, 'csecret', 'service']) {
      assert(!text.includes(secret), 'secret in the answer');
      assert(!logs.join('\n').includes(secret), 'secret in the logs');
    }
    return { status: r.status, body: text.startsWith('{') ? JSON.parse(text) : text, discordCalls, cors: r.headers.get('Access-Control-Allow-Origin') };
  } finally {
    globalThis.fetch = orig.fetch;
    console.log = orig.log; console.warn = orig.warn; console.error = orig.error;
    ENV_NAMES.forEach((k, i) => setEnv(k, saved[i]));
  }
}

const ALL_GREEN = {
  token_ok: true, bot_name: 'coursebot', server_id: 'ok', server_id_source: 'secret', in_guild: true, missing_permissions: [], role_below: [],
  unusable_roles: [], roles_checked: 3, member_role_configured: true, oauth_configured: true, incomplete: null,
};

const rolesReply = (roles: unknown[]) => ({ [`/guilds/${GUILD}/roles`]: { body: roles } });
const withBotRole = (over: Partial<ReturnType<typeof role>>) =>
  rolesReply(goodRoles.map((r) => (r.id === ROLE.bot ? { ...r, ...over } : r)));

Deno.test('all green, and only read-only calls to Discord', async () => {
  const r = await run();
  assertEquals(r.status, 200);
  assertEquals(r.body, ALL_GREEN);
  assertEquals(r.cors, '*');
  assertEquals(r.discordCalls.length, 4);
  assert(r.discordCalls.every((c) => c.startsWith('GET ')));
});

Deno.test('preflight answers without a session, other methods are refused', async () => {
  assertEquals((await run({ method: 'OPTIONS', caller: 'none' })).status, 200);
  assertEquals((await run({ method: 'GET' })).status, 405);
});

Deno.test('admin only: no session 401, instructor/participant 403, and Discord is not called', async () => {
  for (const [caller, status] of [['none', 401], ['user', 403]] as const) {
    const r = await run({ caller });
    assertEquals(r.status, status);
    assertEquals(r.discordCalls, []);
  }
});

Deno.test('no bot token: 503 integration_not_configured, but only for an admin', async () => {
  const env = { DISCORD_BOT_TOKEN: undefined };
  const r = await run({ env });
  assertEquals(r.status, 503);
  assertEquals(r.body, { error: 'integration_not_configured', integration: 'discord' });
  assertEquals(r.cors, '*');
  assertEquals((await run({ env, caller: 'user' })).status, 403);
});

Deno.test('invalid token', async () => {
  const r = await run({ discord: { '/users/@me': { status: 401, body: { message: '401: Unauthorized', code: 0 } } } });
  assertEquals(r.status, 200);
  assertEquals(r.body.token_ok, false);
  assertEquals(r.body.in_guild, null);
  assertEquals(r.body.missing_permissions, null);
  assertEquals(r.body.incomplete, null);
  assertEquals(r.discordCalls.length, 1);
});

Deno.test('a token with a line break is a broken token, not a network error', async () => {
  const r = await run({ env: { DISCORD_BOT_TOKEN: 'abc\ndef' } });
  assertEquals(r.body.token_ok, false);
  assertEquals(r.discordCalls, []);
});

Deno.test('server ID: missing, invalid or unreadable are three different answers', async () => {
  const env = { DISCORD_GUILD_ID: undefined };
  const missing = await run({ env });
  assertEquals([missing.status, missing.body.token_ok, missing.body.server_id, missing.body.in_guild], [200, true, 'missing', null]);
  for (const setting of ['abc', '../users/1', `${GUILD} `]) {
    const r = await run({ env, setting });
    assertEquals(r.body.server_id, 'invalid');
    assertEquals(r.discordCalls, ['GET /users/@me']);
  }
  const unread = await run({ env, setting: null });
  assertEquals([unread.body.server_id, unread.body.server_id_source, unread.body.incomplete], [null, null, 'database']);
  assertEquals((await run({ env, setting: GUILD })).body, { ...ALL_GREEN, server_id_source: 'setting' });
});

Deno.test('the secret wins over the setting', async () => {
  assertEquals((await run({ setting: 'abc' })).body.server_id, 'ok');
});

Deno.test('server_id_source says where a wrong or missing server ID comes from', async () => {
  const pick = (b: Record<string, unknown>) => [b.server_id, b.server_id_source];
  // A correct setting does not help when the secret is wrong.
  assertEquals(pick((await run({ env: { DISCORD_GUILD_ID: 'abc' }, setting: GUILD })).body), ['invalid', 'secret']);
  assertEquals(pick((await run({ env: { DISCORD_GUILD_ID: undefined }, setting: 'abc' })).body), ['invalid', 'setting']);
  assertEquals(pick((await run({ env: { DISCORD_GUILD_ID: undefined } })).body), ['missing', null]);
  const outside = await run({ discord: { [`/guilds/${GUILD}`]: { status: 404, body: { code: 10004 } } } });
  assertEquals([outside.body.in_guild, outside.body.server_id_source], [false, 'secret']);
});

Deno.test('bot not in the server', async () => {
  for (const reply of [{ status: 404, body: { code: 10004 } }, { status: 403, body: { code: 50001 } }]) {
    const r = await run({ discord: { [`/guilds/${GUILD}`]: reply } });
    assertEquals([r.body.token_ok, r.body.in_guild, r.body.missing_permissions, r.body.incomplete], [true, false, null, null]);
  }
});

Deno.test('missing permissions are named, also those above 32 bits', async () => {
  // Everything except Manage Roles (2^28) and Send Messages in Threads (2^38).
  const r = await run({ discord: withBotRole({ permissions: String(326685953040 - 268435456 - 274877906944) }) });
  assertEquals(r.body.missing_permissions, ['Manage Roles', 'Send Messages in Threads']);
  assertEquals(r.body.in_guild, true);
});

Deno.test('permissions are combined from @everyone and all the bot\'s roles, but not from other roles', async () => {
  const extra = role('900000000000000050', 'Extra', 1, '274877906944');
  const roles = [
    { ...everyone, permissions: '3072' },
    role(ROLE.bot, 'Bot', 5, String(16 + 268435456 + 34359738368 + 17179869184), true),
    extra, ...goodRoles.slice(2),
  ];
  const member = `/guilds/${GUILD}/members/${BOT}`;
  assertEquals((await run({ discord: { ...rolesReply(roles), [member]: { body: { roles: [ROLE.bot, extra.id] } } } })).body.missing_permissions, []);
  assertEquals((await run({ discord: rolesReply(roles) })).body.missing_permissions, ['Send Messages in Threads']);
});

Deno.test('permission strings above 2^53 are read exactly', async () => {
  // Every bit up to 2^52 plus 2^60, without Administrator and with/without Send Messages in Threads (2^38).
  // As a Number the low bits (Manage Channels is 2^4) are rounded away, and `&` would drop everything above 2^31.
  const all = (BigInt(2) ** BigInt(53)) - BigInt(1) + BigInt(2) ** BigInt(60);
  const without = all - BigInt(2) ** BigInt(38) - BigInt(8);
  assertEquals((await run({ discord: withBotRole({ permissions: String(without) }) })).body.missing_permissions, ['Send Messages in Threads']);
  assertEquals((await run({ discord: withBotRole({ permissions: String(all - BigInt(8)) }) })).body.missing_permissions, []);
});

Deno.test('Administrator gives all permissions but does not lift the role order', async () => {
  const r = await run({ discord: withBotRole({ permissions: '8', position: 3 }) });
  assertEquals(r.body.missing_permissions, []);
  assertEquals(r.body.role_below, ['Member']);
});

Deno.test('a bot that owns the server has everything', async () => {
  const r = await run({ discord: { ...withBotRole({ permissions: '0', position: 1 }), [`/guilds/${GUILD}`]: { body: { id: GUILD, owner_id: BOT } } } });
  assertEquals([r.body.missing_permissions, r.body.role_below], [[], []]);
});

Deno.test('role too low: only the roles the platform hands out are named, not the moderator role', async () => {
  const r = await run({ discord: withBotRole({ position: 1 }) });
  assertEquals(r.body.role_below, ['yoga_modul_1', 'yoga_modul_2', 'Member']);
  assertEquals(r.body.missing_permissions, []);
});

Deno.test('same position: the lower id is higher', async () => {
  // The bot's id is lower than all three.
  assertEquals((await run({ discord: withBotRole({ position: 4 }) })).body.role_below, []);
  // An older member role at the same position is above the bot.
  const older = '90000000000000009';
  const r = await run({
    env: { DISCORD_MEMBER_ROLE_ID: older },
    discord: rolesReply([...goodRoles, role(older, 'Old member', 5)]),
  });
  assertEquals(r.body.role_below, ['Old member']);
});

Deno.test('a bot without roles of its own cannot hand out anything', async () => {
  const r = await run({ discord: { [`/guilds/${GUILD}/members/${BOT}`]: { body: { roles: [] } } } });
  assertEquals(r.body.role_below.length, 3);
  assertEquals(r.body.missing_permissions.includes('Manage Roles'), true);
});

Deno.test('deleted roles and roles owned by an integration are not reported as fine', async () => {
  const roles = goodRoles.filter((r) => r.id !== ROLE.m1).map((r) => (r.id === ROLE.member ? { ...r, managed: true } : r));
  const r = await run({ discord: rolesReply(roles) });
  assertEquals(r.body.unusable_roles, ['yoga_modul_1', 'Member']);
  assertEquals(r.body.role_below, []);
});

Deno.test('no roles yet and no member role: says so instead of a plain OK', async () => {
  const r = await run({ modules: [], env: { DISCORD_MEMBER_ROLE_ID: undefined } });
  assertEquals([r.body.roles_checked, r.body.member_role_configured], [0, false]);
});

Deno.test('oauth_configured needs both values', async () => {
  assertEquals((await run({ env: { DISCORD_CLIENT_SECRET: undefined } })).body.oauth_configured, false);
  assertEquals((await run({ env: { DISCORD_CLIENT_ID: undefined } })).body.oauth_configured, false);
});

Deno.test('Discord down or rate limited on the first call: nothing is claimed', async () => {
  const cases: [Reply, string][] = [
    ['network', 'discord_unavailable'], ['timeout', 'discord_unavailable'], [{ status: 503 }, 'discord_unavailable'],
    [{ status: 429, body: { retry_after: 3 } }, 'rate_limited'], [{ status: 403 }, 'discord_unavailable'],
  ];
  for (const [reply, reason] of cases) {
    const { status, body } = await run({ discord: { '/users/@me': reply } });
    assertEquals(status, 200);
    assertEquals([body.token_ok, body.in_guild, body.missing_permissions, body.role_below], [null, null, null, null]);
    assertEquals(body.incomplete, reason);
    assertEquals(body.oauth_configured, true);
  }
});

Deno.test('Discord down later on: what is known stays, the rest is open', async () => {
  // A bare 404 without Discord's code is not proof that the bot is outside the server.
  for (const reply of [{ status: 500 }, { status: 404 }, 'timeout'] as Reply[]) {
    const { body } = await run({ discord: { [`/guilds/${GUILD}`]: reply } });
    assertEquals([body.token_ok, body.in_guild, body.incomplete], [true, null, 'discord_unavailable']);
  }
  for (const path of [`/guilds/${GUILD}/roles`, `/guilds/${GUILD}/members/${BOT}`]) {
    const { body } = await run({ discord: { [path]: { status: 429 } } });
    assertEquals([body.in_guild, body.missing_permissions, body.role_below, body.incomplete], [true, null, null, 'rate_limited']);
  }
  const odd = await run({ discord: rolesReply([{ id: GUILD, position: 0, permissions: 'x' }]) });
  assertEquals([odd.body.missing_permissions, odd.body.incomplete], [null, 'discord_unavailable']);
});

Deno.test('the course roles cannot be read: permissions are shown, the role order is open', async () => {
  const { body } = await run({ modules: null });
  assertEquals([body.missing_permissions, body.role_below, body.roles_checked, body.incomplete], [[], null, null, 'database']);
});
