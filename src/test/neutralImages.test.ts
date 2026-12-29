import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHtmlMetaValues } from '@/lib/htmlMeta';

// The public repository has none of the owner's own images (`public/bilder/`, `logo.png`,
// `og-image.jpg`, `favicon.ico`). Code that points at one of them would work here and be broken there.
const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(ROOT, path), 'utf8');
const PERSONAL = /(?:^|[^\w./-]|\bpublic)\/(?:bilder\/|logo\.png|og-image\.jpg|favicon\.ico)/;

describe('neutral images', () => {
  it('recognises a path to a personal file, but not an example address', () => {
    for (const bad of ['src="/logo.png"', "'/bilder/x.jpg'", 'url(/og-image.jpg)', 'public/favicon.ico']) {
      expect(PERSONAL.test(bad)).toBe(true);
    }
    for (const ok of ['https://example.com/logo.png', '/og-default.png', '/favicon.svg']) expect(PERSONAL.test(ok)).toBe(false);
  });

  it('no code or shipped text points at a personal file', () => {
    // Read from disk, not from git: the exported folder is not a repository.
    const walk = (path: string): string[] =>
      statSync(resolve(ROOT, path)).isDirectory()
        ? readdirSync(resolve(ROOT, path)).filter((n) => n !== 'node_modules').flatMap((n) => walk(`${path}/${n}`))
        : [path];
    const files = ['src', 'api', 'supabase/functions', 'language-packs', 'scripts/setup', 'index.html', 'middleware.ts', 'vite.config.ts']
      .flatMap(walk)
      .filter((f) => /\.(tsx?|mjs|js|json|css|html|md)$/.test(f) && !/\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter((f) => PERSONAL.test(read(f)))).toEqual([]);
  });

  it('every image the code expects in public/ exists', () => {
    const walk = (path: string): string[] => readdirSync(resolve(ROOT, path), { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(`${path}/${e.name}`) : [`${path}/${e.name}`]));
    const missing = ['src', 'api'].flatMap(walk)
      .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$|\/__fixtures__\//.test(f))
      .flatMap((f) => [...read(f).matchAll(/['"`(}](\/[\w./-]+\.(?:png|jpe?g|webp|svg|ico|gif))['"`)]/g)].map((m) => `${f}: ${m[1]}`))
      .filter((hit) => !existsSync(resolve(ROOT, 'public', hit.split(': /')[1])));
    expect(missing).toEqual([]);
  });

  it('the defaults are the neutral files, and they exist', () => {
    const v = buildHtmlMetaValues({ VITE_SITE_URL: 'https://site.example' });
    expect(v.OG_IMAGE_URL).toBe('https://site.example/og-default.png');
    expect(v.FAVICON_URL).toBe('/favicon.svg');
    expect(read('api/og.ts')).toContain('`${siteUrl}/og-default.png`');
    for (const file of ['og-default.png', 'favicon.svg']) expect(existsSync(resolve(ROOT, 'public', file))).toBe(true);
  });

  it('/favicon.ico gives the neutral icon before the catch-all gives the start page', () => {
    // Vercel serves an existing file before rewrites, so a site with its own favicon.ico keeps it.
    const { rewrites } = JSON.parse(read('vercel.json')) as { rewrites: { source: string; destination: string }[] };
    const first = rewrites.find((r) => new RegExp(`^${r.source}$`).test('/favicon.ico'));
    expect(first?.destination).toBe('/favicon.svg');
  });
});
