/**
 * open-badges: course certificates as Open Badges 3.0. Public and read-only:
 *  GET /<certificate id>  the signed badge, made on request. Revoked, unknown and malformed ids look the same.
 *  GET /issuer            who issues the badges
 *  GET /keys, /keys/<id>  the public keys, also earlier ones
 *  GET /status            whether badges are switched on, for the site's own buttons
 * Verifiers use the same paths under <site>/badges/ (api/badges.ts).
 */
import { notConfigured } from '../_shared/integration.ts';
import { type BadgeCertificate, badgesUrl, issuerProfile, signBadge, type Site } from './credential.ts';
import { loadKeys, type PublicJwk } from './keys.ts';

export interface Deps {
  env(name: string): string | undefined;
  /** Throws when the settings cannot be read; '' for what is not set. */
  site(): Promise<Site>;
  /** Only a certificate that is valid now, otherwise null. */
  certificate(id: string): Promise<BadgeCertificate | null>;
}

// Public documents, so any origin may read them (validators run in the browser).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
};
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const respond = (body: string, status: number, type: string, cache: string, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { ...CORS, 'Content-Type': type, 'Cache-Control': cache, 'X-Robots-Tag': 'noindex', ...extra } });
const json = (body: unknown, status = 200, cache = 'no-store', extra?: Record<string, string>) =>
  respond(JSON.stringify(body), status, 'application/json', cache, extra);
const notFound = () => json({ error: 'not_found' }, 404);
const SHORT = 'public, max-age=300';

export async function handleBadges(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405, 'no-store', { Allow: 'GET, HEAD, OPTIONS' });

  try {
    const path = new URL(req.url).pathname.replace(/^.*?\/open-badges(?=\/|$)/, '').replace(/^\/|\/$/g, '');
    const { signing, published } = await loadKeys(deps.env);
    if (path === 'status' && !signing) return json({ available: false }, 200, SHORT);
    // Without a key in use the earlier ones are still published, so that old badges can be checked.
    if (published.size === 0) return notConfigured('open_badges', CORS);

    // A badge is signed for good, so it is never made with a guessed issuer. No name ⇒ not switched on.
    const site = await deps.site();
    const named = site.siteUrl !== '' && site.siteName !== '';
    if (signing && !named) console.error('open-badges: the site address and name must be set (Admin → Settings) before badges are signed');
    if (path === 'status') return json({ available: named }, 200, SHORT);
    if (path === 'issuer') return named ? json(issuerProfile(site), 200, SHORT) : notConfigured('open_badges', CORS);
    if (path === 'keys' || path.startsWith('keys/')) {
      if (site.siteUrl === '') return notConfigured('open_badges', CORS);
      const jwk = (id: string, key: PublicJwk) => ({ ...key, alg: 'RS256', use: 'sig', kid: badgesUrl(site.siteUrl, `keys/${id}`) });
      if (path === 'keys') return json({ keys: [...published].map(([id, key]) => jwk(id, key)) }, 200, SHORT);
      const id = path.slice('keys/'.length);
      const key = published.get(id);
      return key ? json(jwk(id, key), 200, SHORT) : notFound();
    }

    if (!signing || !named) return notConfigured('open_badges', CORS);
    const cert = UUID.test(path) ? await deps.certificate(path.toLowerCase()) : null;
    if (!cert) return notFound();
    // The media type that section 5.2 asks for. Never cached: the certificate may be revoked.
    return respond(await signBadge(cert, site, signing), 200, 'text/plain; charset=utf-8', 'no-store');
  } catch (e) {
    console.error('open-badges:', e instanceof Error ? e.message : 'unknown error');
    return json({ error: 'server_error' }, 500);
  }
}
