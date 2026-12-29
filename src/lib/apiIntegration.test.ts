import { describe, it, expect, afterEach } from 'vitest';
import { notConfiguredBody, sendNotConfigured } from '../../api/_integration';

describe('api/_integration', () => {
  it('gives 503 and the default body', () => {
    const calls: { status?: number; body?: unknown } = {};
    const res = {
      status(code: number) { calls.status = code; return this; },
      json(b: unknown) { calls.body = b; return this; },
    };
    sendNotConfigured(res as never, 'discord');
    expect(calls.status).toBe(503);
    expect(calls.body).toEqual({ error: 'integration_not_configured', integration: 'discord' });
    expect(notConfiguredBody('stripe')).toEqual({ error: 'integration_not_configured', integration: 'stripe' });
  });
});

describe('api/discord-dm', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  function call(headers: Record<string, string>) {
    const out: { status?: number; body?: unknown } = {};
    const res = {
      status(code: number) { out.status = code; return this; },
      json(b: unknown) { out.body = b; return this; },
    };
    return import('../../api/discord-dm').then(async (m) => {
      await m.default({ method: 'POST', headers, body: {} } as never, res as never);
      return out;
    });
  }

  it('missing INTERNAL_API_SECRET ⇒ 503, even without header', async () => {
    delete process.env.INTERNAL_API_SECRET;
    const r = await call({});
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ error: 'integration_not_configured', integration: 'discord' });
  });

  it('wrong or missing header ⇒ 401', async () => {
    process.env.INTERNAL_API_SECRET = 'hemlig';
    expect((await call({})).status).toBe(401);
    expect((await call({ 'x-internal-secret': 'fel' })).status).toBe(401);
  });
});
