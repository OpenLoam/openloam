import { describe, expect, it } from 'vitest';
import { diffBlocks, diffLines, htmlLines, losesLook, newFilms } from './proposalDiff';

const doc = (...blocks: unknown[]) => ({ v: 2, blocks });
const cta = (id: string, heading: string, more = {}) => ({ id, type: 'cta', props: { heading }, ...more });
const short = (before: unknown, after: unknown) => diffBlocks(before, after).map((c) => [c.kind, c.rawType, c.warnings, c.fields.map((f) => [f.name, f.before, f.after])]);

describe('lines', () => {
  it('shows what is removed and added, in order', () => {
    expect(diffLines('a\nb\nc\nd', 'a\nx\nc\nd\ne').map((l) => `${l.kind[0]}${l.text}`)).toEqual(['sa', 'rb', 'ax', 'sc', 'sd', 'ae']);
    expect(diffLines('', 'a')).toEqual([{ kind: 'added', text: 'a' }]);
    expect(diffLines('a', '')).toEqual([{ kind: 'removed', text: 'a' }]);
    expect(diffLines('a\na', 'a').map((l) => l.kind)).toEqual(['same', 'removed']);
    expect(diffLines('', '')).toEqual([]);
  });

  it('copes with a very long text', () => {
    const text = (s: string) => Array.from({ length: 3000 }, (_, i) => `${s}${i}`).join('\n');
    expect(diffLines(text('a'), text('b'))).toHaveLength(6000);
  });

  it('writes out what does not show in a text: where links go, pictures and embeds', () => {
    expect(htmlLines('<h2>T</h2><p>Read <a href="https://a.test">this</a><br>now</p><ul><li><p>One</p></li></ul><img src="/x.png" alt="Alt"><iframe src="https://v.test"></iframe><div data-html="x"><iframe src="https://w.test"></iframe></div>').split('\n'))
      .toEqual(['## T', 'Read this (https://a.test)', 'now', '-', 'One', '[/x.png | Alt]', '[<iframe> https://v.test]', '[<div> https://w.test]'].filter((l) => l !== '-'));
    expect(htmlLines('<a href="https://a.test">x</a>')).not.toBe(htmlLines('<a href="https://b.test">x</a>'));
    expect(htmlLines(null)).toBe('');
    expect([losesLook('<p style="x">a</p>', '<p>a</p>'), losesLook('<p>a</p>', '<p>a</p>')]).toEqual([true, false]);
  });
});

describe('blocks', () => {
  it('added, removed, changed and moved, by id', () => {
    const before = doc(cta('a', 'A'), cta('b', 'B'), cta('c', 'C'), cta('d', 'D'));
    const after = doc(cta('d', 'D'), cta('a', 'A2'), cta('n', 'New'), cta('c', 'C'));
    expect(short(before, after)).toEqual([
      ['moved', 'cta', [], []],
      ['changed', 'cta', [], [['heading', 'A', 'A2']]],
      ['added', 'cta', [], [['heading', '', 'New']]],
      ['removed', 'cta', [], [['heading', 'B', '']]],
    ]);
    expect(diffBlocks(before, before)).toEqual([]);
  });

  it('a block without an id, a missing field and format 1 are no differences', () => {
    expect(diffBlocks(doc({ type: 'cta', props: { heading: 'A' } }), doc({ type: 'cta', props: { heading: 'A', text: '' } }))).toEqual([]);
    expect(diffBlocks({ v: 1, blocks: [cta('a', 'A')] }, { v: 1, blocks: [cta('a', 'A')] })).toEqual([]);
  });

  it('the look, and links that a text hides', () => {
    expect(short(doc(cta('a', 'A', { variant: { background: 'muted' } })), doc(cta('a', 'A')))).toEqual([['changed', 'cta', [], [['section.background', 'muted', '']]]]);
    const text = (href: string) => doc({ id: 't', type: 'text', props: { html: `<p><a href="${href}">x</a></p>` } });
    expect(diffBlocks(text('/a'), text('/b'))[0].fields[0]).toMatchObject({ kind: 'html', before: 'x (/a)', after: 'x (/b)' });
  });

  it('warns about what cannot be put back, and about words in somebody\'s mouth', () => {
    const film = { id: 'f', type: 'video', props: { url: 'https://vimeo.com/123456789' } };
    const quotes = (...items: unknown[]) => ({ id: 'q', type: 'quotes', props: { items } });
    const anna = { text: 'Good', name: 'Anna' };
    const unknown = { id: 'u', type: 'later', props: { a: 1 } };
    expect(short(doc(film, quotes(anna), unknown, { id: 'p', type: 'pageContent', props: {} }), doc(cta('a', 'A'))).map((c) => [c[0], c[2]]))
      .toEqual([['added', []], ['removed', ['film']], ['removed', ['people']], ['removed', ['special']], ['removed', ['special']]]);
    expect(diffBlocks(doc(quotes(anna)), doc(quotes({ ...anna, text: 'Great' })))[0].warnings).toEqual(['quotedWords']);
    expect(diffBlocks(doc(quotes(anna, { text: 'x' })), doc(quotes(anna)))[0].warnings).toEqual([]);
    expect(diffBlocks(doc(quotes(anna)), doc(quotes({ text: 'Good' })))[0].warnings).toEqual(['people']);
    expect(diffBlocks(doc(unknown), doc(unknown))).toEqual([]);
    expect(diffBlocks(doc(unknown), doc(cta('a', 'A'), unknown)).map((c) => c.kind)).toEqual(['added']);
    expect([newFilms(doc(film), doc(film)), newFilms(doc(), doc(film))]).toEqual([[], ['https://vimeo.com/123456789']]);
  });

  it('lists what a setting brings out that visitors do not see today', () => {
    const items = [{ text: 'One', name: 'Anna' }, { text: 'Two', name: 'Bo', image: 'https://x.test/bo.jpg', alt: 'Bo' }, { text: ' ', name: 'Draft' }];
    const quotes = (props: object) => doc({ id: 'q', type: 'quotes', props: { items, ...props } });
    const revealed = (before: unknown, after: unknown) => diffBlocks(before, after).map((c) => [c.revealed, c.warnings])[0];
    const single = quotes({ source: 'own', layout: 'single' });
    expect(revealed(single, quotes({ source: 'own', layout: 'cards' }))).toEqual([['Two | Bo'], ['revealed']]);
    expect(revealed(quotes({ source: 'reviews', layout: 'cards' }), quotes({ source: 'own', layout: 'cards' }))).toEqual([['One | Anna', 'Two | Bo'], ['revealed']]);
    // The first quote is taken away, so the next one is drawn; and the photo that is saved with it.
    expect(revealed(single, quotes({ source: 'own', layout: 'photo', items: items.slice(1) }))).toEqual([['Two | Bo', '[https://x.test/bo.jpg | Bo]'], ['people', 'revealed']]);
    for (const [before, after] of [[quotes({ source: 'own', layout: 'cards' }), single], [single, quotes({ source: 'own', layout: 'single', heading: 'H' })], [quotes({ source: 'reviews', layout: 'single' }), quotes({ source: 'reviews', layout: 'cards' })]]) {
      expect(revealed(before, after)).toEqual([[], []]);
    }
    const hero = (background: string) => doc({ id: 'h', type: 'hero', props: { background, image: 'https://x.test/a.jpg' } });
    expect(revealed(hero('gradient'), hero('image'))).toEqual([['https://x.test/a.jpg'], ['revealed']]);
    expect(revealed(hero('image'), hero('gradient'))).toEqual([[], []]);
  });

  it('a photo is a person too', () => {
    const quote = (text: string) => doc({ id: 'q', type: 'quotes', props: { items: [{ text, image: 'https://x.test/a.jpg' }] } });
    expect(diffBlocks(quote('Good'), quote('Great'))[0].warnings).toEqual(['quotedWords']);
  });

  it('survives a broken document', () => {
    for (const d of [null, 'x', { blocks: 'x' }, { v: 2, blocks: [null, 5] }]) expect(() => diffBlocks(d, doc(cta('a', 'A')))).not.toThrow();
  });
});
