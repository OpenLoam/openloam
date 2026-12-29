// Signed state for OAuth flows (extracted from discord-link).
// Binds a callback to the user who started the flow: payload
// `{ u: userId, e: expiry time (unix s), n: nonce }` in base64url, a
// dot and HMAC-SHA256 (base64url) of the payload. The secret is passed in by
// the caller (read it in the handler, never at top level).

const enc = new TextEncoder();

export const DEFAULT_STATE_TTL_SEC = 600;

export function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): string {
  return atob(s.replace(/-/g, '+').replace(/_/g, '/'));
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

/** Constant-time comparison of two strings. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signState(
  secret: string,
  userId: string,
  ttlSec: number = DEFAULT_STATE_TTL_SEC,
): Promise<string> {
  return signStateWith(secret, userId, {}, ttlSec);
}

/**
 * Like `signState`, but with extra string fields in the payload (e.g. `m` = mode in Stripe
 * Connect). `u`, `e` and `n` cannot be overwritten. Read the fields with `verifyStatePayload`.
 */
export async function signStateWith(
  secret: string,
  userId: string,
  extra: Record<string, string>,
  ttlSec: number = DEFAULT_STATE_TTL_SEC,
): Promise<string> {
  const body: Record<string, unknown> = {
    u: userId,
    e: Math.floor(Date.now() / 1000) + ttlSec,
    n: crypto.randomUUID(),
  };
  for (const [k, v] of Object.entries(extra)) if (!(k in body)) body[k] = v;
  const payload = b64url(enc.encode(JSON.stringify(body)));
  return `${payload}.${await hmac(secret, payload)}`;
}

export interface StatePayload {
  u: string;
  e: number;
  n: string;
  [extra: string]: unknown;
}

/** The whole payload if the signature matches and the state has not expired, otherwise null. */
export async function verifyStatePayload(secret: string, state: string): Promise<StatePayload | null> {
  const [payload, sig, ...rest] = state.split('.');
  if (!payload || !sig || rest.length) return null;
  const expected = await hmac(secret, payload);
  if (!safeEqual(expected, sig)) return null;
  try {
    const parsed = JSON.parse(b64urlDecode(payload));
    if (!parsed || typeof parsed !== 'object') return null;
    const { u, e, n } = parsed;
    if (typeof u !== 'string' || typeof e !== 'number' || e < Date.now() / 1000) return null;
    return { ...parsed, u, e, n: typeof n === 'string' ? n : '' };
  } catch {
    return null;
  }
}

/** Gives the user's id if the signature matches and the state has not expired, otherwise null. */
export async function verifyState(secret: string, state: string): Promise<string | null> {
  const [payload, sig] = state.split('.');
  if (!payload || !sig) return null;
  const expected = await hmac(secret, payload);
  if (!safeEqual(expected, sig)) return null;
  try {
    const { u, e } = JSON.parse(b64urlDecode(payload));
    if (typeof u !== 'string' || typeof e !== 'number' || e < Date.now() / 1000) return null;
    return u;
  } catch {
    return null;
  }
}
