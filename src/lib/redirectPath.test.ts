import { describe, expect, it } from 'vitest';
import { isSafeRedirectTarget, looksLikeLegacyPath, normalizeRedirectPath, wordpressIdPath } from './redirectPath';
import { validateRedirectInput } from './blogRedirects';
import { legacyRedirect } from '../../middleware';

describe('normalizeRedirectPath', () => {
  it('takes only the path, decodes, lowercase and without trailing slash', () => {
    expect(normalizeRedirectPath('https://old.example.com/2019/05/Mitt-Inlagg/')).toBe('/2019/05/mitt-inlagg');
    expect(normalizeRedirectPath('/2019/05/h%C3%A4lsa/?utm_source=x')).toBe('/2019/05/hälsa');
    expect(normalizeRedirectPath('/index.php/2019/05/a/')).toBe('/2019/05/a');
    expect(normalizeRedirectPath('//evil.com/x')).toBe('/x'); // values are removed, never `//`
    expect(normalizeRedirectPath('/a//b')).toBe('/a/b');
  });

  it('the start page only with ?p= or ?page_id=', () => {
    expect(normalizeRedirectPath('https://old.se/?p=0123&x=1')).toBe('/?p=123');
    expect(normalizeRedirectPath('/index.php?page_id=7')).toBe('/?page_id=7');
    expect(normalizeRedirectPath('/?p=abc')).toBeNull();
    expect(normalizeRedirectPath('/')).toBeNull();
    expect(normalizeRedirectPath('')).toBeNull();
  });

  it('refuses unsafe characters, other schemes and too long paths', () => {
    expect(normalizeRedirectPath('javascript:alert(1)')).toBeNull();
    expect(normalizeRedirectPath('/a%0Ab')).toBeNull();
    expect(normalizeRedirectPath('/a%5Cb')).toBeNull();
    expect(normalizeRedirectPath(`/${'a'.repeat(600)}`)).toBeNull();
  });
});

describe('target and pattern', () => {
  it('isSafeRedirectTarget lets only internal paths through', () => {
    expect(isSafeRedirectTarget('/blogg/a')).toBe(true);
    expect(isSafeRedirectTarget('/')).toBe(true);
    for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'evil.com', '/a b', '', null, '/a\nb']) {
      expect(isSafeRedirectTarget(bad)).toBe(false);
    }
  });

  it('wordpressIdPath and looksLikeLegacyPath', () => {
    expect(wordpressIdPath('42')).toBe('/?p=42');
    expect(wordpressIdPath('x')).toBeNull();
    expect(looksLikeLegacyPath('/', '?p=12')).toBe(true);
    expect(looksLikeLegacyPath('/', '?utm=1')).toBe(false);
    expect(looksLikeLegacyPath('/2019/05/a/', '')).toBe(true);
    expect(looksLikeLegacyPath('/category/mat/', '')).toBe(true);
    expect(looksLikeLegacyPath('/blogg/a', '')).toBe(false);
    expect(looksLikeLegacyPath('/kurser', '')).toBe(false);
  });

  it('validateRedirectInput', () => {
    expect(validateRedirectInput('https://old.se/2019/a/', '/blogg/a')).toEqual({ ok: true, from: '/2019/a', to: '/blogg/a' });
    expect(validateRedirectInput('/', '/blogg/a')).toEqual({ ok: false, error: 'from_invalid' });
    expect(validateRedirectInput('/gammal', 'https://evil.com')).toEqual({ ok: false, error: 'to_invalid' });
    expect(validateRedirectInput('/gammal', '//evil.com')).toEqual({ ok: false, error: 'to_invalid' });
    expect(validateRedirectInput('/Blogg/A/', '/blogg/a')).toEqual({ ok: false, error: 'same' });
  });
});

describe('middleware: legacyRedirect', () => {
  const env = { supabaseUrl: 'https://proj.supabase.co/', anonKey: 'anon' };
  function fakeFetch(opts: { lock?: unknown; to?: string | null; fail?: boolean }) {
    const calls: string[] = [];
    const fn = (async (input: string) => {
      calls.push(input);
      if (opts.fail) throw new Error('network');
      if (input.includes('admin_settings')) {
        return new Response(JSON.stringify(opts.lock ? [{ value: JSON.stringify(opts.lock) }] : []), { status: 200 });
      }
      return new Response(JSON.stringify(opts.to ? [{ to_path: opts.to }] : []), { status: 200 });
    }) as unknown as typeof fetch;
    return { fn, calls };
  }

  it('gives 301 to an internal target and looks up the normalized key', async () => {
    const { fn, calls } = fakeFetch({ to: '/blogg/a' });
    const res = await legacyRedirect(new Request('https://sajt.se/2019/05/A/'), env, fn);
    expect(res?.status).toBe(301);
    expect(res?.headers.get('location')).toBe('https://sajt.se/sv/blog/a');
    expect(calls[1]).toContain('from_path=eq.%2F2019%2F05%2Fa');
  });

  it('?p= on the start page', async () => {
    const { fn } = fakeFetch({ to: '/blogg/b' });
    const res = await legacyRedirect(new Request('https://sajt.se/?p=12'), env, fn);
    expect(res?.headers.get('location')).toBe('https://sajt.se/sv/blog/b');
  });

  it('lets through: ordinary pages without a call, locked mode, external target, errors and missing configuration', async () => {
    const plain = fakeFetch({ to: '/blogg/a' });
    expect(await legacyRedirect(new Request('https://sajt.se/'), env, plain.fn)).toBeUndefined();
    expect(await legacyRedirect(new Request('https://sajt.se/kurser'), env, plain.fn)).toBeUndefined();
    expect(plain.calls).toHaveLength(0);

    const locked = fakeFetch({ to: '/blogg/a', lock: { v: 1, enabled: true } });
    expect(await legacyRedirect(new Request('https://sajt.se/?p=1'), env, locked.fn)).toBeUndefined();

    for (const to of ['//evil.com', 'https://evil.com', '/\\evil.com']) {
      expect(await legacyRedirect(new Request('https://sajt.se/?p=1'), env, fakeFetch({ to }).fn)).toBeUndefined();
    }
    expect(await legacyRedirect(new Request('https://sajt.se/?p=1'), env, fakeFetch({ fail: true }).fn)).toBeUndefined();
    expect(await legacyRedirect(new Request('https://sajt.se/?p=1'), {}, fakeFetch({ to: '/blogg/a' }).fn)).toBeUndefined();
  });
});
