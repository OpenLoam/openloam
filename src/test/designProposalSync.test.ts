import { describe, it, expect } from 'vitest';
import { checkProposal, FONTS, GROUPS, readableDesign } from '../../supabase/functions/_shared/designProposal';
import { applyDesignChanges } from '@/lib/designProposals';
import { DEFAULT_TOKENS, HEADER_STYLE_IDS, HERO_SOLID_THEME_COLORS } from '@/lib/designTokens';
import { FONT_LIST } from '@/lib/fonts';

// What an AI may propose (edge function) must be exactly what the theme understands (src/).
const samples = (group: string, field: string): unknown[] => {
  const s = GROUPS[group][field];
  if ('enum' in s) return [...s.enum];
  if (s.type === 'integer') return [s.minimum, s.maximum];
  if (field === 'solidColor') return [...HERO_SOLID_THEME_COLORS, '#a1b2c3'];
  return Array.isArray(s.type) ? ['#a1b2c3', null] : ['#a1b2c3'];
};

describe('design proposals: edge function and theme agree', () => {
  it('offers exactly the fonts of the theme, by kind', () => {
    const byKind: Record<string, string[]> = {};
    for (const f of FONT_LIST) (byKind[f.kind] ??= []).push(f.id);
    expect(Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, [...v].sort()])))
      .toEqual(Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, v.sort()])));
  });

  it('offers every header style', () => {
    expect(samples('header', 'style')).toEqual([...HEADER_STYLE_IDS]);
  });

  it('every allowed value passes the check, reaches the form and can be read back', () => {
    for (const [group, fields] of Object.entries(GROUPS)) {
      for (const field of Object.keys(fields)) {
        for (const value of samples(group, field)) {
          const where = `${group}.${field} = ${String(value)}`;
          const checked = checkProposal({ name: 'x', changes: { [group]: { [field]: value } } });
          if (!checked.ok) throw new Error(where);
          const tokens = applyDesignChanges(DEFAULT_TOKENS, checked.changes);
          const back = readableDesign(JSON.stringify(tokens), null)[group] as Record<string, unknown>;
          expect(back[field] ?? null, where).toBe(value);
        }
      }
    }
  });
});
