// Shared interface to Stripe for checkout and refund (Stripe Connect).
//
// Two modes:
// - `keys`: own keys. The same parameters and the same apiVersion the functions used when they
//   created `new Stripe(key)` themselves. Missing `STRIPE_SECRET_KEY` ⇒ 503 `integration_not_configured` (`stripe`).
// - `platform`: signed calls to the platform (contract 8.2) with the connected account's id.
//   The platform adds `Stripe-Account` and its key. The parameters are exactly the same objects as in `keys`.
//
// Choice (question 6A: no automatic switch, a purchase never silently ends up on another account):
// - new purchases: `stripe_connection.active` ⇒ `platform`, otherwise `keys`. Active connection but the platform is missing or
//   the table cannot be read ⇒ 503 `platform_unavailable`, never `keys`.
// - refund: follows the payment. `payments.stripe_account_id` set ⇒ `platform` with exactly that account, which
//   must be the connected one; otherwise 409 `payment_account_not_connected`. `NULL` ⇒ `keys`.
import type Stripe from 'npm:stripe@14';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { notConfigured } from './integration.ts';
import { type PlatformConfig, type PlatformRequest, type PlatformResult, platformRequest, readPlatformConfig } from './platformClient.ts';

/** The same version that all Stripe calls have used so far. Never change without reviewing the money flows. */
export const STRIPE_API_VERSION = '2023-10-16';

export interface StripeOps {
  mode: 'keys' | 'platform';
  /** `null` in own-keys mode. */
  accountId: string | null;
  createCheckoutSession(
    params: Stripe.Checkout.SessionCreateParams,
    idempotencyKey?: string,
  ): Promise<Stripe.Checkout.Session>;
  expireCheckoutSession(id: string): Promise<void>;
  /** The session as Stripe sees it now. A platform may lack the endpoint: throws `PlatformCallNotSupported`. */
  getCheckoutSession(id: string): Promise<Stripe.Checkout.Session>;
  createRefund(
    params: { payment_intent: string },
    idempotencyKey?: string,
  ): Promise<{ id: string; status: string | null }>;
  /** Verifies the Stripe signature on a webhook body. Throws on an invalid signature (as the SDK does). */
  constructEvent(rawBody: string, signature: string, secret: string): Promise<Stripe.Event>;
}

/** The smallest subset of the Stripe client that is used, so tests can supply a simple fake. */
export interface StripeClientLike {
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams, options?: { idempotencyKey?: string }): Promise<Stripe.Checkout.Session>;
      expire(id: string): Promise<unknown>;
      retrieve(id: string): Promise<Stripe.Checkout.Session>;
    };
  };
  refunds: {
    create(params: { payment_intent: string }, options?: { idempotencyKey?: string }): Promise<{ id: string; status: string | null }>;
  };
  webhooks: {
    constructEventAsync(payload: string, header: string, secret: string): Promise<Stripe.Event>;
  };
}

/** What is needed from `stripe_connection` (single-row table, read with service_role). */
export interface ConnectionInfo {
  status: 'disconnected' | 'connected';
  account_id: string | null;
  livemode: boolean | null;
  active: boolean;
}

export interface StripeOpsDeps {
  /** Reads an environment variable (default: `Deno.env.get`). */
  getEnv?: (name: string) => string | undefined;
  /** Creates the client (default: `new Stripe(key, { apiVersion })`, loaded on first use). */
  createClient?: (key: string, apiVersion: string) => Promise<StripeClientLike> | StripeClientLike;
  /**
   * Reads the connection. Without it (or `null` = no row) `keys` is always used, as in stage 1.
   * Throws on a read error. See `connectionLoader`.
   */
  loadConnection?: () => Promise<ConnectionInfo | null>;
  /** The platform's configuration (default: `readPlatformConfig(getEnv)`). */
  platformConfig?: PlatformConfig | null;
  /** The call to the platform (default: `platformRequest`). */
  platform?: <T>(config: PlatformConfig, req: PlatformRequest) => Promise<PlatformResult<T>>;
}

/** Reads `stripe_connection` with a service_role client. Throws on a read error. */
export function connectionLoader(db: SupabaseClient): () => Promise<ConnectionInfo | null> {
  return async () => {
    const { data, error } = await db.from('stripe_connection').select('status, account_id, livemode, active').eq('id', true).maybeSingle();
    if (error) throw new Error('stripe_connection: läsning misslyckades');
    return (data as ConnectionInfo | null) ?? null;
  };
}

/** Errors from platform mode. `code` is one of the known codes below; unknown codes become `platform_unavailable`. */
export class PlatformOpsError extends Error {
  constructor(public code: 'platform_unavailable' | 'account_mismatch' | 'stripe_error', public stripe?: { type?: string; code?: string }) {
    super(`platform: ${code}`);
    this.name = 'PlatformOpsError';
  }
}

/** The platform does not have this endpoint: it was added to the contract after v1 was first published. */
export class PlatformCallNotSupported extends Error {
  constructor() {
    super('platform: call not supported');
    this.name = 'PlatformCallNotSupported';
  }
}

/** HTTP response for a `PlatformOpsError` (other errors ⇒ null, so the function handles them as before). */
export function platformErrorResponse(err: unknown, corsHeaders: Record<string, string> = {}): Response | null {
  if (!(err instanceof PlatformOpsError)) return null;
  const status = err.code === 'platform_unavailable' ? 503 : err.code === 'account_mismatch' ? 409 : 502;
  return new Response(JSON.stringify({ error: err.code, ...(err.stripe?.code ? { stripe_code: err.stripe.code } : {}) }), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function jsonError(code: string, status: number, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: code }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

async function defaultCreateClient(key: string, apiVersion: string): Promise<StripeClientLike> {
  const { default: StripeCtor } = await import('npm:stripe@14');
  return new StripeCtor(key, { apiVersion: apiVersion as '2023-10-16' }) as unknown as StripeClientLike;
}

/** Stripe answered that the object doesn't exist (as opposed to no answer, a bad key or a rate limit). */
export function isMissingInStripe(err: unknown): boolean {
  const e = err as { code?: unknown; stripe?: { code?: unknown } } | null;
  return e?.code === 'resource_missing' || (err instanceof PlatformOpsError && e?.stripe?.code === 'resource_missing');
}

/** Stripe does not accept the key: wrong or revoked (401), or a restricted key without the permission (403). */
export function isKeyRejectedByStripe(err: unknown): boolean {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return status === 401 || status === 403;
}

/** Only passes `options` when an idempotency key exists, so that the call is otherwise identical to before. */
function withKey(idempotencyKey?: string): [{ idempotencyKey: string }] | [] {
  return idempotencyKey ? [{ idempotencyKey }] : [];
}

export function createKeysOps(client: StripeClientLike): StripeOps {
  return {
    mode: 'keys',
    accountId: null,
    createCheckoutSession: (params, idempotencyKey) => client.checkout.sessions.create(params, ...withKey(idempotencyKey)),
    expireCheckoutSession: async (id) => { await client.checkout.sessions.expire(id); },
    getCheckoutSession: (id) => client.checkout.sessions.retrieve(id),
    createRefund: (params, idempotencyKey) => client.refunds.create(params, ...withKey(idempotencyKey)),
    constructEvent: (rawBody, signature, secret) => client.webhooks.constructEventAsync(rawBody, signature, secret),
  };
}

// ── Platform mode ─────────────────────────────────────────────────────────

const ACCOUNT_ID_RE = /^acct_[A-Za-z0-9]+$/;

/**
 * The platform's errors to a known code: only codes that the pages recognize are passed
 * on. Everything else (401 on a wrong secret or clock, an HTML 404 from a proxy, unknown codes) ⇒
 * `platform_unavailable`, so the buyer gets "try later" and no switch to own keys happens.
 */
function toOpsError(res: Extract<PlatformResult<unknown>, { ok: false }>): PlatformOpsError {
  if (res.code === 'account_mismatch') return new PlatformOpsError('account_mismatch');
  if (res.stripe && (res.status === 400 || res.status === 402)) return new PlatformOpsError('stripe_error', res.stripe);
  return new PlatformOpsError('platform_unavailable');
}

/** Answers from a platform that does not know a path. With `stripe` set it is Stripe that answered. */
function isUnknownPath(res: Extract<PlatformResult<unknown>, { ok: false }>): boolean {
  return !res.stripe && res.code !== 'account_mismatch' && [404, 405, 501].includes(res.status ?? 0);
}

function isHttpsUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * Ops against the platform for a connected account. `livemode` = the connection's mode: a session in the wrong mode
 * is rejected (the buyer gets 503) instead of being handed out.
 */
export function createPlatformOps(
  config: PlatformConfig,
  accountId: string,
  livemode: boolean | null,
  platform: <T>(config: PlatformConfig, req: PlatformRequest) => Promise<PlatformResult<T>> = platformRequest,
): StripeOps {
  const call = async <T>(path: string, body: Record<string, unknown>, idempotencyKey?: string, optional = false): Promise<T> => {
    const res = await platform<T>(config, {
      method: 'POST',
      path,
      body: { account_id: accountId, ...body },
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
    if (!res.ok) {
      console.error('[stripeOps] plattformen avvisade', path.replace(/\/cs_[^/]+/, '/{id}'), res.code, res.status ?? '');
      if (optional && isUnknownPath(res)) throw new PlatformCallNotSupported();
      // Stripe's own status for this is 404, which a platform may pass on as it is.
      if (optional && res.stripe?.code === 'resource_missing') throw new PlatformOpsError('stripe_error', res.stripe);
      throw toOpsError(res);
    }
    return res.data;
  };
  return {
    mode: 'platform',
    accountId,
    async createCheckoutSession(params, idempotencyKey) {
      const data = await call<{ id?: unknown; url?: unknown; expires_at?: unknown; livemode?: unknown }>(
        '/v1/stripe/checkout-sessions', { params }, idempotencyKey);
      if (typeof data?.id !== 'string' || !/^cs_[A-Za-z0-9_]+$/.test(data.id) || !isHttpsUrl(data.url)) {
        console.error('[stripeOps] invalid response from the platform (checkout session)');
        throw new PlatformOpsError('platform_unavailable');
      }
      if (typeof data.livemode === 'boolean' && livemode !== null && data.livemode !== livemode) {
        console.error('[stripeOps] the livemode of the session does not match the connection');
        throw new PlatformOpsError('platform_unavailable');
      }
      // Only the fields the functions read (id, url) plus what the contract gives.
      return {
        id: data.id,
        url: data.url,
        ...(typeof data.expires_at === 'number' ? { expires_at: data.expires_at } : {}),
        ...(typeof data.livemode === 'boolean' ? { livemode: data.livemode } : {}),
      } as Stripe.Checkout.Session;
    },
    async expireCheckoutSession(id) {
      await call(`/v1/stripe/checkout-sessions/${encodeURIComponent(id)}/expire`, {});
    },
    async getCheckoutSession(id) {
      const data = await call<Record<string, unknown> | null>(
        `/v1/stripe/checkout-sessions/${encodeURIComponent(id)}/retrieve`, {}, undefined, true);
      const s = data ?? {};
      const paid = s.status === 'complete' && s.payment_status === 'paid';
      const valid = s.id === id
        && (s.status === 'open' || s.status === 'complete' || s.status === 'expired')
        && typeof s.payment_status === 'string'
        && typeof s.livemode === 'boolean' && (livemode === null || s.livemode === livemode)
        // A payment is recorded with these, so they must not be guessed.
        && (!paid || (Number.isSafeInteger(s.amount_total) && (s.amount_total as number) > 0
          && typeof s.currency === 'string' && /^[a-z]{3}$/i.test(s.currency)
          && typeof s.payment_intent === 'string' && s.payment_intent.startsWith('pi_')));
      if (!valid) {
        console.error('[stripeOps] invalid response from the platform (session status)');
        throw new PlatformOpsError('platform_unavailable');
      }
      return {
        id,
        status: s.status,
        payment_status: s.payment_status,
        url: s.status === 'open' && isHttpsUrl(s.url) ? s.url : null,
        ...(paid ? { amount_total: s.amount_total, currency: s.currency, payment_intent: s.payment_intent } : {}),
        livemode: s.livemode,
      } as Stripe.Checkout.Session;
    },
    async createRefund(params, idempotencyKey) {
      const data = await call<{ id?: unknown; status?: unknown }>(
        '/v1/stripe/refunds', { payment_intent: params.payment_intent }, idempotencyKey);
      if (typeof data?.id !== 'string' || !data.id) {
        console.error('[stripeOps] invalid response from the platform (refund)');
        throw new PlatformOpsError('platform_unavailable');
      }
      return { id: data.id, status: typeof data.status === 'string' ? data.status : null };
    },
    constructEvent() {
      // The platform's events are verified in stripe-connect-webhook (HMAC), never with Stripe's signature.
      return Promise.reject(new Error('constructEvent finns inte i plattformsläget'));
    },
  };
}

// ── Mode selection ─────────────────────────────────────────────────────────────

async function keysOps(corsHeaders: Record<string, string>, deps: StripeOpsDeps): Promise<StripeOps | Response> {
  const key = (deps.getEnv ?? ((n: string) => Deno.env.get(n)))('STRIPE_SECRET_KEY') ?? '';
  if (!key) return notConfigured('stripe', corsHeaders);
  const client = await (deps.createClient ?? defaultCreateClient)(key, STRIPE_API_VERSION);
  return createKeysOps(client);
}

function platformConfigOf(deps: StripeOpsDeps): PlatformConfig | null {
  if (deps.platformConfig !== undefined) return deps.platformConfig;
  return readPlatformConfig(deps.getEnv ?? ((n: string) => Deno.env.get(n)));
}

/**
 * Ops for new purchases. Missing key ⇒ a ready 503 response (called after the auth check, as before).
 * With `loadConnection` and an active connection ⇒ platform mode (see the file header).
 */
export async function resolveCheckoutOps(
  corsHeaders: Record<string, string> = {},
  deps: StripeOpsDeps = {},
): Promise<StripeOps | Response> {
  if (!deps.loadConnection) return keysOps(corsHeaders, deps);
  const config = platformConfigOf(deps);
  let conn: ConnectionInfo | null;
  try {
    conn = await deps.loadConnection();
  } catch {
    // Without a platform no purchase can go there: the read error (e.g. the table is missing) must not stop own keys.
    if (!config) return keysOps(corsHeaders, deps);
    console.error('[stripeOps] could not read stripe_connection');
    return jsonError('platform_unavailable', 503, corsHeaders);
  }
  if (!conn?.active) return keysOps(corsHeaders, deps);
  if (conn.status !== 'connected' || !conn.account_id || !ACCOUNT_ID_RE.test(conn.account_id) || !config) {
    console.error('[stripeOps] active connection but the platform is missing or the account is invalid');
    return jsonError('platform_unavailable', 503, corsHeaders);
  }
  return createPlatformOps(config, conn.account_id, conn.livemode, deps.platform);
}

/**
 * Ops for refunding a payment. `paymentAccountId` = `payments.stripe_account_id`:
 * `null` ⇒ own keys (even when the platform is active), otherwise the platform with exactly that account.
 */
export async function resolveRefundOps(
  corsHeaders: Record<string, string> = {},
  deps: StripeOpsDeps = {},
  paymentAccountId: string | null = null,
): Promise<StripeOps | Response> {
  if (!paymentAccountId) return keysOps(corsHeaders, deps);
  const config = platformConfigOf(deps);
  if (!config) return notConfigured('stripe_platform', corsHeaders);
  let conn: ConnectionInfo | null = null;
  try {
    conn = deps.loadConnection ? await deps.loadConnection() : null;
  } catch {
    console.error('[stripeOps] could not read stripe_connection');
    return jsonError('platform_unavailable', 503, corsHeaders);
  }
  // The payment was made on an account that is no longer connected: the platform cannot refund it.
  if (conn?.status !== 'connected' || conn.account_id !== paymentAccountId) {
    return jsonError('payment_account_not_connected', 409, corsHeaders);
  }
  return createPlatformOps(config, paymentAccountId, conn.livemode, deps.platform);
}

/**
 * Ops for a session that already exists: like a refund, it follows the account it was created on
 * (`accountId`, null = own keys), not the account that new purchases use now.
 */
export const resolveSessionOps = resolveRefundOps;

/** Ops for the webhook (signature check). Always own keys; the platform's events are received in stripe-connect-webhook. */
export function resolveWebhookOps(
  corsHeaders: Record<string, string> = {},
  deps: StripeOpsDeps = {},
): Promise<StripeOps | Response> {
  return keysOps(corsHeaders, { getEnv: deps.getEnv, createClient: deps.createClient });
}
