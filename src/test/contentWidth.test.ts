import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postcss, { type Rule } from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import { SECTION_WIDTHS, sectionPresentation } from '@/lib/blocks/sectionStyle';
import tailwindConfig from '../../tailwind.config';

/**
 * The content width setting is a ceiling at every window size, and a page's own `max-w-*` wins when it
 * is smaller. That holds as long as the ceiling is a `width` and the own limit is a `max-width`.
 */
const root = process.cwd();
const sources = (readdirSync(join(root, 'src'), { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
  .map((f) => ({ file: f, code: readFileSync(join(root, 'src', f), 'utf8') }));

describe('content width', () => {
  const containerRules: Rule[] = [];
  let css = '';

  beforeAll(async () => {
    const content = [{ raw: '<div class="container max-w-reading max-w-5xl max-w-6xl md:max-w-xl"></div>' }];
    const result = await postcss([tailwindcss({ ...tailwindConfig, content })])
      .process(readFileSync(join(root, 'src/index.css'), 'utf8'), { from: undefined });
    css = result.css;
    result.root.walkRules('.container', (rule) => { containerRules.push(rule); });
  });

  it('is a width ceiling at every window size', () => {
    const widths = containerRules.flatMap((rule) => rule.nodes)
      .flatMap((node) => (node.type === 'decl' && node.prop === 'width' ? [node.value] : []));
    // The last one wins; the first is Tailwind's own `width: 100%`.
    expect(widths.at(-1)).toBe('min(100%, var(--content-max-w, 1400px))');
    expect(containerRules.every((rule) => rule.parent?.type === 'root')).toBe(true);
  });

  it('never sets a max-width on the container, so the own limit of a page always counts', () => {
    const props = containerRules.flatMap((rule) => rule.nodes).flatMap((node) => (node.type === 'decl' ? [node.prop] : []));
    expect(props).not.toContain('max-width');
    expect(css).toMatch(/\.max-w-5xl\s*\{\s*max-width/);
  });

  it('is not bypassed by a width class or an inline width on a container', () => {
    const offenders = sources.flatMap(({ file, code }) => [...code.matchAll(/className=(?:"|\{`)([^"`]*)["`]/g)]
      .filter(([, cls]) => /(^|\s)container(\s|$)/.test(cls) && /(^|[\s:])(w-|min-w-)/.test(cls))
      .map(([, cls]) => `${file}: ${cls}`));
    expect(offenders).toEqual([]);
  });

  it('applies to block sections, except the deliberate "full width"', () => {
    const base = { background: 'default', spaceTop: 'md', spaceBottom: 'md', align: 'left', edge: 'none' } as const;
    const widths = SECTION_WIDTHS.map((width) => /max-w-\S+/.exec(sectionPresentation({ ...base, width }).innerClass)?.[0]);
    // 2xl and 4xl are narrower than the narrowest setting (1100 px) also with the largest base size.
    expect(widths).toEqual(['max-w-2xl', 'max-w-4xl', 'max-w-6xl', 'max-w-none']);
    expect(css).toMatch(/\.max-w-6xl\s*\{\s*max-width: min\(72rem, var\(--content-max-w, 1400px\)\)/);
  });
});

describe('reading width', () => {
  it('has one value, shared by the pages with running text', () => {
    expect(tailwindConfig.theme.extend.maxWidth.reading).toBe('38rem');
    for (const page of ['BlogPost', 'ServicePage', 'PrivacyPolicy', 'Terms', 'Accessibility', 'License']) {
      const code = sources.find(({ file }) => file === join('pages', `${page}.tsx`))?.code ?? '';
      expect(code, page).toMatch(/<main className="container [^"]*\bmax-w-reading\b/);
    }
  });
});
