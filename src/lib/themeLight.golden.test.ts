import { describe, expect, it } from 'vitest';
import { DESIGN_PRESETS } from './designPresets';
import { DEFAULT_TOKENS, tokensToCssVars, type DesignTokens } from './designTokens';

/**
 * The light themes' finished variables, made with the code before the dark surface.
 * They must stay exactly the same: if one differs, existing sites change colour.
 */
describe('light themes are unchanged', () => {
  const extra: [string, DesignTokens][] = [
    ['default', DEFAULT_TOKENS],
    ['auto contrast', { ...DEFAULT_TOKENS, autoContrast: true, colors: { primary: '#5aa9e6', accent: '#f2b134' } }],
    ['own surfaces, solid hero', { ...DEFAULT_TOKENS, colors: { primary: '#884411', background: '#fafafa', sectionBg: '#eeeeee' }, hero: { style: 'solid', solidColor: 'muted' }, header: { style: 'accent' } }],
  ];
  const light = DESIGN_PRESETS.filter((p) => (p.tokens.colors as { surface?: string }).surface !== 'dark');
  it.each([...light.map((p): [string, DesignTokens] => [p.id, p.tokens]), ...extra])('%s', (id, tokens) => {
    expect(tokensToCssVars(tokens)).toMatchSnapshot(id);
  });
});
