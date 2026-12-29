import { describe, it, expect } from 'vitest';
import { DRAFT_BLOCKS, DRAFT_SECTION, MAX_BLOCKS, NO_SECTION, checkBlocks } from '../../supabase/functions/_shared/draftBlocks';
import { cleanDraftHtml, isMediaAddress } from '../../supabase/functions/_shared/draftHtml';
import { cleanLessonHtml, renderSafeHtml } from '@/lib/courseExport/sanitize';
import { BLOCK_DEFS, FEATURE_ICON_KEYS } from '@/lib/blocks/defs';
import { SECTION_OPTIONS } from '@/lib/blocks/blockDefaults';
import { collectIssues, hasBlockingIssues, parseBlocksDoc, sanitizeBlocksDoc } from '@/lib/blocks/parse';
import { sanitizeHref } from '@/lib/navigation';
import { mediaPrefix } from '@/lib/courseExport/exporter';

// What an AI may write in a page (edge function) must be decided for every block and field in src/.
const MEDIA = mediaPrefix();
const IMAGE = `${MEDIA}tree.webp`;
const KINDS: Record<string, string> = {
  text: 'text', textarea: 'text', richtext: 'html', image: 'image', url: 'video', href: 'href', choice: 'choice',
  faqItems: 'items', featureItems: 'items', imageItems: 'items', quoteItems: 'items',
};
const drafted = Object.values(BLOCK_DEFS).filter((d) => !d.campaignOnly && !d.systemOnly);
type Spec = { kind: string; max?: number; options?: readonly string[]; fields?: Record<string, Spec> };

/** The longest and last valid value of a field. */
const sample = (f: Spec): unknown => {
  if (f.kind === 'items') return Array.from({ length: f.max! }, () => Object.fromEntries(Object.entries(f.fields!).map(([k, v]) => [k, sample(v)])));
  if (f.kind === 'choice') return f.options!.at(-1);
  if (f.kind === 'image') return IMAGE;
  if (f.kind === 'href') return '/kurser';
  if (f.kind === 'video') return 'https://vimeo.com/123456789012/0123456789abcdef0123';
  return f.kind === 'html' ? `<p>${'x'.repeat(f.max! - 7)}</p>` : 'x'.repeat(f.max!);
};

describe('draft blocks: edge function and block definitions agree', () => {
  it('every block except those of campaigns and built-in pages, and every field', () => {
    const actual = Object.fromEntries(Object.entries(DRAFT_BLOCKS).map(([type, fields]) => [type, Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, f.kind]))]));
    const expected = Object.fromEntries(drafted.map((d) => [d.type,
      Object.fromEntries(d.fields.map((f) => [f.name, KINDS[f.kind] ?? f.kind]))]));
    expect(actual).toEqual(expected);
    expect(NO_SECTION).toEqual(drafted.filter((d) => d.sectionStyle === false).map((d) => d.type));
  });

  it('the same choices, icons and section styles', () => {
    for (const d of drafted) {
      for (const f of d.fields) if (f.kind === 'choice') expect((DRAFT_BLOCKS[d.type][f.name] as Spec).options, `${d.type}.${f.name}`).toEqual([...f.options!]);
    }
    expect((DRAFT_BLOCKS.features.items as Spec).fields!.icon.options).toEqual(FEATURE_ICON_KEYS);
    expect(DRAFT_SECTION).toEqual(SECTION_OPTIONS);
  });

  it.each(Object.keys(DRAFT_BLOCKS))('what is accepted for %s goes through the parser unchanged, also at the limits', (type) => {
    const block = { type, ...Object.fromEntries(Object.entries(DRAFT_BLOCKS[type]).map(([k, f]) => [k, sample(f as Spec)])), ...(NO_SECTION.includes(type) ? {} : { section: { background: 'muted' } }) };
    const { doc, errors } = checkBlocks([block], MEDIA);
    expect(errors).toEqual([]);
    const parsed = parseBlocksDoc(doc);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.doc.blocks[0]).toMatchObject(doc.blocks[0]);
    expect(sanitizeBlocksDoc(parsed.doc)).toEqual(parsed.doc);
    expect(hasBlockingIssues(collectIssues(parsed.doc))).toBe(false);
  });

  it('a block with only its type is enough', () => {
    const { doc, errors } = checkBlocks(Object.keys(DRAFT_BLOCKS).map((type) => ({ type })), MEDIA);
    expect(errors).toEqual([]);
    expect(parseBlocksDoc(doc).warnings).toEqual([]);
    expect(Object.keys(DRAFT_BLOCKS).length).toBeLessThan(MAX_BLOCKS);
  });

  it('a button link is accepted exactly when the site accepts it', () => {
    for (const href of ['/kurser', 'https://a.se/x', 'http://a.se', '//a.se', '/\\a', 'javascript:x', 'https:///x', '/a b', '/"x', `/${'x'.repeat(600)}`]) {
      const accepted = sanitizeHref(href) !== null && href.length <= 500;
      expect(checkBlocks([{ type: 'cta', buttonHref: href }], MEDIA).errors.length === 0, href).toBe(accepted);
      expect(checkBlocks([{ type: 'gallery', images: [{ image: IMAGE, alt: 'A tree', href }] }], MEDIA).errors.length === 0, `gallery ${href}`).toBe(accepted);
    }
  });
});

describe('draft HTML', () => {
  it("comes out of the site's own sanitisers unchanged, so nothing is left for them to remove", () => {
    const { html, errors } = cleanDraftHtml(
      `<h2 onclick="x">A &amp; B</h2><p>Text <strong>b</strong> <a href="https://a.se/?a=1&amp;b=2" target="_blank">x</a></p>
       <ul><li>1</li></ul><img src="${IMAGE}" alt="A tree"><table><tbody><tr><td colspan="2">c</td></tr></tbody></table><svg onload="x"></svg>`, MEDIA);
    expect(errors).toEqual([]);
    expect(cleanLessonHtml(html)).toBe(html);
  });

  it('attacks give nothing that runs when the result is shown', () => {
    for (const attack of [
      '<img src=x onerror=alert(1)>', '<p title="</p><img src=x onerror=alert(1)>">x</p>', '<svg><style><img src=x onerror=alert(1)></style></svg>',
      '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>', '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=alert(1)&gt;">',
      '<<script>script>alert(1)<</script>/script>', '<a href="java&#115;cript:alert(1)">x</a>', '<iframe srcdoc="<script>alert(1)</script>">', '<p/onmouseover=alert(1)>x',
      '<div data-type="raw-html" data-html="JTNDaW1nJTIwc3JjJTNEeCUzRQ==">x</div>',
    ]) {
      const el = document.createElement('template');
      el.innerHTML = cleanDraftHtml(attack, MEDIA).html;
      const all = [...el.content.querySelectorAll('*')];
      expect(all.flatMap((e) => e.getAttributeNames()).filter((a) => /^on|^data-|^src/.test(a) && !(a === 'src')), attack).toEqual([]);
      expect(el.content.querySelector('script, iframe, svg, math, style, [href^="java"]'), attack).toBeNull();
      expect(renderSafeHtml(el.innerHTML)).not.toMatch(/onerror=|<script/i);
    }
  });

  it('knows the address of the media library', () => {
    expect(isMediaAddress(IMAGE, MEDIA)).toBe(true);
  });
});
