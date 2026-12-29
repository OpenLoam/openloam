// Stripe Connect stage 4: OAuth connection to the platform.
// All logic is here with injected dependencies (database, platform call, authorization) so that it can be tested without a network; index.ts wires in
// the real ones.
//
//   POST { action: 'start', mode: 'live' | 'test' }  (admin) → { authorize_url }
//   POST { action: 'status' }                          (admin) → state
//   POST { action: 'activate' | 'deactivate' }         (admin)
//   POST { action: 'disconnect', force?: boolean }     (admin)
//   GET  ?state=…&code=… | ?state=…&error=…            (the platform redirect) → 302 to <siteUrl>/admin?…

import { sha256Hex } from '../_shared/platformSignature.ts';
import type { PlatformConfig, PlatformRequest, PlatformResult } from '../_shared/platformClient.ts';
import { notConfiguredBody } from '../_shared/integration.ts';
import { signStateWith, verifyStatePayload } from '../_shared/signedState.ts';
import type { AuthzResult } from '../_shared/authz.ts';

export const STATE_TTL_SEC = 600;
const ACCOUNT_ID_RE = /^acct_[A-Za-z0-9]+$/;

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export interface ConnectionRow {
  status: 'disconnected' | 'connected';
  account_id: string | null;
  livemode: boolean | null;
  active: boolean;
  connected_at: string | null;
}

/** Database access to the single-row table `stripe_connection` (only service_role writes). */
export interface ConnectStore {
  getRow(): Promise<ConnectionRow | null>;
  /** Replaces any old pending connection. */
  setPending(hash: string, expiresAt: Date): Promise<boolean>;
  clearPending(): Promise<void>;
  /** Single-use: true only for the one who cleared the row (conditional UPDATE … RETURNING). */
  consumePending(hash: string, now: Date): Promise<boolean>;
  saveConnection(v: { accountId: string; livemode: boolean; userId: string; now: Date }): Promise<boolean>;
  /** Only for a connected row; false otherwise. */
  setActive(active: boolean): Promise<boolean>;
  clearConnection(): Promise<boolean>;
  isAdmin(userId: string): Promise<boolean>;
}

export interface Deps {
  requireAdmin: (req: Request) => Promise<AuthzResult>;
  /** Null = platform not configured. */
  platformConfig: PlatformConfig | null;
  platform: <T>(config: PlatformConfig, req: PlatformRequest) => Promise<PlatformResult<T>>;
  store: ConnectStore;
  /** The site's address (admin_settings.site_url / SITE_URL); throws if it is missing. */
  getSiteUrl: () => Promise<string>;
  /** `<SUPABASE_URL>/functions/v1/stripe-connect` */
  returnUrl: string;
  now?: () => Date;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** `https://…` without credentials; otherwise null. */
function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u.toString() : null;
  } catch {
    return null;
  }
}

function platformFailure(code: string, status?: number): Response {
  // Platform down ⇒ 502; rejected request ⇒ the same code on to the admin.
  return json({ error: code }, code === 'platform_unavailable' ? 502 : status && status < 500 ? 409 : 502);
}

export async function handleRequest(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    if (req.method === 'GET') return await handleReturn(req, deps);
    if (req.method === 'POST') return await handlePost(req, deps);
    return json({ error: 'Method not allowed' }, 405);
  } catch (err) {
    console.error('stripe-connect error:', err instanceof Error ? err.message : 'okänt fel');
    return json({ error: 'Internt fel', code: 'internal_error' }, 500);
  }
}

// ── POST actions (admin) ─────────────────────────────

async function handlePost(req: Request, deps: Deps): Promise<Response> {
  // Authorization before everything else, so that an anonymous POST cannot see whether the platform is configured.
  // (The GET return responds 503 without a platform per plan 3.7 and thus only reveals that it is missing.)
  const auth = await deps.requireAdmin(req);
  if (!auth.ok) {
    return auth.reason === 'forbidden' ? json({ error: 'Forbidden' }, 403) : json({ error: 'Unauthorized' }, 401);
  }

  const body = await req.json().catch(() => ({})) as { action?: unknown; mode?: unknown; force?: unknown };
  const { platformConfig: config, store } = deps;
  const now = (deps.now ?? (() => new Date()))();

  if (body.action === 'status') return await handleStatus(deps);

  if (!config) return json(notConfiguredBody('stripe_platform'), 503);

  switch (body.action) {
    case 'start': {
      const mode = body.mode;
      if (mode !== 'live' && mode !== 'test') return json({ error: 'invalid_mode' }, 400);
      const row = await store.getRow();
      if (row?.status === 'connected') return json({ error: 'already_connected' }, 409);

      const state = await signStateWith(config.secrets[0], auth.userId, { m: mode }, STATE_TTL_SEC);
      const payload = await verifyStatePayload(config.secrets[0], state);
      if (!payload) return json({ error: 'Internt fel', code: 'internal_error' }, 500);
      const hash = await sha256Hex(payload.n);
      if (!await store.setPending(hash, new Date(now.getTime() + STATE_TTL_SEC * 1000))) {
        return json({ error: 'Internt fel', code: 'internal_error' }, 500);
      }

      const res = await deps.platform<{ authorize_url?: unknown }>(config, {
        method: 'POST',
        path: '/v1/connect/start',
        body: { state, return_url: deps.returnUrl, mode },
      });
      if (!res.ok) {
        await store.clearPending();
        return platformFailure(res.code, res.status);
      }
      const authorizeUrl = safeHttpsUrl(res.data?.authorize_url);
      if (!authorizeUrl) {
        await store.clearPending();
        return json({ error: 'invalid_platform_response' }, 502);
      }
      return json({ authorize_url: authorizeUrl });
    }

    case 'activate': {
      if (!await store.setActive(true)) return json({ error: 'not_connected' }, 409);
      return json({ ok: true });
    }

    case 'deactivate': {
      await store.setActive(false);
      return json({ ok: true });
    }

    case 'disconnect': {
      const row = await store.getRow();
      if (row?.status === 'connected' && row.account_id) {
        const res = await deps.platform(config, {
          method: 'POST',
          path: '/v1/connect/disconnect',
          body: { account_id: row.account_id },
        });
        // The platform does not respond ⇒ the admin chooses "Disconnect anyway (only here)" (force), 3.6.
        if (!res.ok && body.force !== true) return platformFailure(res.code, res.status);
      }
      if (!await store.clearConnection()) return json({ error: 'Internt fel', code: 'internal_error' }, 500);
      return json({ ok: true });
    }
  }
  return json({ error: 'Okänd action', code: 'unknown_action' }, 400);
}

async function handleStatus(deps: Deps): Promise<Response> {
  const config = deps.platformConfig;
  // Only admin gets here. The response says nothing about other secrets (CLAUDE.md, integrations without a key).
  if (!config) return json({ platformConfigured: false });
  const row = await deps.store.getRow();
  const out: Record<string, unknown> = {
    platformConfigured: true,
    status: row?.status ?? 'disconnected',
    accountId: row?.account_id ?? null,
    livemode: row?.livemode ?? null,
    active: row?.active ?? false,
    connectedAt: row?.connected_at ?? null,
  };
  // Optional metadata from the platform; an error must never stop the status.
  const ping = await deps.platform<{ platform_name?: unknown; application_fee?: unknown }>(config, {
    method: 'GET',
    path: '/v1/ping',
  });
  out.platformReachable = ping.ok;
  if (ping.ok) {
    if (typeof ping.data?.platform_name === 'string') out.platformName = ping.data.platform_name.slice(0, 100);
    if (typeof ping.data?.application_fee === 'string') out.applicationFee = ping.data.application_fee.slice(0, 500);
  }
  if (row?.status === 'connected') {
    const st = await deps.platform<{ charges_enabled?: unknown }>(config, { method: 'GET', path: '/v1/connect/status' });
    if (st.ok && typeof st.data?.charges_enabled === 'boolean') out.chargesEnabled = st.data.charges_enabled;
  }
  return json(out);
}

// ── Return from the platform (GET) ────────────────────────────────────────────

async function handleReturn(req: Request, deps: Deps): Promise<Response> {
  const config = deps.platformConfig;
  if (!config) return json(notConfiguredBody('stripe_platform'), 503);

  // The redirect only goes to the site's own address; nothing in the request controls the target and no ids are put in the URL.
  const siteUrl = (await deps.getSiteUrl()).replace(/\/+$/, '');
  const back = (result: 'connected' | 'cancelled' | 'expired' | 'error') =>
    new Response(null, {
      status: 302,
      headers: { Location: `${siteUrl}/admin?tab=betalningar&stripe=${result}` },
    });

  const params = new URL(req.url).searchParams;
  const state = params.get('state');
  const code = params.get('code');
  const error = params.get('error');
  if (!state || state.length > 2000) return back('error');

  let payload = null;
  for (const secret of config.secrets) {
    payload = await verifyStatePayload(secret, state);
    if (payload) break;
  }
  if (!payload || !payload.n || (payload.m !== 'live' && payload.m !== 'test')) return back('expired');

  // Single-use: clears pending_* in the same conditional update. A second call with the same state gets false.
  const now = (deps.now ?? (() => new Date()))();
  if (!await deps.store.consumePending(await sha256Hex(payload.n), now)) return back('expired');

  if (error) return back('cancelled');
  if (!code || code.length > 500) return back('error');
  // The user who started the flow must still be admin.
  if (!await deps.store.isAdmin(payload.u)) return back('error');

  const res = await deps.platform<{ account_id?: unknown; livemode?: unknown }>(config, {
    method: 'POST',
    path: '/v1/connect/complete',
    body: { code },
  });
  if (!res.ok) {
    console.error('stripe-connect: complete failed:', res.code);
    return back('error');
  }

  // Trust nothing but the platform's server-to-server response, and verify it.
  const accountId = res.data?.account_id;
  const livemode = res.data?.livemode;
  if (typeof accountId !== 'string' || !ACCOUNT_ID_RE.test(accountId) || typeof livemode !== 'boolean') {
    console.error('stripe-connect: invalid response from complete');
    return back('error');
  }
  if (livemode !== (payload.m === 'live')) {
    console.error('stripe-connect: livemode does not match the chosen mode');
    return back('error');
  }

  const saved = await deps.store.saveConnection({ accountId, livemode, userId: payload.u, now });
  return back(saved ? 'connected' : 'error');
}
