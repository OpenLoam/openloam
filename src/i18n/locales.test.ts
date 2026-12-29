import { describe, it, expect } from 'vitest';

// The legal texts are built in for both Swedish and English. The language packs are checked in
// src/test/languagePacks.test.ts.
const sv = import.meta.glob('./locales/sv/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, unknown>>;
const en = import.meta.glob('./locales/en/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, unknown>>;

function keys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('legal texts', () => {
  it('only the legal namespaces are built in for Swedish', () => {
    expect(Object.keys(sv).map((p) => p.split('/').pop()).sort()).toEqual(['accessibility.json', 'integritet.json', 'terms.json']);
  });
  it.each(Object.keys(sv))('%s: sv and en have the same keys', (path) => {
    expect(keys(en[path.replace('/sv/', '/en/')]).sort()).toEqual(keys(sv[path]).sort());
  });
});
