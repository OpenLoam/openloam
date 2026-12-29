// Signed calls from the installation to the platform (Stripe Connect).
// Contract: docs/stripe-platform-contract.md. No function calls it
// here yet (comes in stages 4–6). Read the configuration in the handler, never at
// top level, and map the result to the function's own status codes.
//
// Error mapping (never throws):
//   network error, timeout, 5xx, 429, response that is not JSON  ⇒ { ok: false, code: 'platform_unavailable' }
//   other 4xx                                                    ⇒ { ok: false, code: <the platform's code>, status, stripe? }
//                                                             (if the code is missing: 'platform_rejected')
// A platform that is down should give "no new purchases" (question 6A), not a switch to own keys.

import { INSTALLATION_HEADER, SIGNATURE_HEADER, signRequest } from './platformSignature.ts';

export const DEFAULT_TIMEOUT_MS = 10_000;

export interface PlatformConfig {
  /** Base address without a trailing slash, always https. */
  url: string;
  installationId: string;
  /** The first secret signs; `_NEXT` (if set) comes last. */
  secrets: string[];
}

/**
 * The same rule as `sanitizeHref` for external links, but on the server side:
 * only https, no credentials, no query or fragment.
 */
export function normalizePlatformUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname) return null;
  return u.origin + u.pathname.replace(/\/+$/, '');
}

/**
 * Configured platform = address, installation id and secret exist (3.1).
 * Otherwise null (the option does not exist). Called in the handler, not at top level.
 */
export function readPlatformConfig(
  get: (name: string) => string | undefined = (n) => Deno.env.get(n),
): PlatformConfig | null {
  const url = normalizePlatformUrl(get('STRIPE_PLATFORM_URL'));
  const installationId = get('STRIPE_PLATFORM_INSTALLATION_ID')?.trim();
  const secret = get('STRIPE_PLATFORM_SECRET')?.trim();
  if (!url || !installationId || !secret) return null;
  const next = get('STRIPE_PLATFORM_SECRET_NEXT')?.trim();
  return { url, installationId, secrets: next ? [secret, next] : [secret] };
}

export interface StripeErrorInfo {
  type?: string;
  code?: string;
  decline_code?: string;
}

export type PlatformResult<T = unknown> =
  | { ok: true; status: number; data: T }
  | {
    ok: false;
    code: string;
    /** HTTP status from the platform; missing on timeout and network errors. */
    status?: number;
    message?: string;
    stripe?: StripeErrorInfo;
  };

export interface PlatformRequest {
  method: 'GET' | 'POST';
  /** Path without base and without query, e.g. `/v1/ping`. */
  path: string;
  /** Objects are serialized as JSON; a string is sent as is. */
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs?: number;
  /** Replace fetch (tests). */
  fetchImpl?: typeof fetch;
}

const UNAVAILABLE = (status?: number, message?: string): PlatformResult<never> => ({
  ok: false,
  code: 'platform_unavailable',
  ...(status !== undefined ? { status } : {}),
  ...(message ? { message } : {}),
});

export async function platformRequest<T = unknown>(
  config: PlatformConfig,
  req: PlatformRequest,
): Promise<PlatformResult<T>> {
  if (!req.path.startsWith('/') || /[?#]/.test(req.path)) {
    // Programming error: the path is part of the signature and must not have a query.
    throw new Error('platformRequest: path must start with / and have no query');
  }
  const bodyText = req.body === undefined ? '' : typeof req.body === 'string' ? req.body : JSON.stringify(req.body);

  let res: Response;
  try {
    const headers: Record<string, string> = {
      [INSTALLATION_HEADER]: config.installationId,
      [SIGNATURE_HEADER]: await signRequest(config.secrets, req.method, req.path, bodyText),
      Accept: 'application/json',
    };
    if (bodyText) headers['Content-Type'] = 'application/json';
    if (req.idempotencyKey) headers['Idempotency-Key'] = req.idempotencyKey;

    res = await (req.fetchImpl ?? fetch)(config.url + req.path, {
      method: req.method,
      headers,
      body: bodyText || undefined,
      redirect: 'error', // a redirect would take signed headers to another host
      signal: AbortSignal.timeout(req.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError');
    console.error('platformRequest:', req.method, req.path, timedOut ? 'timeout' : 'network error');
    return UNAVAILABLE(undefined, timedOut ? 'timeout' : 'network_error');
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    json = undefined;
  }

  if (res.ok) {
    if (json === undefined) return UNAVAILABLE(res.status, 'invalid_response');
    return { ok: true, status: res.status, data: json as T };
  }

  if (res.status >= 500 || res.status === 429) return UNAVAILABLE(res.status);

  const parsed = parseErrorBody(json);
  return {
    ok: false,
    code: parsed.code ?? 'platform_rejected',
    status: res.status,
    ...(parsed.message ? { message: parsed.message } : {}),
    ...(parsed.stripe ? { stripe: parsed.stripe } : {}),
  };
}

/** `{ error: { code, message, stripe: { type, code, decline_code? } } }` (8.1). */
function parseErrorBody(json: unknown): { code?: string; message?: string; stripe?: StripeErrorInfo } {
  if (!json || typeof json !== 'object') return {};
  const err = (json as { error?: unknown }).error;
  if (!err || typeof err !== 'object') return {};
  const e = err as Record<string, unknown>;
  const str = (v: unknown, max = 200) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);
  const out: { code?: string; message?: string; stripe?: StripeErrorInfo } = {
    code: str(e.code, 64),
    message: str(e.message, 500),
  };
  if (e.stripe && typeof e.stripe === 'object') {
    const s = e.stripe as Record<string, unknown>;
    const stripe: StripeErrorInfo = {};
    if (str(s.type, 64)) stripe.type = str(s.type, 64);
    if (str(s.code, 64)) stripe.code = str(s.code, 64);
    if (str(s.decline_code, 64)) stripe.decline_code = str(s.decline_code, 64);
    if (Object.keys(stripe).length) out.stripe = stripe;
  }
  return out;
}
