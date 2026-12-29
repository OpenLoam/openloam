import { describe, expect, it } from 'vitest';
import { isOutdated, placeProposals, type AiProposal } from './aiProposals';

const page = (id: string, lang: string, over = {}) => ({ id, slug: id.slice(0, 1), lang, system_key: null as string | null, ...over });
const mark = (id: string, itemId: string, lang: string) => ({ id, itemId, lang });

describe('where a proposal belongs', () => {
  it('with its page, with the version in its language, or as a new version', () => {
    const start = page('s1', 'sv', { slug: 'system-start', system_key: 'start' });
    const a = page('a1', 'sv');
    const b = page('b1', 'sv');
    const bEn = page('b2', 'en');
    const pages = [start, a, b, bEn, page('a-other', 'en', { slug: 'other' }), page('a3', 'en', { system_key: 'om' })];
    const { byPage, versions } = placeProposals([mark('1', 'a1', 'sv'), mark('2', 'b1', 'en'), mark('3', 's1', 'en'), mark('4', 'a1', 'en'), mark('5', 'gone', 'sv'), mark('6', 'a1', 'sv')], pages);
    expect(Object.fromEntries(Object.entries(byPage).map(([k, v]) => [k, v.map((m) => m.id)]))).toEqual({ a1: ['1', '6'], b2: ['2'] });
    expect(versions.map((v) => [v.mark.id, v.source.id])).toEqual([['3', 's1'], ['4', 'a1']]);
  });
});

describe('changed since', () => {
  const proposal = { base: { title: 'A', lang: 'sv', excerpt: null, body: 'x' }, content: { title: 'B', excerpt: 'E', body: 'x' } } as unknown as AiProposal;
  it('counts only what a proposal can change, and null as empty', () => {
    expect(isOutdated(proposal, { title: 'A', body: 'x', slug: 'new', lang: 'en' })).toBe(false);
    expect(isOutdated(proposal, { title: 'A', excerpt: 'New', body: 'x' })).toBe(true);
    expect(isOutdated(proposal, { title: 'A2', excerpt: null, body: 'x' })).toBe(true);
  });
});
