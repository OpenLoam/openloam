import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { instructorSlugPart } from './duplicate';

describe('instructorSlugPart', () => {
  it('uses the name', () => {
    expect(instructorSlugPart({ id: '1', name: 'Åsa Öberg', email: 'x@y.test' })).toBe('asa-oberg');
  });
  it('falls back to the local part of the email', () => {
    expect(instructorSlugPart({ id: '1', name: '  ', email: 'kim.lind@example.com' })).toBe('kim-lind');
  });
  it('gives "utbildare" when nothing can be used', () => {
    expect(instructorSlugPart({ id: '1', name: null, email: null })).toBe('utbildare');
    expect(instructorSlugPart({ id: '1', name: '!!!', email: '@x' })).toBe('utbildare');
  });
  it('shortens long names without a trailing hyphen', () => {
    const part = instructorSlugPart({ id: '1', name: 'a'.repeat(39) + ' bcdef', email: null });
    expect(part.length).toBeLessThanOrEqual(40);
    expect(part.endsWith('-')).toBe(false);
  });
});
