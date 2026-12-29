import type { VercelRequest, VercelResponse } from './_http.js';

// Open Badges: /badges/* on the site's own domain (rewrite in vercel.json), passed on to the edge
// function open-badges. The addresses are written into every badge, so they must show who the issuer is and
// must not change if the site moves to another Supabase project. Only public documents, also in locked mode.

const PATH = /^(issuer|keys|keys\/[A-Za-z0-9_-]{43}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const path = String(req.query.path ?? '').replace(/\/$/, '');
  if (!PATH.test(path)) return res.status(404).json({ error: 'not_found' });
  const base = process.env.VITE_SUPABASE_URL?.replace(/\/+$/, '');
  if (!base) return res.status(503).json({ error: 'integration_not_configured', integration: 'open_badges' });

  try {
    const upstream = await fetch(`${base}/functions/v1/open-badges/${path}`, { signal: AbortSignal.timeout(10_000) });
    const body = await upstream.text();
    for (const name of ['Content-Type', 'Cache-Control']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    return res.status(upstream.status).send(body);
  } catch {
    return res.status(502).json({ error: 'unavailable' });
  }
}
