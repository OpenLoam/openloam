import { describe, expect, it } from 'vitest';
import { ApiError, createProjectApi, createSupabaseApi, createVercelApi } from '../../scripts/setup/install-api.mjs';

const res = (status: number, body?: unknown) => ({ status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

describe('install-api', () => {
  it('sends the token in the header and never in the error message', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    const api = createSupabaseApi({ token: 'sbp_SECRET', fetch: (async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, headers: init.headers });
      return res(401, { message: 'Unauthorized' });
    }) as never });
    const err = await api.listProjects().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as Error).message).toMatch(/401/);
    expect((err as Error).message).not.toContain('sbp_SECRET');
    expect(seen[0].headers.authorization).toBe('Bearer sbp_SECRET');
    expect(seen[0].url).toBe('https://api.supabase.com/v1/projects');
  });

  it('explains a rejected Supabase token in plain words, but not other errors', async () => {
    const mk = (status: number, token = 'eyJWRONG') => createSupabaseApi({ token, fetch: (async () => res(status, { message: 'JWT could not be decoded' })) as never });
    const err = (await mk(401).listProjects().catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/^Supabase did not accept the access token/);
    expect(err.message).toContain('sbp_');
    expect(err.message).toContain('https://supabase.com/dashboard/account/tokens');
    expect(err.message).toContain('answered 401');
    expect(err.message).not.toContain('eyJWRONG');
    expect(err.message).toContain('does not start with sbp_');
    await expect(mk(401, 'sbp_old').listProjects()).rejects.not.toThrow(/does not start with/);
    await expect(mk(500).listProjects()).rejects.toThrow(/^Supabase GET \/v1\/projects answered 500/);
  });

  it('explains a rejected Vercel token, but not a 403 with another cause', async () => {
    const mk = (status: number, error: unknown) => createVercelApi({ token: 'WRONG', team: '', fetch: (async () => res(status, { error })) as never });
    await expect(mk(403, { code: 'forbidden', invalidToken: true }).getProject('p')).rejects.toThrow(/^Vercel did not accept the token/);
    await expect(mk(401, { code: 'unauthorized' }).getProject('p')).rejects.toThrow(/^Vercel did not accept the token/);
    await expect(mk(403, { code: 'forbidden' }).getProject('p')).rejects.toThrow(/^Vercel GET .* answered 403/);
  });

  it('createUser: 422 email_exists means the account exists; other 422 are errors', async () => {
    const mk = (body: unknown) => createProjectApi({ url: 'https://p.supabase.co', serviceKey: 'k', anonKey: 'a', fetch: (async () => res(422, body)) as never });
    expect(await mk({ error_code: 'email_exists' }).createUser('a@x.test')).toEqual({ created: false });
    await expect(mk({ error_code: 'weak_password' }).createUser('a@x.test')).rejects.toThrow(/422/);
  });

  it('createUser sends no password', async () => {
    let body = '';
    const api = createProjectApi({ url: 'https://p.supabase.co', serviceKey: 'k', anonKey: 'a', fetch: (async (_u: string, init: { body: string }) => { body = init.body; return res(200, { id: 'u' }); }) as never });
    await api.createUser('a@x.test');
    expect(JSON.parse(body)).toEqual({ email: 'a@x.test', email_confirm: true });
  });

  it('Vercel: team id becomes teamId, slug becomes slug, and upsert is used for environment variables', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => { urls.push(url); return res(200, {}); }) as never;
    await createVercelApi({ token: 't', team: 'team_abc', fetch: f }).upsertEnv('prj', []);
    await createVercelApi({ token: 't', team: 'mitt-team', fetch: f }).getProject('p');
    expect(urls[0]).toContain('upsert=true');
    expect(urls[0]).toContain('teamId=team_abc');
    expect(urls[1]).toContain('slug=mitt-team');
  });
});
