import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PLACEHOLDER_KEYS, placeholderToken } from '@/lib/emailPlaceholders';

describe('email placeholders', () => {
  it('the list is the same as in the edge function helper', () => {
    const src = readFileSync(join(__dirname, '../../supabase/functions/_shared/emailPlaceholders.ts'), 'utf8');
    const block = src.match(/PLACEHOLDER_KEYS = \[([\s\S]*?)\] as const/)?.[1] ?? '';
    const serverKeys = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(serverKeys).toEqual([...PLACEHOLDER_KEYS]);
  });

  it('placeholderToken gives double braces', () => {
    expect(placeholderToken('first_name')).toBe('{{first_name}}');
  });

  it('every placeholder has an explanation in Swedish and English', () => {
    for (const lang of ['sv', 'en']) {
      const admin = JSON.parse(readFileSync(join(__dirname, lang === 'en' ? '../i18n/locales/en/admin.json' : `../../language-packs/${lang}/locales/admin.json`), 'utf8'));
      for (const key of PLACEHOLDER_KEYS) {
        expect(admin.email.placeholders.keys[key], `${lang}:${key}`).toBeTruthy();
      }
    }
  });
});
