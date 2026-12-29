// Deno test: deno test --allow-env supabase/functions/blog-import-fetch-image/
// Mocks fetch and DNS; no network.
import { assert, assertEquals, assertFalse, assertRejects } from 'jsr:@std/assert@1';
import { checkUrl, FetchImageError, fetchImageSafely, isPublicAddress, MAX_REDIRECTS, type ResolveDns } from './logic.ts';
import { createHandler, MAX_URLS_PER_CALL } from './handler.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const HTML = new TextEncoder().encode('<html><script>alert(1)</script></html>');

type Route = { status?: number; headers?: Record<string, string>; body?: Uint8Array };

function world(dns: Record<string, string[]>, routes: Record<string, Route>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const resolveDns: ResolveDns = (host, type) => {
    const all = dns[host];
    if (!all) return Promise.reject(new Error('NXDOMAIN'));
    return Promise.resolve(all.filter((a) => (type === 'A' ? !a.includes(':') : a.includes(':'))));
  };
  const fetchFn = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const r = routes[url];
    if (!r) return Promise.resolve(new Response('nope', { status: 404 }));
    return Promise.resolve(new Response((r.body ?? null) as BodyInit | null, { status: r.status ?? 200, headers: r.headers ?? {} }));
  }) as typeof fetch;
  return { calls, deps: { fetch: fetchFn, resolveDns } };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return e instanceof FetchImageError ? e.code : `other:${e}`;
  }
};

Deno.test('isPublicAddress: public addresses', () => {
  for (const a of ['93.184.216.34', '8.8.8.8', '2606:4700::1111', '2a00:1450:4001:80b::200e']) assert(isPublicAddress(a), a);
});

Deno.test('isPublicAddress: private, loopback, link-local, metadata, ULA, mapped', () => {
  for (const a of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1',
    '2001:db8::1', '2002:7f00:1::1', '2001::1', 'nonsense', '1.2.3', '256.1.1.1',
  ]) assertFalse(isPublicAddress(a), a);
});

Deno.test('checkUrl: scheme, port, credentials, localhost', () => {
  for (const u of [
    'ftp://example.com/a.png', 'file:///etc/passwd', 'javascript:alert(1)', 'data:image/png;base64,AA',
    'https://user:pw@example.com/a.png', 'https://example.com:8443/a.png', 'http://example.com:22/a.png',
    'http://localhost/a.png', 'http://foo.localhost/a.png', 'http://metadata.google.internal/a.png', '',
  ]) assertRejects(() => Promise.resolve().then(() => checkUrl(u)), FetchImageError, undefined, u);
  assertEquals(checkUrl('https://example.com:443/a.png').hostname, 'example.com');
});

Deno.test('fetches a public image', async () => {
  const { deps, calls } = world({ 'old.example': ['93.184.216.34'] }, {
    'https://old.example/wp-content/uploads/a.png': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  const img = await fetchImageSafely('https://old.example/wp-content/uploads/a.png', deps);
  assertEquals(img.mime, 'image/png');
  assertEquals(img.bytes, PNG);
  assertEquals(calls[0].init?.redirect, 'manual');
});

Deno.test('jpeg extension becomes jpg', async () => {
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, {
    'https://old.example/b.JPEG': { headers: { 'content-type': 'image/jpeg; charset=binary' }, body: JPG },
  });
  assertEquals((await fetchImageSafely('https://old.example/b.JPEG', deps)).ext, 'jpg');
});

Deno.test('denies a host that points to a private address (and never calls fetch)', async () => {
  const { deps, calls } = world({ 'evil.example': ['10.0.0.5'] }, {});
  assertEquals(await code(fetchImageSafely('https://evil.example/a.png', deps)), 'blocked_address');
  assertEquals(calls.length, 0);
});

Deno.test('denies if any of the addresses is private (A + AAAA)', async () => {
  const { deps } = world({ 'mixed.example': ['93.184.216.34', '::1'] }, {});
  assertEquals(await code(fetchImageSafely('https://mixed.example/a.png', deps)), 'blocked_address');
});

Deno.test('denies IP literals: metadata, IPv6 loopback, mapped', async () => {
  const { deps } = world({}, {});
  for (const u of ['http://169.254.169.254/latest/a.png', 'http://[::1]/a.png', 'http://[::ffff:127.0.0.1]/a.png', 'http://2130706433/a.png', 'http://0x7f000001/a.png']) {
    assertEquals(await code(fetchImageSafely(u, deps)), 'blocked_address', u);
  }
});

Deno.test('DNS error ⇒ dns_failed', async () => {
  const { deps } = world({}, {});
  assertEquals(await code(fetchImageSafely('https://missing.example/a.png', deps)), 'dns_failed');
});

Deno.test('redirect to a private address is denied before it is fetched', async () => {
  const { deps, calls } = world({ 'old.example': ['93.184.216.34'], 'internal.example': ['192.168.0.10'] }, {
    'https://old.example/a.png': { status: 302, headers: { location: 'http://internal.example/a.png' } },
    'http://internal.example/a.png': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  assertEquals(await code(fetchImageSafely('https://old.example/a.png', deps)), 'blocked_address');
  assertEquals(calls.map((c) => c.url), ['https://old.example/a.png']);
});

Deno.test('redirect to the metadata IP and to another scheme is denied', async () => {
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, {
    'https://old.example/a.png': { status: 301, headers: { location: 'http://169.254.169.254/a.png' } },
    'https://old.example/b.png': { status: 307, headers: { location: 'file:///etc/passwd' } },
  });
  assertEquals(await code(fetchImageSafely('https://old.example/a.png', deps)), 'blocked_address');
  assertEquals(await code(fetchImageSafely('https://old.example/b.png', deps)), 'invalid_url');
});

Deno.test('public redirect is followed (relative Location)', async () => {
  const { deps } = world({ 'old.example': ['93.184.216.34'], 'cdn.example': ['2606:4700::1111'] }, {
    'http://old.example/a.png': { status: 301, headers: { location: 'https://cdn.example/x/a.png' } },
    'https://cdn.example/x/a.png': { status: 302, headers: { location: '/y/a.png' } },
    'https://cdn.example/y/a.png': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  const img = await fetchImageSafely('http://old.example/a.png', deps);
  assertEquals(img.finalUrl, 'https://cdn.example/y/a.png');
});

Deno.test('too many redirects', async () => {
  const routes: Record<string, Route> = {};
  for (let i = 0; i <= MAX_REDIRECTS + 1; i++) routes[`https://old.example/${i}.png`] = { status: 302, headers: { location: `/${i + 1}.png` } };
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, routes);
  assertEquals(await code(fetchImageSafely('https://old.example/0.png', deps)), 'too_many_redirects');
});

Deno.test('wrong type: svg, html with an image extension, wrong content-type', async () => {
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, {
    'https://old.example/a.svg': { headers: { 'content-type': 'image/svg+xml' }, body: new TextEncoder().encode('<svg/>') },
    'https://old.example/fake.png': { headers: { 'content-type': 'image/png' }, body: HTML },
    'https://old.example/b.png': { headers: { 'content-type': 'text/html' }, body: PNG },
    'https://old.example/c.png': { headers: { 'content-type': 'image/jpeg' }, body: JPG },
    'https://old.example/noext': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  for (const p of ['a.svg', 'fake.png', 'b.png', 'c.png', 'noext']) {
    assertEquals(await code(fetchImageSafely(`https://old.example/${p}`, deps)), 'bad_type', p);
  }
});

Deno.test('size cap: Content-Length and streamed body', async () => {
  const big = new Uint8Array(2000);
  big.set(PNG);
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, {
    'https://old.example/a.png': { headers: { 'content-type': 'image/png', 'content-length': '999999999' }, body: PNG },
    'https://old.example/b.png': { headers: { 'content-type': 'image/png' }, body: big },
  });
  assertEquals(await code(fetchImageSafely('https://old.example/a.png', deps)), 'too_large');
  assertEquals(await code(fetchImageSafely('https://old.example/b.png', { ...deps, maxBytes: 1000 })), 'too_large');
});

Deno.test('status other than 200 ⇒ bad_status', async () => {
  const { deps } = world({ 'old.example': ['93.184.216.34'] }, {});
  assertEquals(await code(fetchImageSafely('https://old.example/a.png', deps)), 'bad_status');
});

// ---------- handler ----------

function handler(opts: { auth?: 'ok' | 'forbidden' | 'no_token'; enabled?: boolean } = {}) {
  const { deps } = world({ 'old.example': ['93.184.216.34'], 'evil.example': ['127.0.0.1'] }, {
    'https://old.example/a.png': { headers: { 'content-type': 'image/png' }, body: PNG },
  });
  return createHandler({
    ...deps,
    requireAdmin: () => Promise.resolve(
      opts.auth === 'forbidden' ? { ok: false, reason: 'forbidden' } : opts.auth === 'no_token' ? { ok: false, reason: 'no_token' } : { ok: true, userId: 'u', isAdmin: true, isInstructor: false } as never,
    ),
    env: (n) => (n === 'BLOG_IMAGE_FETCH' && opts.enabled !== false ? 'on' : undefined),
  });
}
const post = (body: unknown) => new Request('https://fn/', { method: 'POST', body: JSON.stringify(body) });

Deno.test('handler: admin only', async () => {
  assertEquals((await handler({ auth: 'no_token' })(post({ urls: ['https://old.example/a.png'] }))).status, 401);
  assertEquals((await handler({ auth: 'forbidden' })(post({ urls: ['https://old.example/a.png'] }))).status, 403);
});

Deno.test('handler: without BLOG_IMAGE_FETCH ⇒ 503 integration_not_configured', async () => {
  const res = await handler({ enabled: false })(post({ urls: ['https://old.example/a.png'] }));
  assertEquals(res.status, 503);
  assertEquals((await res.json()).error, 'integration_not_configured');
});

Deno.test('handler: limit per call and invalid body', async () => {
  const urls = Array.from({ length: MAX_URLS_PER_CALL + 1 }, (_, i) => `https://old.example/${i}.png`);
  assertEquals((await handler()(post({ urls }))).status, 400);
  assertEquals((await handler()(post({ urls: 'x' }))).status, 400);
  assertEquals((await handler()(new Request('https://fn/', { method: 'POST', body: '{' }))).status, 400);
});

Deno.test('handler: result per image, no addresses in the error', async () => {
  const res = await handler()(post({ urls: ['https://old.example/a.png', 'https://evil.example/a.png'] }));
  assertEquals(res.status, 200);
  const { results } = await res.json();
  assertEquals(results[0].ok, true);
  assertEquals(results[0].mime, 'image/png');
  assertEquals(Uint8Array.from(atob(results[0].data), (c) => c.charCodeAt(0)), PNG);
  assertEquals(results[1], { url: 'https://evil.example/a.png', ok: false, error: 'blocked_address' });
});
