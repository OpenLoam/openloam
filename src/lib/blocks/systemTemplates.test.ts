import { describe, it, expect } from 'vitest';
import { DEFAULT_TOKENS, type DesignTokens } from '@/lib/designTokens';
import { buildSystemTemplate, heroDesignFromTheme, systemPageTitle } from './systemTemplates';
import { collectIssues, parseBlocksDoc } from './parse';
import { SYSTEM_PAGE_KEYS, SYSTEM_PAGES } from './systemPages';

const allOn = () => true;
const base = { lang: 'sv' as const, tokens: DEFAULT_TOKENS, ownerName: 'Anna', isEnabled: allOn };

describe('buildSystemTemplate', () => {
  it('start page: hero, features and the modules\' blocks from site_content', () => {
    const doc = buildSystemTemplate({
      ...base, key: 'start',
      content: { heroTagline1: 'Rubrik', heroTagline2: '', feature1Title: 'Ett', feature1Icon: 'Leaf', feature2Title: '', feature2Desc: '', feature3Title: '', feature3Desc: '' },
      blogSubtitle: 'Bloggens text',
    });
    expect(doc.blocks.map((b) => b.type)).toEqual(['hero', 'features', 'blogPosts', 'services', 'cta']);
    const [hero, features, blog] = doc.blocks;
    expect(hero.props).toMatchObject({ title: 'Rubrik', titleLine2: '', size: 'large', ctaHref: '/sv/community', cta2Href: '/sv/courses' });
    // {{ownerName}} in the default text is filled in.
    expect(hero.props.subtitle).toContain('Anna');
    expect(features.props.items).toEqual([{ icon: 'Leaf', title: 'Ett', text: 'Videor, texter och reflektionsfrågor – lär dig i din takt, på dina villkor.' }]);
    expect(blog.props).toMatchObject({ intro: 'Bloggens text', selection: 'featured' });
    expect(blog.variant?.background).toBe('muted');
  });

  it('start page without modules: only hero and features, buttons without disabled modules', () => {
    const doc = buildSystemTemplate({ ...base, key: 'start', content: {}, isEnabled: (m) => m === 'services' });
    expect(doc.blocks.map((b) => b.type)).toEqual(['hero', 'features', 'services']);
    expect(doc.blocks[0].props).toMatchObject({ ctaHref: '/sv/services', cta2Label: '' });
  });

  it('all system pages give valid documents without errors, and pages with own content have pageContent', () => {
    for (const key of SYSTEM_PAGE_KEYS) {
      for (const lang of ['sv', 'en'] as const) {
        const doc = buildSystemTemplate({ ...base, key, lang, content: {} });
        const { doc: reparsed, warnings } = parseBlocksDoc(JSON.parse(JSON.stringify(doc)));
        expect(warnings).toEqual([]);
        expect(reparsed.blocks.length).toBe(doc.blocks.length);
        expect(doc.blocks.some((b) => b.type === 'pageContent')).toBe(SYSTEM_PAGES[key].native);
        const issues = collectIssues(doc, undefined, { native: SYSTEM_PAGES[key].native });
        expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
        expect(issues.map((i) => i.code)).not.toContain('pageContentMissing');
      }
    }
  });

  it('the default texts follow the language of the page, not of the admin', () => {
    const texts = (lang: 'sv' | 'en') => JSON.stringify(['om', 'kontakt', 'tjanster'].map((key) =>
      buildSystemTemplate({ ...base, lang, key: key as 'om', content: {}, svContent: { bakgrund: 'x' } }).blocks));
    for (const t of ['Bakgrund och erfarenheter', 'Vill du veta mer?', 'Hör av dig', 'Tjänster']) expect(texts('sv')).toContain(t);
    for (const t of ['Background and experience', 'Want to know more?', 'Get in touch', 'Services']) expect(texts('en')).toContain(t);
    expect(texts('sv') + texts('en')).not.toContain('{{');
    expect([systemPageTitle('villkor', 'sv'), systemPageTitle('villkor', 'en')]).toEqual(['Användarvillkor och köpvillkor', 'Terms of Use and Terms of Sale']);
  });

  it('the legal pages get the dynamic legal block, no frozen text and no hero', () => {
    for (const [key, document] of [['integritet', 'privacy'], ['villkor', 'terms'], ['accessibility', 'accessibility']] as const) {
      const doc = buildSystemTemplate({ ...base, key, content: {} });
      expect(doc.blocks.map((b) => b.type), key).toEqual(['legalText']);
      expect(doc.blocks[0].props, key).toEqual({ document });
    }
  });

  it('module page: hero copy from the hero* keys and the theme\'s hero per page', () => {
    const tokens: DesignTokens = { ...DEFAULT_TOKENS, pageHeroes: { tjanster: { style: 'image', imageUrl: 'https://x.se/b.jpg', overlayOpacity: 0.3 } } };
    const doc = buildSystemTemplate({ ...base, tokens, key: 'tjanster', content: { heroTitle: 'Våra tjänster', heroCtaLabel: 'Boka', heroCtaHref: '/sv/contact' } });
    expect(doc.blocks[0].props).toMatchObject({ title: 'Våra tjänster', ctaLabel: 'Boka', background: 'image', image: 'https://x.se/b.jpg', overlay: 'light' });
  });

  it('image style without own image inherits the default hero\'s image', () => {
    const tokens: DesignTokens = { ...DEFAULT_TOKENS, hero: { style: 'gradient', imageUrl: 'https://x.se/std.jpg' }, pageHeroes: { blogg: { style: 'image' } } };
    const doc = buildSystemTemplate({ ...base, tokens, key: 'blogg', content: {} });
    expect(doc.blocks[0].props).toMatchObject({ background: 'image', image: 'https://x.se/std.jpg' });
  });

  it('disabled hero becomes a text heading', () => {
    const tokens: DesignTokens = { ...DEFAULT_TOKENS, pageHeroes: { kurser: { show: false } } };
    const doc = buildSystemTemplate({ ...base, tokens, key: 'kurser', content: {} });
    expect(doc.blocks.map((b) => b.type)).toEqual(['text', 'pageContent']);
    expect(doc.blocks[0].props.html).toContain('<h2>Kurskatalogen</h2>');
  });

  it('Om: image with text, escaped text and the old free-text fields', () => {
    const doc = buildSystemTemplate({
      ...base, key: 'om',
      content: { photo_url: 'https://x.se/me.jpg', badges: 'Coach | <b>ICF</b>', intro: 'Hej' },
      svContent: { vision: 'Att <lyssna>', utbildningar: 'A\nB' },
    });
    expect(doc.blocks.map((b) => b.type)).toEqual(['hero', 'imageText', 'text', 'cta']);
    const it = doc.blocks[1].props;
    expect(it).toMatchObject({ image: 'https://x.se/me.jpg', alt: 'Anna', heading: 'Anna' });
    expect(it.html).toContain('&lt;b&gt;ICF&lt;/b&gt;');
    expect(doc.blocks[2].props.html).toBe('<h2>Vision</h2><p>Att &lt;lyssna&gt;</p><h2>Utbildningar och metoder</h2><ul><li>A</li><li>B</li></ul>');
  });

  it('About: neutral call to action, or the installation\'s own from site_content', () => {
    const neutral = buildSystemTemplate({ ...base, key: 'om', content: {} });
    const cta = neutral.blocks.find((b) => b.type === 'cta')!.props;
    expect(cta).toMatchObject({ heading: 'Vill du veta mer?', buttonLabel: 'Hör av dig' });
    expect(JSON.stringify(neutral)).not.toMatch(/15-minuters|Kontakta mig|Om mig/);
    expect(neutral.blocks[0].props.title).toBe('Om Anna');
    const own = buildSystemTemplate({ ...base, key: 'om', content: { ctaTitle: 'Nyfiken?', ctaText: 'Boka ett samtal.', ctaLabel: 'Boka' } });
    expect(own.blocks.find((b) => b.type === 'cta')!.props).toMatchObject({ heading: 'Nyfiken?', text: 'Boka ett samtal.', buttonLabel: 'Boka' });
  });

  it('Gemenskap: own heading and text after the events', () => {
    const doc = buildSystemTemplate({ ...base, key: 'gemenskap', content: { title: 'Välkommen', body: '<p>Text</p>' } });
    expect(doc.blocks.map((b) => b.type)).toEqual(['hero', 'pageContent', 'text']);
    expect(doc.blocks[2].props.html).toBe('<h2>Välkommen</h2><p>Text</p>');
  });
});

describe('heroDesignFromTheme', () => {
  it('translates the theme\'s per-page hero to the block\'s names', () => {
    expect(heroDesignFromTheme(undefined)).toEqual({});
    expect(heroDesignFromTheme({ style: 'horizon' })).toEqual({ background: 'horizon' });
    expect(heroDesignFromTheme({ overlayOpacity: 0.1 })).toEqual({ overlay: 'none' });
    expect(heroDesignFromTheme({ overlayOpacity: 0.55 })).toEqual({ overlay: 'medium' });
    expect(heroDesignFromTheme({ overlayOpacity: 0.8 })).toEqual({ overlay: 'strong' });
  });
});
