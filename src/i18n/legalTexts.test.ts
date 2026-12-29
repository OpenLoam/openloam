import { describe, expect, it, vi } from 'vitest';

vi.mock('./installedPacks.generated', () => ({ PACK_TEXTS: { nl: { terms: { title: 'Voorwaarden' } }, es: { nav: {} } } }));
import { legalLanguage, legalTexts } from './legalTexts';
import { termsTitle } from '@/lib/termsOfService';

describe('legal texts', () => {
  const builtIn = { sv: { title: 'S' }, en: { title: 'E' } };

  it('come from the pack if it has them, otherwise in English', () => {
    expect(['sv', 'en', 'nl', 'es', 'xx', 'constructor'].map((l) => legalLanguage('terms', l))).toEqual(['sv', 'en', 'nl', 'en', 'en', 'en']);
    expect(legalLanguage('integritet', 'nl')).toBe('en');
    expect(['sv', 'en', 'nl', 'es'].map((l) => legalTexts('terms', l, builtIn).title)).toEqual(['S', 'E', 'Voorwaarden', 'E']);
    expect(termsTitle('nl')).toBe('Voorwaarden');
  });
});
