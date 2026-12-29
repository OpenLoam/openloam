import { describe, it, expect } from 'vitest';
import { DEFAULT_TOKENS, type DesignTokens } from '@/lib/designTokens';
import { mergeHeaderNav, reconcileFreshTokens, withHeaderNav } from '@/lib/headerNav';

const tokens = (over: Partial<DesignTokens>): DesignTokens => ({ ...DEFAULT_TOKENS, ...over });

describe('mergeHeaderNav', () => {
  it('takes layout and link style from the source but the color from the base', () => {
    const base = tokens({ header: { style: 'dark' } });
    const source = tokens({ header: { style: 'light', layout: 'logoCenter', linkStyle: 'pill' } });
    expect(mergeHeaderNav(base, source).header).toEqual({ style: 'dark', layout: 'logoCenter', linkStyle: 'pill' });
  });

  it('an unsaved Tema change survives and saved Meny fields win', () => {
    const form = tokens({ header: { style: 'accent', layout: 'standard', linkStyle: 'plain' }, preset: undefined });
    const latest = tokens({ header: { style: 'light', layout: 'linksRight', linkStyle: 'underline' } });
    const merged = mergeHeaderNav(form, latest);
    expect(merged.header).toEqual({ style: 'accent', layout: 'linksRight', linkStyle: 'underline' });
    expect(merged.colors).toBe(form.colors);
  });

  it('omitted fields in the source reset them (default mode)', () => {
    const base = tokens({ header: { style: 'light', layout: 'logoCenter', linkStyle: 'pill' } });
    const source = tokens({ header: { style: 'light' } });
    const merged = mergeHeaderNav(base, source);
    expect('layout' in merged.header).toBe(false);
    expect('linkStyle' in merged.header).toBe(false);
  });
});

describe('withHeaderNav', () => {
  it('changes only layout/link style and keeps the preset and the color', () => {
    const base = tokens({ preset: 'warm', header: { style: 'dark', layout: 'standard' } });
    const next = withHeaderNav(base, { layout: 'logoCenter', linkStyle: 'underline' });
    expect(next.preset).toBe('warm');
    expect(next.header).toEqual({ style: 'dark', layout: 'logoCenter', linkStyle: 'underline' });
    expect(base.header.layout).toBe('standard');
  });
});

describe('reconcileFreshTokens', () => {
  const fresh = tokens({ hero: { ...DEFAULT_TOKENS.hero, overlayOpacity: 0.5 }, header: { style: 'light', layout: 'linksRight' } });

  it('without unsaved changes the whole theme is replaced', () => {
    const old = tokens({});
    const r = reconcileFreshTokens(old, old, fresh);
    expect(r.form).toBe(fresh);
    expect(r.saved).toBe(fresh);
  });

  it('with unsaved changes only the header fields are taken in', () => {
    const saved = tokens({});
    const form = tokens({ header: { style: 'dark' } });
    const r = reconcileFreshTokens(form, saved, fresh);
    expect(r.form.header).toEqual({ style: 'dark', layout: 'linksRight' });
    expect(r.form.hero).toBe(form.hero);
    expect(r.saved.header).toEqual({ style: 'light', layout: 'linksRight' });
  });
});
