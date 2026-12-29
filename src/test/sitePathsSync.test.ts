import { describe, it, expect } from 'vitest';
import { route } from '@/lib/routes';
import { PUBLIC_PATHS, SITE_PATHS, pageLang, siteLang, siteUrlFor } from '../../supabase/functions/_shared/sitePaths';

// The edge functions cannot import src/, so they have their own copy of the paths they use.
describe('supabase/functions/_shared/sitePaths.ts', () => {
  it('matches src/lib/routes.ts in both languages', () => {
    for (const [name, paths] of Object.entries(SITE_PATHS)) {
      expect(paths.sv, `${name} sv`).toBe(route(name, 'sv'));
      expect(paths.en, `${name} en`).toBe(route(name, 'en'));
    }
  });

  it('has the public pages in every language', () => {
    for (const name of Object.keys(PUBLIC_PATHS) as (keyof typeof PUBLIC_PATHS)[]) {
      for (const lang of ['sv', 'en']) expect(siteUrlFor('', name, lang)).toBe(route(name, lang));
    }
  });

  it('builds absolute addresses and reads the language strictly', () => {
    expect(siteUrlFor('https://x.example/', 'services', 'en', 'a b')).toBe('https://x.example/en/services/a%20b');
    expect(siteUrlFor('https://x.example', 'appCourse', 'sv', 'k')).toBe('https://x.example/app/kurs/k');
    expect(siteUrlFor('https://x.example', 'blog', 'xx', 'a')).toBe('https://x.example/en/blog/a');
    expect([pageLang('en'), pageLang('sv'), pageLang('EN-gb'), pageLang(undefined)]).toEqual(['en', 'sv', 'en', 'sv']);
    expect(siteLang('en-GB')).toBe('en');
    expect(siteLang('SV')).toBe('sv');
    expect(siteLang('xx')).toBe('sv');
    expect(siteLang(undefined, 'en')).toBe('en');
  });
});
