import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import handler from '../../api/badges';
import { buildKeyFile, isInside, oldKeysValue, parseArgs, safeTarget, writePrivate } from '../../scripts/setup/badge-key.mjs';
import { OPTIONAL_EDGE_SECRETS } from '../../scripts/setup/install-lib.mjs';
import { loadKeys, OLD_KEYS_ENV, PRIVATE_KEY_ENV } from '../../supabase/functions/open-badges/keys';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('scripts/setup/badge-key.mjs', () => {
  const read = (file: string) => {
    const values = Object.fromEntries(file.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    return (name: string) => values[name] as string | undefined;
  };

  it('makes keys that the edge function can use, and keeps the published ones when rotating', async () => {
    // Made in memory while the test runs, never written anywhere.
    const first = await loadKeys(read(buildKeyFile(null)));
    expect(first.signing).not.toBeNull();
    const published = { keys: [...first.published].map(([id, key]) => ({ ...key, kid: id, d: 'never' })) };
    const second = await loadKeys(read(buildKeyFile(published)));
    expect([...second.published.keys()]).toEqual([second.signing!.id, first.signing!.id]);
    expect(Buffer.from(oldKeysValue(published), 'base64').toString()).not.toContain('never');
  });

  it('refuses a rotation without published keys, other addresses and unknown arguments', () => {
    for (const jwks of [null, {}, { keys: [] }, { keys: [{ kty: 'EC' }] }]) expect(() => oldKeysValue(jwks)).toThrow();
    expect(parseArgs(['--out', '/x/k.env', '--rotate', 'https://a.example'])).toEqual({ out: '/x/k.env', rotate: 'https://a.example' });
    for (const argv of [[], ['--out'], ['--rotate', 'https://a.example'], ['--out', 'x', '--rotate', 'http://a.example'], ['--out', 'x', '--print', 'y']]) {
      expect(() => parseArgs(argv)).toThrow();
    }
  });

  it('knows what is inside the repository', () => {
    expect([isInside('/a/repo', '/a/repo/x/k.env'), isInside('/a/repo', '/a/repo/..k.env')]).toEqual([true, true]);
    expect([isInside('/a/repo', '/a/k.env'), isInside('/a/repo', '/a/repo2/k.env')]).toEqual([false, false]);
  });

  describe('the file', () => {
    let root: string;
    const inside = (...parts: string[]) => join(root, ...parts);
    beforeEach(() => {
      root = realpathSync.native(mkdtempSync(join(tmpdir(), 'badge-key-')));
      for (const dir of ['Repo/sub', 'main/.git', 'main/worktrees/a/sub', 'free/dir']) mkdirSync(inside(dir), { recursive: true });
      writeFileSync(inside('main/worktrees/a/.git'), 'gitdir: x');
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    it('is accepted outside every repository', () => {
      expect(safeTarget(inside('free/dir/k.env'), inside('Repo'))).toBe(inside('free/dir/k.env'));
    });

    it('is refused in the repository, also through a link', () => {
      symlinkSync(inside('Repo/sub'), inside('free/link'));
      for (const path of ['Repo/k.env', 'Repo/sub/k.env', 'free/link/k.env']) {
        expect(() => safeTarget(inside(path), inside('Repo'))).toThrow('outside the repository');
      }
    });

    it('is refused with another letter case, where the file system ignores it', ({ skip }) => {
      if (!existsSync(inside('repo'))) skip();
      expect(() => safeTarget(inside('rEPO/SUB/k.env'), inside('Repo'))).toThrow('outside the repository');
      expect(() => safeTarget(inside('Repo/k.env'), inside('REPO'))).toThrow('outside the repository');
    });

    it('is refused in the main checkout and in a worktree', () => {
      for (const path of ['main/k.env', 'main/worktrees/k.env', 'main/worktrees/a/k.env', 'main/worktrees/a/sub/k.env']) {
        expect(() => safeTarget(inside(path), inside('Repo'))).toThrow('git repository');
      }
      rmSync(inside('main/.git'), { recursive: true });
      expect(() => safeTarget(inside('main/worktrees/a/sub/k.env'), inside('Repo'))).toThrow('git repository'); // .git as a file
    });

    it('can only be read by the owner, and is never overwritten', () => {
      const path = inside('free/dummy.txt');
      writePrivate(path, 'dummy text');
      if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(() => writePrivate(path, 'other text')).toThrow('EEXIST');
      expect(readFileSync(path, 'utf8')).toBe('dummy text');
    });
  });

  it('uses the names that the function reads and the setup script passes on', () => {
    expect(OPTIONAL_EDGE_SECRETS).toEqual(expect.arrayContaining([PRIVATE_KEY_ENV, OLD_KEYS_ENV]));
    expect(read(buildKeyFile(null))(PRIVATE_KEY_ENV)).toMatch(/^[A-Za-z0-9+/=]+$/);
  });
});

describe('api/badges', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test/');
    vi.stubGlobal('fetch', fetchMock.mockReset().mockImplementation(async () => new Response('a.b.c', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Other': '1' } })));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  async function call(path: unknown, method = 'GET') {
    const out: { status?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
    const res = {
      setHeader(k: string, v: string) { out.headers[k] = v; },
      status(code: number) { out.status = code; return this; },
      json(b: unknown) { out.body = b; return this; },
      send(b: unknown) { out.body = b; return this; },
    };
    await handler({ method, query: { path } } as never, res as never);
    return out;
  }

  it('passes the documents on unchanged, readable for any validator', async () => {
    const out = await call(ID);
    expect(fetchMock.mock.calls[0][0]).toBe(`https://db.test/functions/v1/open-badges/${ID}`);
    expect(out).toMatchObject({ status: 200, body: 'a.b.c' });
    expect(out.headers).toEqual({ 'Access-Control-Allow-Origin': '*', 'X-Robots-Tag': 'noindex', 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    for (const path of ['issuer', 'keys', `keys/${'a'.repeat(43)}`]) expect((await call(path)).status).toBe(200);
  });

  it('never asks for anything but badges, and only reads', async () => {
    for (const path of [undefined, '', 'status', '../design-mcp', `${ID}/../../x`, `${ID}?x=1`, 'keys/a', '//evil.example', ['keys', 'x']]) {
      expect((await call(path)).status).toBe(404);
    }
    expect((await call(ID, 'POST')).status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the status of the edge function, and gives 502/503 when it cannot be reached', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    expect((await call(ID)).status).toBe(404);
    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect((await call(ID)).status).toBe(502);
    vi.stubEnv('VITE_SUPABASE_URL', '');
    expect((await call(ID)).status).toBe(503);
  });

  it('comes before the rewrite that sends everything to the app', () => {
    const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: { source: string; destination: string }[] };
    const badges = rewrites.findIndex((r: { source: string }) => r.source === '/badges/(.*)');
    expect(rewrites[badges]).toEqual({ source: '/badges/(.*)', destination: '/api/badges?path=$1' });
    expect(badges).toBeLessThan(rewrites.findIndex((r: { destination: string }) => r.destination === '/index.html'));
  });
});
