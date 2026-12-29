import { describe, it, expect } from 'vitest';
import { defaultEmailOptIn, isOptInCategory, OPT_IN_CATEGORIES } from './emailCategories';

describe('emailCategories', () => {
  it('marketing requires a yes', () => {
    expect([...OPT_IN_CATEGORIES].sort()).toEqual(['marknadsforing', 'nyheter', 'nykurser']);
    for (const c of OPT_IN_CATEGORIES) {
      expect(isOptInCategory(c)).toBe(true);
      expect(defaultEmailOptIn(c)).toBe(false);
    }
  });

  it('course info and course activities are on without a row', () => {
    expect(defaultEmailOptIn('kursinfo')).toBe(true);
    expect(defaultEmailOptIn('kursaktiviteter')).toBe(true);
    expect(isOptInCategory('kursaktiviteter')).toBe(false);
  });

  it('same list as the edge functions\'', async () => {
    const { readFileSync } = await import('node:fs');
    const edge = readFileSync('supabase/functions/_shared/marketingConsent.ts', 'utf8');
    expect(edge).toContain("OPT_IN_CATEGORIES = ['nyheter', 'marknadsforing', 'nykurser'] as const");
  });
});
