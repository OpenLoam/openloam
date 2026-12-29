import { describe, expect, it } from 'vitest';
import { FONT_DEFS, FONT_KINDS, FONT_LIST, FONT_PAIRS, fontsByKind } from './fonts';

// Stored font names must never be changed (they live in admin_settings.design_tokens).
const LEGACY_IDS = [
  'istok-web', 'karla', 'public-sans', 'work-sans', 'josefin-sans', 'raleway', 'zen-kaku-gothic-new',
  'frank-ruhl-libre', 'fraunces', 'cormorant-garamond', 'lora', 'zen-old-mincho',
];

describe('font registry', () => {
  it('keeps all earlier font names and their group', () => {
    for (const id of LEGACY_IDS) expect(FONT_DEFS).toHaveProperty(id);
    expect(FONT_DEFS['istok-web'].kind).toBe('sans');
    expect(FONT_DEFS.lora.kind).toBe('serif');
  });

  it('has only valid categories and at least one font in each', () => {
    for (const f of FONT_LIST) expect(FONT_KINDS).toContain(f.kind);
    for (const k of FONT_KINDS) expect(fontsByKind(k).length).toBeGreaterThan(0);
  });

  it('has ids that match the key', () => {
    for (const [key, def] of Object.entries(FONT_DEFS)) expect(def.id).toBe(key);
  });

  it('font pairs point to fonts in the registry and have unique ids', () => {
    for (const p of FONT_PAIRS) {
      expect(FONT_DEFS).toHaveProperty(p.heading);
      expect(FONT_DEFS).toHaveProperty(p.body);
    }
    expect(new Set(FONT_PAIRS.map((p) => p.id)).size).toBe(FONT_PAIRS.length);
  });

  it('new fonts load latin-ext together with latin (same number of files)', () => {
    for (const f of FONT_LIST) {
      if (LEGACY_IDS.includes(f.id)) continue;
      const src = f.load.toString();
      const latin = src.match(/\/latin-(400|700)\.css/g) ?? [];
      const ext = src.match(/\/latin-ext-(400|700)\.css/g) ?? [];
      expect(latin.length, f.id).toBeGreaterThan(0);
      expect(ext.length, f.id).toBe(latin.length);
    }
  });
});
