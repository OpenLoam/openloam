/**
 * What an AI may propose for the theme. One definition gives both the JSON Schema that the AI
 * sees and the check of what it sends. Deliberately narrower than `DesignTokens`: no image addresses, no
 * CSS, no free text that ends up in a style. Kept in sync with src/lib/designTokens.ts and fonts.ts by
 * src/test/designProposalSync.test.ts.
 */
export const FONTS = {
  serif: ['frank-ruhl-libre', 'fraunces', 'cormorant-garamond', 'lora', 'zen-old-mincho', 'playfair-display', 'merriweather'],
  sans: ['istok-web', 'karla', 'public-sans', 'work-sans', 'josefin-sans', 'raleway', 'zen-kaku-gothic-new', 'inter', 'dm-sans'],
  display: ['abril-fatface', 'bebas-neue', 'oswald'],
  handwriting: ['caveat', 'pacifico', 'kalam'],
  mono: ['jetbrains-mono', 'ibm-plex-mono', 'space-mono'],
} as const;
const FONT_IDS: string[] = Object.values(FONTS).flat();

type Schema = { description?: string } & (
  | { enum: readonly (string | number)[] }
  | { type: 'string' | readonly ['string', 'null']; pattern: string }
  | { type: 'integer'; minimum: number; maximum: number }
  | { type: 'boolean' }
);

const HEX = '^#[0-9a-fA-F]{6}$';
const optionalColor = (description: string): Schema => ({ type: ['string', 'null'], pattern: HEX, description: `${description} null = derived from primary.` });

export const GROUPS: Record<string, Record<string, Schema>> = {
  colors: {
    primary: { type: 'string', pattern: HEX, description: 'Main colour: buttons, links and by default the hero. White text is placed on it on a light surface.' },
    accent: optionalColor('Second colour, for call-to-action buttons.'),
    background: optionalColor('Page background.'),
    sectionBg: optionalColor('Background of every other section.'),
    surface: { enum: ['light', 'dark'], description: 'Whether the public pages are light or dark.' },
  },
  typography: {
    headingFont: { enum: FONT_IDS },
    bodyFont: { enum: FONT_IDS, description: 'Choose a serif or sans for readability.' },
    baseSize: { enum: [15, 16, 17, 18], description: 'px' },
    headingWeight: { enum: [400, 500, 600, 700] },
    headingTracking: { enum: ['tight', 'normal', 'wide'] },
  },
  shape: {
    radius: { type: 'integer', minimum: 0, maximum: 24, description: 'Corner radius of cards, px' },
    shadow: { enum: ['none', 'soft', 'medium'] },
    buttonStyle: { enum: ['square', 'rounded', 'pill'] },
  },
  layout: {
    sectionSpacing: { enum: ['compact', 'normal', 'airy'] },
    contentWidth: { enum: ['narrow', 'normal', 'wide'] },
  },
  hero: {
    style: { enum: ['solid', 'gradient', 'contours', 'horizon'], description: 'Background of the band at the top of a page.' },
    solidColor: { type: 'string', pattern: '^(primary|dark|muted|background|#[0-9a-fA-F]{6})$', description: 'Only for style solid: primary, dark, muted, background or a hex colour.' },
  },
  header: {
    style: { enum: ['light', 'muted', 'dark', 'accent', 'transparent'], description: 'transparent lies over the hero at the top of the page.' },
  },
};
const AUTO_CONTRAST: Schema = { type: 'boolean', description: 'Darken muted text, primary and accent until they pass WCAG AA (4.5:1).' };

export type DesignChanges = Record<string, Record<string, unknown> | boolean>;
export const MAX_NAME = 60;
export const MAX_NOTE = 500;

const object = (properties: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ type: 'object', additionalProperties: false, properties, ...extra });

export const PROPOSAL_SCHEMA = object({
  name: { type: 'string', minLength: 1, maxLength: MAX_NAME, description: 'Short name that the admin sees in the list.' },
  note: { type: 'string', maxLength: MAX_NOTE, description: 'Plain text for the admin: the idea behind it and anything to look out for.' },
  changes: object(
    { ...Object.fromEntries(Object.entries(GROUPS).map(([k, fields]) => [k, object(fields)])), autoContrast: AUTO_CONTRAST },
    { description: 'Only what should change. Everything left out keeps its current value.' },
  ),
}, { required: ['name', 'changes'] });

// Object.hasOwn is newer than the ES version the frontend's type check uses.
const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function fieldError(value: unknown, s: Schema): string | null {
  if ('enum' in s) return s.enum.includes(value as never) ? null : `must be one of: ${s.enum.join(', ')}`;
  if (s.type === 'boolean') return typeof value === 'boolean' ? null : 'must be true or false';
  if (s.type === 'integer') return Number.isInteger(value) && (value as number) >= s.minimum && (value as number) <= s.maximum ? null : `must be a whole number ${s.minimum}-${s.maximum}`;
  if (value === null && Array.isArray(s.type)) return null;
  return typeof value === 'string' && new RegExp(s.pattern).test(value) ? null : `must match ${s.pattern}`;
}

/** Nothing is silently corrected: every problem is returned, so that the AI can fix it and try again. */
export function checkProposal(input: unknown): { ok: true; name: string; note: string; changes: DesignChanges } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ['arguments must be an object'] };
  for (const k of Object.keys(input)) if (!['name', 'note', 'changes'].includes(k)) errors.push(`${k}: unknown field`);

  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > MAX_NAME) errors.push(`name: required, at most ${MAX_NAME} characters`);
  const note = input.note === undefined ? '' : input.note;
  if (typeof note !== 'string' || note.length > MAX_NOTE) errors.push(`note: text of at most ${MAX_NOTE} characters`);

  const changes: DesignChanges = {};
  if (!isObject(input.changes)) errors.push('changes: required, must be an object');
  else {
    for (const [group, value] of Object.entries(input.changes)) {
      if (group === 'autoContrast') {
        const e = fieldError(value, AUTO_CONTRAST);
        if (e) errors.push(`changes.autoContrast: ${e}`); else changes.autoContrast = value as boolean;
        continue;
      }
      const fields = hasOwn(GROUPS, group) ? GROUPS[group] : undefined;
      if (!fields || !isObject(value)) { errors.push(`changes.${group}: ${fields ? 'must be an object' : 'unknown field'}`); continue; }
      const out: Record<string, unknown> = {};
      for (const [field, v] of Object.entries(value)) {
        const e = hasOwn(fields, field) ? fieldError(v, fields[field]) : 'unknown field';
        if (e) errors.push(`changes.${group}.${field}: ${e}`); else out[field] = v;
      }
      if (Object.keys(out).length) changes[group] = out;
    }
    if (!errors.length && !Object.keys(changes).length) errors.push('changes: nothing to change');
  }
  return errors.length ? { ok: false, errors: errors.slice(0, 20) } : { ok: true, name, note: (note as string).trim(), changes };
}

/** The current theme as the AI may see it: the same fields as it can change, nothing else. */
export function readableDesign(raw: string | null, legacyPrimary: string | null): DesignChanges {
  let t: Record<string, unknown> = {};
  try { const p = JSON.parse(raw ?? ''); if (isObject(p) && p.v === 1) t = p; } catch { /* no saved theme */ }
  const out: DesignChanges = { autoContrast: t.autoContrast === true };
  for (const [group, fields] of Object.entries(GROUPS)) {
    const src = isObject(t[group]) ? t[group] : {};
    const picked: Record<string, unknown> = {};
    for (const field of Object.keys(fields)) {
      let v = src[field];
      if (group === 'colors' && field === 'primary' && v === undefined) v = legacyPrimary ?? undefined;
      if (group === 'colors' && field === 'surface') v = v === 'dark' ? 'dark' : 'light';
      if (group === 'hero' && field === 'solidColor' && isObject(v)) v = v.custom;
      if (v !== undefined && fieldError(v, fields[field]) === null) picked[field] = v;
    }
    out[group] = picked;
  }
  return out;
}
