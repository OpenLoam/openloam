import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildInstallSystemPages, INSTALL_SYSTEM_PAGE_KEYS, OWNER_PLACEHOLDER } from '@/lib/blocks/installPages';
import { collectIssues, parseBlocksDoc, walkBlocks } from '@/lib/blocks/parse';
import { BLOCK_DEFS } from '@/lib/blocks/defs';
import { SYSTEM_PAGES } from '@/lib/blocks/systemPages';

const FILE = join(__dirname, '../../scripts/setup/system-pages.json');

// The install script reads the generated file. After changing a template, regenerate it:
//   UPDATE_SYSTEM_PAGES=1 npx vitest run src/test/installSystemPages.test.ts
describe('system pages for new installations', () => {
  const built = buildInstallSystemPages();
  const json = `${JSON.stringify(built, null, 2)}\n`;
  if (process.env.UPDATE_SYSTEM_PAGES === '1') writeFileSync(FILE, json);

  it('scripts/setup/system-pages.json is up to date with the templates', () => {
    expect(readFileSync(FILE, 'utf8')).toBe(json);
  });

  it('has every system page, the legal ones included, in English and Swedish', () => {
    expect(built.pages.map((p) => `${p.system_key}:${p.lang}`).sort()).toEqual(
      INSTALL_SYSTEM_PAGE_KEYS.flatMap((k) => [`${k}:en`, `${k}:sv`]).sort(),
    );
    expect([...INSTALL_SYSTEM_PAGE_KEYS].sort()).toEqual(Object.keys(SYSTEM_PAGES).sort());
  });

  it('the legal pages hold only the dynamic legal template, never frozen text', () => {
    for (const p of built.pages.filter((x) => ['integritet', 'villkor', 'accessibility'].includes(x.system_key))) {
      expect(p.blocks.blocks.map((b) => b.type), `${p.system_key}:${p.lang}`).toEqual(['legalText']);
    }
  });

  it('every page parses without warnings, can be published and keeps the page\'s own content', () => {
    for (const p of built.pages) {
      const { doc, warnings } = parseBlocksDoc(p.blocks);
      expect(warnings, `${p.system_key}:${p.lang}`).toEqual([]);
      const errors = collectIssues(doc, BLOCK_DEFS, { native: SYSTEM_PAGES[p.system_key].native }).filter((i) => i.severity === 'error');
      expect(errors, `${p.system_key}:${p.lang}`).toEqual([]);
      const ids: string[] = [];
      walkBlocks(doc.blocks, (b) => ids.push(b.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('is neutral: the owner is a placeholder and no personal text is included', () => {
    const all = JSON.stringify(built);
    expect(all).toContain(OWNER_PLACEHOLDER);
    expect(all).not.toMatch(/zen|mindful|15-min/i);
  });
});
