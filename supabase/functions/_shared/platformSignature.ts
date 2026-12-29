// Signing between installation and platform (Stripe Connect).
// Format per docs/stripe-platform-contract.md (Stripe-like):
//
//   X-Platform-Signature: t=<unix>,v1=<hex>[,v1=<hex>]
//
//   Anrop installation -> plattform:  v1 = HMAC_SHA256(secret, `${t}.${METHOD}.${path}.${sha256hex(body)}`)
//   Events platform -> installation: v1 = HMAC_SHA256(secret, `${t}.${rawBody}`)
//
// `path` is without base and without query; `body` is the exact bytes (empty body ⇒ hash of
// the empty string). The secret is used as UTF-8 text. Tolerance 300 s. Several
// `v1` and several secrets give rotation without interruption (signing uses the
// first secret, verification accepts any). Pure Web Crypto,
// no secrets are read here: the caller passes them in (read them in the handler).

export const SIGNATURE_HEADER = 'X-Platform-Signature';
export const INSTALLATION_HEADER = 'X-Platform-Installation';
export const SIGNATURE_TOLERANCE_SEC = 300;

export type SignatureFailure =
  | 'malformed_header'
  | 'no_secret'
  | 'timestamp_out_of_tolerance'
  | 'signature_mismatch';

export type VerifyResult = { ok: true; t: number } | { ok: false; reason: SignatureFailure };

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return toHex(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

/** Constant-time comparison of two strings (the length is not secret, the content is). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

// ── What is signed ────────────────────────────────────────────────────────

export async function requestSignedPayload(
  t: number, method: string, path: string, body: string | Uint8Array = '',
): Promise<string> {
  return `${t}.${method.toUpperCase()}.${path}.${await sha256Hex(body)}`;
}

export function eventSignedPayload(t: number, rawBody: string): string {
  return `${t}.${rawBody}`;
}

// ── Sign ───────────────────────────────────────

/** Header for a call from the installation. Uses only the first secret. */
export async function signRequest(
  secrets: string | string[],
  method: string,
  path: string,
  body: string | Uint8Array = '',
  t: number = nowSec(),
): Promise<string> {
  const secret = firstSecret(secrets);
  const v1 = await hmacSha256Hex(secret, await requestSignedPayload(t, method, path, body));
  return `t=${t},v1=${v1}`;
}

/**
 * Header for an event (the platform's side; used in tests). With several secrets one `v1` is written per secret.
 */
export async function signEvent(
  secrets: string | string[],
  rawBody: string,
  t: number = nowSec(),
): Promise<string> {
  const list = secretList(secrets);
  if (list.length === 0) throw new Error('signEvent: ingen hemlighet');
  const payload = eventSignedPayload(t, rawBody);
  const sigs = await Promise.all(list.map((s) => hmacSha256Hex(s, payload)));
  return `t=${t},${sigs.map((v) => `v1=${v}`).join(',')}`;
}

// ── Verify ──────────────────────────────────────

export interface VerifyOptions {
  /** Tolerance in seconds in both directions. Default 300. */
  toleranceSec?: number;
  /** Current time in unix seconds (for tests). */
  now?: number;
}

/** Verifies an event from the platform against `${t}.${rawBody}`. */
export function verifyEventSignature(
  secrets: string | string[],
  rawBody: string,
  header: string | null | undefined,
  opts: VerifyOptions = {},
): Promise<VerifyResult> {
  return verifyWith(secrets, header, opts, (t) => eventSignedPayload(t, rawBody));
}

/** Verifies a call (the platform's/tests' side) against method, path and body hash. */
export function verifyRequestSignature(
  secrets: string | string[],
  method: string,
  path: string,
  body: string | Uint8Array,
  header: string | null | undefined,
  opts: VerifyOptions = {},
): Promise<VerifyResult> {
  return verifyWith(secrets, header, opts, (t) => requestSignedPayload(t, method, path, body));
}

/** Extract `t` and all `v1` from the header. null = malformed. */
export function parseSignatureHeader(header: string | null | undefined): { t: number; v1: string[] } | null {
  if (!header || header.length > 1024) return null;
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 1) return null;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === 't') {
      if (t !== null || !/^\d{1,12}$/.test(v)) return null;
      t = Number(v);
    } else if (k === 'v1') {
      if (!/^[0-9a-f]{64}$/i.test(v)) return null;
      v1.push(v.toLowerCase());
    }
    // unknown keys (e.g. a future v2) are ignored
  }
  if (t === null || v1.length === 0) return null;
  return { t, v1 };
}

async function verifyWith(
  secrets: string | string[],
  header: string | null | undefined,
  opts: VerifyOptions,
  payloadFor: (t: number) => string | Promise<string>,
): Promise<VerifyResult> {
  const list = secretList(secrets);
  if (list.length === 0) return { ok: false, reason: 'no_secret' };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: 'malformed_header' };

  const tolerance = opts.toleranceSec ?? SIGNATURE_TOLERANCE_SEC;
  if (Math.abs((opts.now ?? nowSec()) - parsed.t) > tolerance) {
    return { ok: false, reason: 'timestamp_out_of_tolerance' };
  }

  const payload = await payloadFor(parsed.t);
  // Go through all combinations without an early return, so that timing does not reveal which one matched.
  let match = false;
  for (const secret of list) {
    const expected = await hmacSha256Hex(secret, payload);
    for (const candidate of parsed.v1) {
      if (timingSafeEqual(expected, candidate)) match = true;
    }
  }
  return match ? { ok: true, t: parsed.t } : { ok: false, reason: 'signature_mismatch' };
}

// ── Secrets ──────────────────────────────────────

/** Empty values are filtered out so that an unset `_NEXT` never becomes an empty key. */
function secretList(secrets: string | string[]): string[] {
  return (Array.isArray(secrets) ? secrets : [secrets]).filter((s) => typeof s === 'string' && s.length > 0);
}

function firstSecret(secrets: string | string[]): string {
  const list = secretList(secrets);
  if (list.length === 0) throw new Error('signRequest: ingen hemlighet');
  return list[0];
}
