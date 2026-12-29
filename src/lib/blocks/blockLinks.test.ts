import { expect, it } from 'vitest';
import { blockLinks } from './blockLinks';
import { createBlock } from './parse';

it('finds the links in link fields, texts and lists', () => {
  const hero = createBlock('hero');
  hero.props = { ...hero.props, title: 'href', ctaLabel: 'Go', ctaHref: '/kurser/a', cta2Href: '' };
  expect(blockLinks(hero)).toEqual(['/kurser/a']);
  const text = createBlock('text');
  text.props = { html: '<p><a href="/page/b">b</a> and <a href="https://x.se">x</a></p>' };
  expect(blockLinks(text)).toEqual(['/page/b', 'https://x.se']);
  expect(blockLinks({ id: 'g', type: 'gallery', props: { images: [{ image: 'https://x.se/a.jpg', alt: 'a', href: '/om' }] } })).toEqual(['/om']);
});

it('leaves out the link of a button that is not shown because it has no text', () => {
  const hero = createBlock('hero');
  hero.props = { ...hero.props, ctaLabel: ' ', ctaHref: '/page/gone', cta2Label: 'Go', cta2Href: '/page/b' };
  expect(blockLinks(hero)).toEqual(['/page/b']);
  const cta = createBlock('cta');
  cta.props = { ...cta.props, buttonLabel: '', buttonHref: '/page/gone' };
  expect(blockLinks(cta)).toEqual([]);
});
