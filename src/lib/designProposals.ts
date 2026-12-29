import { parseDesignTokens, type DesignTokens } from './designTokens';

/**
 * Design proposals that an admin's AI client has left over MCP. The edge function design-mcp
 * checks them against supabase/functions/_shared/designProposal.ts (kept in sync by
 * src/test/designProposalSync.test.ts); here they are checked once more when read into the form.
 */
export type DesignChanges = Record<string, unknown>;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Only the fields that may be proposed. The rest of the theme (images, header layout, blocks) is never touched. */
const FIELDS = {
  typography: ['headingFont', 'bodyFont', 'baseSize', 'headingWeight', 'headingTracking'],
  shape: ['radius', 'shadow', 'buttonStyle'],
  layout: ['sectionSpacing', 'contentWidth'],
  header: ['style'],
} as const;

/** The proposal laid on top of the current theme. An invalid colour is ignored; null means "derived from primary". */
export function applyDesignChanges(current: DesignTokens, changes: DesignChanges): DesignTokens {
  const next = structuredClone(current) as unknown as Record<string, Record<string, unknown>>;
  for (const [group, fields] of Object.entries(FIELDS)) {
    const src = changes[group];
    if (!isObject(src)) continue;
    for (const f of fields) if (src[f] !== undefined) next[group][f] = src[f];
  }
  const { colors, hero, autoContrast } = changes;
  if (isObject(colors)) {
    if (isHex(colors.primary)) next.colors.primary = colors.primary;
    for (const f of ['accent', 'background', 'sectionBg']) {
      if (colors[f] === null) delete next.colors[f];
      else if (isHex(colors[f])) next.colors[f] = colors[f];
    }
    if (colors.surface === 'dark') next.colors.surface = 'dark';
    else if (colors.surface === 'light') delete next.colors.surface;
  }
  if (isObject(hero)) {
    // An image needs an address, which a proposal cannot give.
    if (hero.style !== undefined && hero.style !== 'image') next.hero.style = hero.style;
    if (hero.solidColor !== undefined) next.hero.solidColor = isHex(hero.solidColor) ? { custom: hero.solidColor } : hero.solidColor;
  }
  const tokens = { ...next, preset: undefined, autoContrast: typeof autoContrast === 'boolean' ? autoContrast : current.autoContrast };
  return parseDesignTokens(JSON.stringify(tokens), null);
}
