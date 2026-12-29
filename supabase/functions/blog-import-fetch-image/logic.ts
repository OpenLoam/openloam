// Fetching an image from an external site during blog import, with SSRF protection.
// Pure logic: DNS lookup and fetch are injected so everything can be tested without a network.
//
// Rules (all must hold, for every hop):
// - only http/https, default port (80/443), no credentials in the URL
// - the hostname is looked up; ALL addresses must be public (private, loopback,
//   link-local, ULA, CGNAT, multicast, documentation, metadata, IPv4-mapped … are denied)
// - redirects are followed manually, at most MAX_REDIRECTS, and every target is checked again
// - timeout and size cap (even without Content-Length)
// - only the image types below: file extension, Content-Type and the file's first bytes must match
//
// The image types are the image selection from ALLOWED_EXTENSIONS in src/lib/courseExport/assets.ts
// (never svg/html). Keep in sync; the test src/test/blogFetchImageTypes.test.ts compares.

export const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

export const MAX_BYTES = 15 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const TIMEOUT_MS = 15_000;
export const MAX_URL_LENGTH = 2000;

export type FetchErrorCode =
  | 'invalid_url'
  | 'blocked_address'
  | 'dns_failed'
  | 'too_many_redirects'
  | 'bad_status'
  | 'bad_type'
  | 'too_large'
  | 'fetch_failed';

export class FetchImageError extends Error {
  constructor(public code: FetchErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export type ResolveDns = (host: string, type: 'A' | 'AAAA') => Promise<string[]>;

export type FetchedImage = { bytes: Uint8Array; ext: string; mime: string; finalUrl: string };

// ---------- IP addresses ----------

function parseIPv4(s: string): number[] | null {
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** IPv6 to eight 16-bit numbers (supports `::` and an embedded IPv4 at the end). */
function parseIPv6(input: string): number[] | null {
  let s = input.replace(/^\[|\]$/g, '').toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(':')) return null;
  // An embedded IPv4 at the end (::ffff:1.2.3.4) is rewritten to two hex groups.
  const lastColon = s.lastIndexOf(':');
  const lastPart = s.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    const v4 = parseIPv4(lastPart);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toNums = (h: string) => (h === '' ? [] : h.split(':').map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN)));
  const head = toNums(halves[0]);
  const rest = halves.length === 2 ? toNums(halves[1]) : [];
  if ([...head, ...rest].some((n) => Number.isNaN(n))) return null;
  const total = head.length + rest.length;
  if (halves.length === 1) return total === 8 ? head : null;
  if (total > 7) return null;
  return [...head, ...new Array(8 - total).fill(0), ...rest];
}

function isPublicIPv4(o: number[]): boolean {
  const [a, b, c] = o;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local, the cloud's metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

function isPublicIPv6(h: number[]): boolean {
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d): judge the IPv4 part
  // – but ::/96 and ::ffff:0:0/96 are denied entirely for safety.
  if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0 || h[5] === 0xffff)) return false;
  // Only global unicast 2000::/3 is allowed.
  if ((h[0] & 0xe000) !== 0x2000) return false;
  if (h[0] === 0x2001 && h[1] < 0x0200) return false; // 2001::/23 (Teredo, benchmarking etc.)
  if (h[0] === 0x2001 && h[1] === 0x0db8) return false; // documentation
  if (h[0] === 0x2002) return false; // 6to4 (can carry a private IPv4)
  if (h[0] === 0x3fff && h[1] < 0x1000) return false; // documentation 3fff::/20
  return true;
}

/** True only for public unicast addresses. Anything that cannot be parsed ⇒ false. */
export function isPublicAddress(addr: string): boolean {
  const v4 = parseIPv4(addr);
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(addr);
  if (v6) return isPublicIPv6(v6);
  return false;
}

// ---------- URL and host ----------

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet'];

/** Checks the URL (not the addresses). Gives the parsed URL or throws `invalid_url`. */
export function checkUrl(raw: string): URL {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) throw new FetchImageError('invalid_url');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchImageError('invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchImageError('invalid_url', 'scheme');
  if (url.username || url.password) throw new FetchImageError('invalid_url', 'credentials');
  if (url.port !== '' && !((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443'))) {
    throw new FetchImageError('invalid_url', 'port');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new FetchImageError('blocked_address', host);
  }
  return url;
}

/** Looks up the host and requires every address to be public. IP literals are checked directly. */
export async function checkHost(url: URL, resolveDns: ResolveDns): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (parseIPv4(host) || host.includes(':')) {
    if (!isPublicAddress(host)) throw new FetchImageError('blocked_address', host);
    return;
  }
  // Numeric forms that the URL parser has not normalized (e.g. an integer) are denied.
  if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) throw new FetchImageError('blocked_address', host);
  const settled = await Promise.allSettled([resolveDns(host, 'A'), resolveDns(host, 'AAAA')]);
  const addrs = settled.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (addrs.length === 0) throw new FetchImageError('dns_failed', host);
  for (const a of addrs) if (!isPublicAddress(a)) throw new FetchImageError('blocked_address', `${host} → ${a}`);
}

// ---------- type ----------

function extOf(url: URL): string {
  const name = decodeURIComponentSafe(url.pathname.split('/').pop() ?? '');
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The file's first bytes, so that e.g. HTML with an image extension is never let through. */
export function sniffImage(b: Uint8Array): string | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return null;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) throw new FetchImageError('too_large');
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new FetchImageError('too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

// ---------- fetching ----------

export async function fetchImageSafely(
  rawUrl: string,
  deps: { fetch: typeof fetch; resolveDns: ResolveDns; timeoutMs?: number; maxBytes?: number },
): Promise<FetchedImage> {
  const signal = AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS);
  let url = checkUrl(rawUrl);
  for (let hop = 0; ; hop++) {
    await checkHost(url, deps.resolveDns);
    let res: Response;
    try {
      res = await deps.fetch(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif', 'User-Agent': 'BlogImport/1.0' },
      });
    } catch (e) {
      throw new FetchImageError('fetch_failed', e instanceof Error ? e.name : undefined);
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const location = res.headers.get('location');
      if (!location) throw new FetchImageError('bad_status', String(res.status));
      if (hop >= MAX_REDIRECTS) throw new FetchImageError('too_many_redirects');
      let next: string;
      try {
        next = new URL(location, url).toString();
      } catch {
        throw new FetchImageError('invalid_url', 'location');
      }
      url = checkUrl(next); // and checkHost in the next round
      continue;
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => {});
      throw new FetchImageError('bad_status', String(res.status));
    }
    const ext = extOf(url);
    const extMime = IMAGE_TYPES[ext];
    const ctype = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!extMime || ctype !== extMime) {
      await res.body?.cancel().catch(() => {});
      throw new FetchImageError('bad_type', `${ext} ${ctype}`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await readCapped(res, deps.maxBytes ?? MAX_BYTES);
    } catch (e) {
      if (e instanceof FetchImageError) throw e;
      throw new FetchImageError('fetch_failed', 'body');
    }
    if (sniffImage(bytes) !== extMime) throw new FetchImageError('bad_type', 'content');
    return { bytes, ext: ext === 'jpeg' ? 'jpg' : ext, mime: extMime, finalUrl: url.toString() };
  }
}

/** HTTP status per error code (the response to the browser reveals no addresses). */
export function statusFor(code: FetchErrorCode): number {
  switch (code) {
    case 'invalid_url':
    case 'blocked_address':
    case 'bad_type':
    case 'too_large':
    case 'too_many_redirects':
      return 422;
    default:
      return 502;
  }
}
