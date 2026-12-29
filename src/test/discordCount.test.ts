import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../../api/discord-count';

const link = (n: number) => `https://discord.com/channels/1/${n}`;
const db = { published: [] as string[], locked: false, fail: false };
let discord: string[] = [];

async function call(urls?: string) {
  const out = { status: 0, body: null as unknown };
  const res = { setHeader() { return this; }, status(c: number) { out.status = c; return this; }, json(b: unknown) { out.body = b; return this; } };
  await handler({ query: urls === undefined ? {} : { urls } } as never, res as never);
  return out;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  Object.assign(db, { published: [link(10), link(11)], locked: false, fail: false });
  discord = [];
  vi.stubEnv('DISCORD_BOT_TOKEN', 'test');
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.host === 'discord.com') { discord.push(url.pathname); return json({ message_count: 7 }); }
    if (url.pathname.endsWith('/admin_settings')) return json(db.locked ? [{ value: '{"v":1,"enabled":true}' }] : []);
    if (db.fail) return json({ code: 'XX000', message: 'down' }, 500);
    expect(url.searchParams.get('is_published')).toBe('eq.true');
    const asked = url.searchParams.get('discord_url')!;
    return json(db.published.filter((u) => asked.includes(u)).map((discord_url) => ({ discord_url })));
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('/api/discord-count', () => {
  it('answers only for threads that a published post links to', async () => {
    expect(await call([link(10), link(99), 'https://evil.test/discord.com/channels/1/11'].join(','))).toEqual({
      status: 200, body: { [link(10)]: 7, [link(99)]: null, 'https://evil.test/discord.com/channels/1/11': null },
    });
    expect(discord).toEqual(['/api/v10/channels/10']);
  });

  it('looks up at most 100 threads, each once', async () => {
    db.published = Array.from({ length: 150 }, (_, i) => link(1000 + i));
    await call([...db.published, ...db.published].join(','));
    expect(discord).toHaveLength(100);
  });

  it('asks Discord nothing when the site is locked, the posts cannot be read or nothing is asked for', async () => {
    db.locked = true;
    expect((await call(link(10))).status).toBe(503);
    db.locked = false; db.fail = true;
    expect((await call(link(10))).status).toBe(502);
    expect((await call()).status).toBe(400);
    expect(discord).toEqual([]);
  });
});
