/**
 * The issuer's signing key and the public keys that badges are checked against. Everything comes
 * from edge function secrets, made by scripts/setup/badge-key.mjs:
 *  - OPEN_BADGES_PRIVATE_KEY: the RSA key in use, PKCS#8 as base64 on one line. Missing ⇒ no badges.
 *  - OPEN_BADGES_OLD_PUBLIC_KEYS: earlier public keys, a JWK Set as base64. Keeps old badges checkable.
 * Nothing here ever logs or returns a value from a secret, only its name.
 */
export const PRIVATE_KEY_ENV = 'OPEN_BADGES_PRIVATE_KEY';
export const OLD_KEYS_ENV = 'OPEN_BADGES_OLD_PUBLIC_KEYS';

const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;
/** 2048 bits: the least RFC 7518 allows for RS256. */
const MIN_MODULUS_BYTES = 256;

/** Only the public members; the private ones ("d", "p", …) are never copied. */
export interface PublicJwk { kty: 'RSA'; n: string; e: string }
export interface BadgeKeys {
  /** null = badges are not switched on, or the secret is broken. */
  signing: { key: CryptoKey; id: string } | null;
  /** By key id (JWK thumbprint, RFC 7638), the one in use first. */
  published: Map<string, PublicJwk>;
}

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

const B64URL = /^[A-Za-z0-9_-]+$/;

/** null = not an RSA key that is strong enough. */
function publicJwk(value: unknown): PublicJwk | null {
  const { kty, n, e } = (value ?? {}) as Record<string, unknown>;
  if (kty !== 'RSA' || typeof n !== 'string' || typeof e !== 'string' || !B64URL.test(n) || !B64URL.test(e)) return null;
  return fromBase64(n).length >= MIN_MODULUS_BYTES ? { kty, n, e } : null;
}

async function thumbprint({ e, kty, n }: PublicJwk): Promise<string> {
  // RFC 7638: exactly these members, in this order.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ e, kty, n })));
  return base64url(new Uint8Array(digest));
}

export async function loadKeys(env: (name: string) => string | undefined): Promise<BadgeKeys> {
  const keys: BadgeKeys = { signing: null, published: new Map() };

  const secret = env(PRIVATE_KEY_ENV)?.trim();
  if (secret) {
    try {
      const der = fromBase64(secret.replace(/-----[A-Z ]+-----|\\n|\s/g, ''));
      // Extractable only here, to work out the public half.
      const jwk = publicJwk(await crypto.subtle.exportKey('jwk', await crypto.subtle.importKey('pkcs8', der, RS256, true, ['sign'])));
      if (!jwk) throw new Error();
      const id = await thumbprint(jwk);
      keys.signing = { key: await crypto.subtle.importKey('pkcs8', der, RS256, false, ['sign']), id };
      keys.published.set(id, jwk);
    } catch {
      console.error(`open-badges: ${PRIVATE_KEY_ENV} is not an RSA key of at least 2048 bits (PKCS#8, base64)`);
    }
  }

  const old = env(OLD_KEYS_ENV)?.trim();
  if (old) {
    try {
      const set = JSON.parse(atob(old)) as { keys: unknown[] };
      for (const entry of set.keys) {
        const jwk = publicJwk(entry);
        if (!jwk) throw new Error();
        const id = await thumbprint(jwk);
        if (!keys.published.has(id)) keys.published.set(id, jwk);
      }
    } catch {
      console.error(`open-badges: ${OLD_KEYS_ENV} is not a list of public RSA keys (JWK Set, base64)`);
    }
  }
  return keys;
}

export async function sign(key: CryptoKey, data: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign(RS256, key, new TextEncoder().encode(data))));
}
