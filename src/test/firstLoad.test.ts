import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * What the first load contains. One ordinary import from a public component is enough to bring
 * admin or the editor back into it, so the import graph is followed from `src/main.tsx`.
 */
const SRC = resolve(__dirname, '..');
const name = (file: string) => relative(SRC, file);

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return null;
  const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : resolve(dirname(from), spec);
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).find((f) => /\.(tsx?|json)$/.test(f) && existsSync(f)) ?? null;
}

const read = (file: string) => (file.endsWith('.json') ? '' : readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ''));

function staticImports(file: string): string[] {
  const specs = [...read(file).matchAll(/^\s*(?:import|export)\s(?!type\b)(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  const bare = [...read(file).matchAll(/^import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  return [...specs, ...bare].map((s) => resolveImport(file, s)).filter((f): f is string => !!f);
}

const lazyImports = (file: string) =>
  [...read(file).matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => resolveImport(file, m[1])).filter((f): f is string => !!f);

/** The file and everything it imports, without what is already loaded. */
function closure(start: string, loaded: ReadonlySet<string> = new Set()): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file) || loaded.has(file)) continue;
    seen.add(file);
    queue.push(...staticImports(file));
  }
  return seen;
}

const first = closure(join(SRC, 'main.tsx'));
const ADMIN_TEXTS = join(SRC, 'i18n/adminTexts.ts');
const usesAdminTexts = (file: string) => /useTranslation\('admin'\)/.test(read(file));

describe('the first load', () => {
  it('follows the imports', () => {
    const names = [...first].map(name);
    expect(names).toEqual(expect.arrayContaining(['App.tsx', 'routes.tsx', 'pages/Index.tsx', 'components/Navbar.tsx', 'i18n/index.ts']));
  });

  it('has the start page and the 404 page, and no other page', () => {
    expect([...first].map(name).filter((f) => f.startsWith('pages/')).sort()).toEqual(['pages/Index.tsx', 'pages/NotFound.tsx']);
  });

  it('has nothing of admin, its texts, the editor or the import and export', () => {
    const heavy = /^components\/(admin|lesson)\/|RichTextEditorImpl|MediaLibrary|QuizBuilder|admin\.json|adminTexts|AdminPacks|courseExport\/(?!sanitize)|blogExport\//i;
    expect([...first].map(name).filter((f) => heavy.test(f))).toEqual([]);
  });

  it('fetches every page that has a route, and every page file has one', () => {
    const pages = readdirSync(join(SRC, 'pages')).filter((f) => /^[A-Za-z]+\.tsx$/.test(f)).map((f) => `pages/${f}`);
    const lazy = lazyImports(join(SRC, 'routes.tsx')).map(name);
    expect([...lazy, 'pages/Index.tsx', 'pages/NotFound.tsx'].sort()).toEqual(pages.sort());
  });

  it('brings the admin texts wherever they are used', () => {
    // In the first load only for the editor's preview in admin, where the texts are loaded.
    expect([...first].filter(usesAdminTexts).map(name).sort()).toEqual([
      'components/blocks/GalleryBlock.tsx', 'components/blocks/QuotesBlock.tsx',
      'components/blocks/campaignBlocks.tsx', 'components/blocks/dynamicBlocks.tsx',
    ]);
    const missing: string[] = [];
    const visit = (file: string, loaded: ReadonlySet<string>, trail: string[]) => {
      if (trail.includes(file)) return;
      const own = closure(file, loaded);
      const all = new Set([...loaded, ...own]);
      if (!all.has(ADMIN_TEXTS)) missing.push(...[...own].filter(usesAdminTexts).map((f) => `${name(file)}: ${name(f)}`));
      for (const f of own) for (const next of lazyImports(f)) visit(next, all, [...trail, file]);
    };
    for (const page of lazyImports(join(SRC, 'routes.tsx'))) visit(page, first, []);
    expect(missing).toEqual([]);
  });

  it('a missing file answers 404 and not the start page, which the browser would refuse as a script', () => {
    const { rewrites } = JSON.parse(readFileSync(resolve(SRC, '../vercel.json'), 'utf8')) as { rewrites: { source: string }[] };
    const matches = (path: string) => rewrites.some((r) => new RegExp(`^${r.source}$`).test(path));
    expect(matches('/assets/Admin-abc.js')).toBe(false);
    for (const path of ['/', '/courses/x', '/admin', '/app/lesson/1', '/assetsx']) expect(matches(path)).toBe(true);
  });
});
