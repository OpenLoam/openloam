// Deno test: deno test --allow-env supabase/functions/stripe-connect/
import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { type ConnectionRow, type ConnectStore, type Deps, handleRequest } from './handler.ts';
import type { PlatformConfig, PlatformRequest, PlatformResult } from '../_shared/platformClient.ts';
import { sha256Hex } from '../_shared/platformSignature.ts';
import { signStateWith, verifyStatePayload } from '../_shared/signedState.ts';

const SECRET = 'platform-secret-for-tests';
const ADMIN = 'a0000000-0000-4000-8000-000000000001';
const SITE = 'https://example.org';
const CONFIG: PlatformConfig = { url: 'https://platform.example', installationId: 'inst_1', secrets: [SECRET] };
const T0 = new Date('2026-12-10T10:00:00Z');

class MemStore implements ConnectStore {
  row: ConnectionRow & { pendingHash: string | null; pendingExpires: Date | null; connectedBy: string | null } = {
    status: 'disconnected', account_id: null, livemode: null, active: false, connected_at: null,
    pendingHash: null, pendingExpires: null, connectedBy: null,
  };
  admins = new Set([ADMIN]);
  getRow() { return Promise.resolve({ ...this.row }); }
  setPending(h: string, e: Date) { this.row.pendingHash = h; this.row.pendingExpires = e; return Promise.resolve(true); }
  clearPending() { this.row.pendingHash = null; this.row.pendingExpires = null; return Promise.resolve(); }
  consumePending(h: string, now: Date) {
    const ok = this.row.pendingHash === h && !!this.row.pendingExpires && this.row.pendingExpires > now;
    if (ok) { this.row.pendingHash = null; this.row.pendingExpires = null; }
    return Promise.resolve(ok);
  }
  saveConnection(v: { accountId: string; livemode: boolean; userId: string; now: Date }) {
    Object.assign(this.row, { status: 'connected', account_id: v.accountId, livemode: v.livemode, active: false, connectedBy: v.userId });
    return Promise.resolve(true);
  }
  setActive(a: boolean) {
    if (a && this.row.status !== 'connected') return Promise.resolve(false);
    this.row.active = a; return Promise.resolve(true);
  }
  clearConnection() {
    Object.assign(this.row, { status: 'disconnected', account_id: null, livemode: null, active: false });
    return Promise.resolve(true);
  }
  isAdmin(id: string) { return Promise.resolve(this.admins.has(id)); }
}

interface Call { req: PlatformRequest }

/** Replaces the platform call; the response is untyped because each test chooses its shape. */
function asPlatform(fn: (req: PlatformRequest) => PlatformResult<unknown>): Deps['platform'] {
  return ((_c: PlatformConfig, req: PlatformRequest) => Promise.resolve(fn(req))) as Deps['platform'];
}

function setup(opts: {
  admin?: 'ok' | 'forbidden' | 'no_token' | 'invalid_session';
  config?: PlatformConfig | null;
  reply?: (req: PlatformRequest) => PlatformResult<unknown>;
} = {}) {
  const store = new MemStore();
  const calls: Call[] = [];
  let authCalls = 0;
  const deps: Deps = {
    requireAdmin: () => {
      authCalls++;
      const a = opts.admin ?? 'ok';
      return Promise.resolve(a === 'ok'
        ? { ok: true, userId: ADMIN, email: null, isAdmin: true, isInstructor: false }
        : { ok: false, reason: a });
    },
    platformConfig: opts.config === undefined ? CONFIG : opts.config,
    platform: asPlatform((req) => {
      calls.push({ req });
      return opts.reply ? opts.reply(req) : { ok: true, status: 200, data: {} };
    }),
    store,
    getSiteUrl: () => Promise.resolve(SITE + '/'),
    returnUrl: 'https://proj.supabase.co/functions/v1/stripe-connect',
    now: () => T0,
  };
  return { store, calls, deps, authCalls: () => authCalls };
}

const post = (body: unknown) =>
  new Request('https://proj.supabase.co/functions/v1/stripe-connect', {
    method: 'POST', headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
const get = (qs: string) => new Request('https://proj.supabase.co/functions/v1/stripe-connect?' + qs);

async function startFlow(mode: 'live' | 'test', s = setup()) {
  s.deps.platform = asPlatform((req) => {
    s.calls.push({ req });
    return { ok: true, status: 200, data: { authorize_url: 'https://connect.stripe.com/oauth/authorize?x=1' } };
  });
  const res = await handleRequest(post({ action: 'start', mode }), s.deps);
  const state = (s.calls[0].req.body as { state: string }).state;
  return { s, res, state };
}

function completeReply(account: unknown, livemode: unknown) {
  return (req: PlatformRequest): PlatformResult<unknown> =>
    req.path === '/v1/connect/complete'
      ? { ok: true, status: 200, data: { account_id: account, livemode, scope: 'read_write' } }
      : { ok: true, status: 200, data: {} };
}

async function finish(s: ReturnType<typeof setup>, state: string, extra = 'code=once') {
  return await handleRequest(get(`state=${encodeURIComponent(state)}&${extra}`), s.deps);
}

const loc = (r: Response) => r.headers.get('Location') ?? '';

// ── authorization ────────────────────────────────────────────────────

Deno.test('all POST actions require admin: no token ⇒ 401, not admin ⇒ 403, no side effect', async () => {
  for (const action of ['start', 'status', 'activate', 'deactivate', 'disconnect']) {
    for (const [admin, status] of [['no_token', 401], ['invalid_session', 401], ['forbidden', 403]] as const) {
      const s = setup({ admin });
      const res = await handleRequest(post({ action, mode: 'live' }), s.deps);
      assertEquals(res.status, status, `${action}/${admin}`);
      assertEquals(s.calls.length, 0);
      assertEquals(s.store.row.pendingHash, null);
    }
  }
});

Deno.test('not configured ⇒ 503 integration_not_configured (after the admin check), GET likewise', async () => {
  for (const action of ['start', 'activate', 'deactivate', 'disconnect']) {
    const s = setup({ config: null });
    const res = await handleRequest(post({ action, mode: 'live' }), s.deps);
    assertEquals(res.status, 503);
    assertEquals(await res.json(), { error: 'integration_not_configured', integration: 'stripe_platform' });
  }
  // an anonymous caller must not learn whether the platform is configured
  assertEquals((await handleRequest(post({ action: 'start', mode: 'live' }), setup({ config: null, admin: 'no_token' }).deps)).status, 401);
  const g = await handleRequest(get('state=a&code=b'), setup({ config: null }).deps);
  assertEquals(g.status, 503);
});

Deno.test('status without a platform: 200 platformConfigured false', async () => {
  const res = await handleRequest(post({ action: 'status' }), setup({ config: null }).deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { platformConfigured: false });
});

Deno.test('unknown method ⇒ 405, unknown action ⇒ 400, OPTIONS ok', async () => {
  const s = setup();
  assertEquals((await handleRequest(new Request('https://x.test', { method: 'DELETE' }), s.deps)).status, 405);
  assertEquals((await handleRequest(post({ action: 'nope' }), s.deps)).status, 400);
  assertEquals((await handleRequest(new Request('https://x.test', { method: 'OPTIONS' }), s.deps)).status, 200);
});

// ── start ────────────────────────────────

Deno.test('start: signed state with mode, hash saved, the platform gets state + return_url + mode', async () => {
  const { s, res, state } = await startFlow('test');
  assertEquals(res.status, 200);
  assertEquals((await res.json()).authorize_url, 'https://connect.stripe.com/oauth/authorize?x=1');
  const req = s.calls[0].req;
  assertEquals([req.method, req.path], ['POST', '/v1/connect/start']);
  const b = req.body as { return_url: string; mode: string };
  assertEquals(b.return_url, 'https://proj.supabase.co/functions/v1/stripe-connect');
  assertEquals(b.mode, 'test');
  const p = await verifyStatePayload(SECRET, state);
  assertEquals(p?.u, ADMIN);
  assertEquals(p?.m, 'test');
  assertEquals(s.store.row.pendingHash, await sha256Hex(p!.n));
  assertEquals(s.store.row.pendingExpires, new Date(T0.getTime() + 600_000));
});

Deno.test('start: invalid mode ⇒ 400; already connected ⇒ 409; a new start replaces the old pending', async () => {
  const s = setup();
  assertEquals((await handleRequest(post({ action: 'start', mode: 'prod' }), s.deps)).status, 400);
  assertEquals((await handleRequest(post({ action: 'start' }), s.deps)).status, 400);
  s.store.row.status = 'connected';
  assertEquals((await handleRequest(post({ action: 'start', mode: 'live' }), s.deps)).status, 409);

  const one = await startFlow('live');
  const first = one.s.store.row.pendingHash;
  await handleRequest(post({ action: 'start', mode: 'live' }), one.s.deps);
  assertEquals(one.s.store.row.pendingHash !== first, true);
  assertEquals(await finish(one.s, one.state).then(loc), `${SITE}/admin?tab=betalningar&stripe=expired`);
});

Deno.test('start: platform down ⇒ 502 and pending is cleared; https requirement on authorize_url', async () => {
  const s = setup({ reply: () => ({ ok: false, code: 'platform_unavailable' }) });
  const res = await handleRequest(post({ action: 'start', mode: 'live' }), s.deps);
  assertEquals(res.status, 502);
  assertEquals(s.store.row.pendingHash, null);

  for (const bad of ['http://evil.test/x', 'javascript:alert(1)', 'https://u:p@evil.test/', 42, undefined]) {
    const t = setup({ reply: () => ({ ok: true, status: 200, data: { authorize_url: bad } }) });
    const r = await handleRequest(post({ action: 'start', mode: 'live' }), t.deps);
    assertEquals(r.status, 502);
    assertEquals(t.store.row.pendingHash, null);
  }
});

// ── return ────────────────────────────────

Deno.test('return: successful connection saves the account, active=false, redirect to siteUrl without ids', async () => {
  const { s, state } = await startFlow('live');
  s.deps.platform = asPlatform((req) => {
    s.calls.push({ req });
    return completeReply('acct_1AbC', true)(req);
  });
  const res = await finish(s, state);
  assertEquals(res.status, 302);
  assertEquals(loc(res), `${SITE}/admin?tab=betalningar&stripe=connected`);
  assertEquals(loc(res).includes('acct_'), false);
  assertEquals(s.store.row.status, 'connected');
  assertEquals(s.store.row.account_id, 'acct_1AbC');
  assertEquals(s.store.row.livemode, true);
  assertEquals(s.store.row.active, false);
  assertEquals(s.store.row.connectedBy, ADMIN);
  assertEquals(s.store.row.pendingHash, null);
  const complete = s.calls.at(-1)!.req;
  assertEquals(complete.path, '/v1/connect/complete');
  assertEquals(complete.body, { code: 'once' });
});

Deno.test('return: state is single-use (second call ⇒ expired, no new platform call)', async () => {
  const { s, state } = await startFlow('test');
  s.deps.platform = asPlatform((req) => {
    s.calls.push({ req });
    return completeReply('acct_X1', false)(req);
  });
  assertEquals(loc(await finish(s, state)).endsWith('stripe=connected'), true);
  const n = s.calls.length;
  assertEquals(loc(await finish(s, state)).endsWith('stripe=expired'), true);
  assertEquals(s.calls.length, n);
});

Deno.test('return: expired state ⇒ expired (both signature and saved time)', async () => {
  const stale = await signStateWith(SECRET, ADMIN, { m: 'live' }, -1);
  const s = setup();
  assertEquals(loc(await finish(s, stale)).endsWith('stripe=expired'), true);

  // the signature is valid but the saved time has expired
  const { s: s2, state } = await startFlow('live');
  s2.deps.now = () => new Date(T0.getTime() + 601_000);
  assertEquals(loc(await finish(s2, state)).endsWith('stripe=expired'), true);
  assertEquals(s2.store.row.status, 'disconnected');
});

Deno.test('return: wrong signature, missing pending, changed mode and garbage ⇒ expired/error, no connection', async () => {
  const s = setup();
  const forged = await signStateWith('annan-hemlighet', ADMIN, { m: 'live' });
  assertEquals(loc(await finish(s, forged)).endsWith('stripe=expired'), true);
  // correctly signed but no ongoing connection (never started)
  const unsolicited = await signStateWith(SECRET, ADMIN, { m: 'live' });
  assertEquals(loc(await finish(s, unsolicited)).endsWith('stripe=expired'), true);
  // mode missing in state
  const noMode = await signStateWith(SECRET, ADMIN, {});
  assertEquals(loc(await finish(s, noMode)).endsWith('stripe=expired'), true);
  assertEquals(loc(await handleRequest(get('code=x'), s.deps)).endsWith('stripe=error'), true);
  assertEquals(loc(await finish(s, 'skräp')).endsWith('stripe=expired'), true);
  assertEquals(s.calls.length, 0);
  assertEquals(s.store.row.status, 'disconnected');
});

Deno.test('return: wrong livemode against the chosen mode is rejected', async () => {
  for (const [mode, live] of [['live', false], ['test', true]] as const) {
    const { s, state } = await startFlow(mode);
    s.deps.platform = asPlatform((req) => {
      s.calls.push({ req });
      return completeReply('acct_OK1', live)(req);
  });
    assertEquals(loc(await finish(s, state)).endsWith('stripe=error'), true, mode);
    assertEquals(s.store.row.status, 'disconnected');
  }
});

Deno.test('return: invalid acct_ id or livemode that is not a boolean is rejected', async () => {
  const bad: [unknown, unknown][] = [
    ['acct_', true], ['acct_a b', true], ['acct_a-b', true], ['cus_123', true], ['ACCT_1', true],
    ['acct_1; drop', true], [123, true], [undefined, true], ['acct_1', 'true'], ['acct_1', undefined],
  ];
  for (const [account, live] of bad) {
    const { s, state } = await startFlow('live');
    s.deps.platform = asPlatform((req) => {
      s.calls.push({ req });
      return completeReply(account, live)(req);
  });
    assertEquals(loc(await finish(s, state)).endsWith('stripe=error'), true, String(account));
    assertEquals(s.store.row.status, 'disconnected');
    assertEquals(s.store.row.account_id, null);
  }
});

Deno.test('return: the user cancels ⇒ cancelled and state is consumed; platform error ⇒ error', async () => {
  const { s, state } = await startFlow('live');
  const n = s.calls.length;
  const res = await handleRequest(get(`state=${encodeURIComponent(state)}&error=access_denied`), s.deps);
  assertEquals(loc(res).endsWith('stripe=cancelled'), true);
  assertEquals(s.calls.length, n);
  assertEquals(s.store.row.pendingHash, null);

  const t = await startFlow('live');
  t.s.deps.platform = asPlatform(() => ({ ok: false, code: 'invalid_code', status: 400 }));
  assertEquals(loc(await finish(t.s, t.state)).endsWith('stripe=error'), true);
  assertEquals(t.s.store.row.status, 'disconnected');
});

Deno.test('return: a starter who is no longer admin is denied', async () => {
  const { s, state } = await startFlow('live');
  s.store.admins.clear();
  const n = s.calls.length;
  assertEquals(loc(await finish(s, state)).endsWith('stripe=error'), true);
  assertEquals(s.calls.length, n);
});

Deno.test('return: the redirect always goes to siteUrl, regardless of parameters in the request', async () => {
  const { s, state } = await startFlow('live');
  const res = await handleRequest(
    get(`state=${encodeURIComponent(state)}&error=x&redirect=https://evil.test&return_url=https://evil.test&next=//evil.test`),
    s.deps,
  );
  assertEquals(res.status, 302);
  assertEquals(loc(res).startsWith(`${SITE}/admin?tab=betalningar&stripe=`), true);
  assertEquals(loc(res).includes('evil'), false);
});

Deno.test('return: rotation, state signed with _NEXT is accepted', async () => {
  const s = setup({ config: { ...CONFIG, secrets: ['ny', SECRET] } });
  s.store.row.pendingHash = null;
  const state = await signStateWith(SECRET, ADMIN, { m: 'live' });
  const p = await verifyStatePayload(SECRET, state);
  await s.store.setPending(await sha256Hex(p!.n), new Date(T0.getTime() + 1000));
  s.deps.platform = asPlatform(() => ({ ok: true, status: 200, data: { account_id: 'acct_R1', livemode: true } }));
  assertStringIncludes(loc(await finish(s, state)), 'stripe=connected');
});

// ── status, activate, disconnect ───────────────────────────────────────────

Deno.test('status: state + platform name; a platform error does not stop the response', async () => {
  const s = setup({
    reply: (r) => r.path === '/v1/ping'
      ? { ok: true, status: 200, data: { platform_name: 'Plattformen', application_fee: '1 %' } }
      : { ok: true, status: 200, data: { charges_enabled: true } },
  });
  s.store.row.status = 'connected'; s.store.row.account_id = 'acct_S1'; s.store.row.livemode = false;
  const body = await (await handleRequest(post({ action: 'status' }), s.deps)).json();
  assertEquals(body.platformConfigured, true);
  assertEquals(body.status, 'connected');
  assertEquals(body.accountId, 'acct_S1');
  assertEquals(body.platformName, 'Plattformen');
  assertEquals(body.chargesEnabled, true);
  assertEquals(body.active, false);

  const down = setup({ reply: () => ({ ok: false, code: 'platform_unavailable' }) });
  const b2 = await (await handleRequest(post({ action: 'status' }), down.deps)).json();
  assertEquals(b2.status, 'disconnected');
  assertEquals(b2.platformReachable, false);
});

Deno.test('activate requires a connected account; deactivate turns off', async () => {
  const s = setup();
  assertEquals((await handleRequest(post({ action: 'activate' }), s.deps)).status, 409);
  s.store.row.status = 'connected';
  assertEquals((await handleRequest(post({ action: 'activate' }), s.deps)).status, 200);
  assertEquals(s.store.row.active, true);
  assertEquals((await handleRequest(post({ action: 'deactivate' }), s.deps)).status, 200);
  assertEquals(s.store.row.active, false);
});

Deno.test('disconnect: the platform is called with the account, the row is cleared; error ⇒ 502 unless force', async () => {
  const s = setup();
  Object.assign(s.store.row, { status: 'connected', account_id: 'acct_D1', livemode: true, active: true });
  assertEquals((await handleRequest(post({ action: 'disconnect' }), s.deps)).status, 200);
  assertEquals(s.calls[0].req.path, '/v1/connect/disconnect');
  assertEquals(s.calls[0].req.body, { account_id: 'acct_D1' });
  assertEquals([s.store.row.status, s.store.row.account_id, s.store.row.active], ['disconnected', null, false]);

  const f = setup({ reply: () => ({ ok: false, code: 'platform_unavailable' }) });
  Object.assign(f.store.row, { status: 'connected', account_id: 'acct_D2', livemode: true });
  assertEquals((await handleRequest(post({ action: 'disconnect' }), f.deps)).status, 502);
  assertEquals(f.store.row.status, 'connected');
  assertEquals((await handleRequest(post({ action: 'disconnect', force: true }), f.deps)).status, 200);
  assertEquals(f.store.row.status, 'disconnected');
});
