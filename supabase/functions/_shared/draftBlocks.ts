/**
 * Which blocks an AI may put in a page draft. One definition gives both the JSON Schema that the AI sees and
 * the check of what it sends. Nothing is corrected or dropped in silence: an unknown block or field, a wrong value or
 * a text that is too long is an error, and nothing is saved.
 *
 * The real definitions are in src/lib/blocks/defs.ts. src/test/draftBlocks.test.ts keeps this in step with them, and
 * checks that what is accepted here goes through the site's own parser unchanged.
 *
 * Films only from YouTube, Vimeo and Bunny, with the address built again from its ids (videoAddress.ts). The
 * admin is shown which film it is before publishing.
 *
 * Left to a person: whose words a quote is, and the blocks of built-in pages and campaigns.
 */
import { cleanDraftHtml, isMediaAddress } from './draftHtml.ts';
import { parseVideoAddress, videoAddress } from './videoAddress.ts';

type Leaf =
  | { kind: 'text' | 'html'; max: number }
  | { kind: 'href' | 'image' | 'video' }
  | { kind: 'choice'; options: readonly string[] };
type Field = Leaf | { kind: 'items'; max: number; fields: Readonly<Record<string, Leaf>> };

const text = (max: number): Leaf => ({ kind: 'text', max });
const html = (max: number): Leaf => ({ kind: 'html', max });
const choice = (...options: string[]): Leaf => ({ kind: 'choice', options });
const href: Leaf = { kind: 'href' };
const image: Leaf = { kind: 'image' };
const video: Leaf = { kind: 'video' };

const ICONS = [
  'BookOpen', 'CheckCircle', 'Users', 'Heart', 'HandHeart', 'Star', 'Sparkles', 'Leaf', 'Sun', 'Mountain',
  'Feather', 'Compass', 'Target', 'Lightbulb', 'Shield', 'Smile', 'MessageCircle', 'Calendar', 'Video', 'Coffee',
];
const LIST = { heading: text(200), intro: text(1000), limit: choice('3', '6', '9', '12'), linkLabel: text(80) };

export const DRAFT_BLOCKS: Readonly<Record<string, Readonly<Record<string, Field>>>> = {
  hero: {
    eyebrow: text(120), title: text(200), titleLine2: text(200), subtitle: text(500),
    ctaLabel: text(80), ctaHref: href, cta2Label: text(80), cta2Href: href, videoUrl: video,
    align: choice('standard', 'center', 'left'), size: choice('standard', 'normal', 'large'),
    background: choice('standard', 'gradient', 'contours', 'horizon', 'image'), image,
    overlay: choice('standard', 'none', 'light', 'medium', 'strong'),
  },
  text: { html: html(100_000) },
  imageText: {
    image, alt: text(300), heading: text(200), html: html(20_000),
    imagePosition: choice('left', 'right'), imageRatio: choice('auto', 'square', 'landscape', 'portrait'),
  },
  imageBanner: {
    image, alt: text(300), heading: text(200), text: text(500), buttonLabel: text(80), buttonHref: href,
    layout: choice('center', 'left', 'box'), height: choice('small', 'medium', 'large'),
  },
  gallery: { heading: text(200), layout: choice('grid', 'mosaic', 'row'), images: { kind: 'items', max: 12, fields: { image, alt: text(300), overlayText: text(60), href } } },
  quotes: {
    heading: text(200), source: choice('own', 'reviews'), layout: choice('single', 'photo', 'cards'),
    limit: choice('3', '6', '9', '12'), items: { kind: 'items', max: 12, fields: { text: text(1000) } },
  },
  features: {
    heading: text(200), intro: text(1000), columns: choice('auto', '1', '2', '3', '4'), style: choice('standard', 'cards', 'plain'),
    items: { kind: 'items', max: 12, fields: { icon: choice(...ICONS), title: text(200), text: text(1000) } },
  },
  cta: { heading: text(200), text: text(1000), buttonLabel: text(80), buttonHref: href, style: choice('standard', 'button', 'banner') },
  faq: {
    heading: text(200), style: choice('standard', 'accordion', 'list'),
    items: { kind: 'items', max: 50, fields: { question: text(300), answer: text(3000) } },
  },
  video: { url: video, title: text(200), caption: text(500) },
  services: { ...LIST, selection: choice('featured', 'all') },
  courses: LIST,
  blogPosts: { ...LIST, selection: choice('featured', 'latest') },
  events: LIST,
  legalText: { document: choice('privacy', 'terms', 'accessibility') },
};

/** Own look of the section, in names that follow the theme. Not on blocks that draw their own background. */
export const DRAFT_SECTION: Readonly<Record<string, readonly string[]>> = {
  background: ['default', 'muted', 'primary', 'dark'],
  width: ['narrow', 'normal', 'wide', 'full'],
  spaceTop: ['none', 'sm', 'md', 'lg'],
  spaceBottom: ['none', 'sm', 'md', 'lg'],
  align: ['left', 'center'],
  edge: ['none', 'wave', 'slant', 'curve'],
};
export const NO_SECTION = ['hero', 'imageBanner'];

export const MAX_BLOCKS = 60;
/** The whole page as JSON, in characters. */
export const MAX_PAGE_SIZE = 200_000;

export const VIDEO_HINT = 'Address of a film on YouTube, Vimeo (also with a private code) or Bunny Stream, as https://… Only one the user has given you; never guess.';
export const VIDEO_ERROR = 'must be the https address of one film on YouTube, Vimeo or Bunny Stream, not embed code; leave it out and let a person add it';

const object = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', additionalProperties: false, properties, ...(required.length ? { required } : {}) });
function fieldSchema(f: Field): Record<string, unknown> {
  if (f.kind === 'items') return { type: 'array', maxItems: f.max, items: object(Object.fromEntries(Object.entries(f.fields).map(([k, v]) => [k, fieldSchema(v)]))) };
  if (f.kind === 'choice') return { enum: f.options };
  if (f.kind === 'text') return { type: 'string', maxLength: f.max };
  return { type: 'string', description: f.kind === 'html' ? 'HTML' : f.kind === 'href' ? '/path or https://' : f.kind === 'video' ? VIDEO_HINT : "address in the site's media library" };
}
const SECTION_SCHEMA = object(Object.fromEntries(Object.entries(DRAFT_SECTION).map(([k, options]) => [k, { enum: options }])));

export const BLOCKS_SCHEMA = {
  type: 'array', minItems: 1, maxItems: MAX_BLOCKS,
  description: 'The blocks from top to bottom. Leave out what should be standard. `text` fields are plain text, `html` fields simple HTML (p, h2, h3, lists, strong, em, a, blockquote, table).',
  items: {
    anyOf: Object.entries(DRAFT_BLOCKS).map(([type, fields]) => object({
      type: { const: type },
      ...Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, fieldSchema(f)])),
      ...(NO_SECTION.includes(type) ? {} : { section: SECTION_SCHEMA }),
    }, ['type'])),
  },
};

export const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The rule of `sanitizeHref` in src/lib/navigation.ts. */
export const isButtonLink = (v: string) => v.length <= 500 && !/[\s<>"]/.test(v) && (/^https:\/\/[^/\\]/i.test(v) || /^\/(?![/\\])/.test(v));

const whyNot = (type: string) =>
  type === 'pageContent' ? 'only for the built-in pages, which a person builds in Admin → Pages'
    : type.startsWith('campaign') ? 'only for campaign pages, which a person builds in Admin → Campaigns'
      : `unknown block. The blocks are: ${Object.keys(DRAFT_BLOCKS).join(', ')}`;

export interface CheckedBlocks { doc: { v: 2; blocks: Record<string, unknown>[] }; errors: string[]; removed: string[] }
type Checked = Record<string, unknown>;

/** Checks what an AI has written, field by field. Used for drafts and for proposed changes (changeBlocks.ts). */
export function blockChecker(mediaPrefix: string) {
  const errors: string[] = [];
  const removed = new Set<string>();

  const leaf = (f: Leaf, v: unknown, at: string): unknown => {
    if (typeof v !== 'string') { errors.push(`${at}: must be text`); return ''; }
    if (f.kind === 'choice') { if (!f.options.includes(v)) errors.push(`${at}: must be one of: ${f.options.join(', ')}`); return v; }
    if (f.kind === 'text') { if (v.length > f.max) errors.push(`${at}: at most ${f.max} characters`); return v; }
    if (f.kind === 'html') {
      const clean = cleanDraftHtml(v, mediaPrefix);
      errors.push(...clean.errors.map((e) => `${at}: ${e}`));
      clean.removed.forEach((r) => removed.add(r));
      if (v.length > f.max || clean.html.length > f.max) errors.push(`${at}: at most ${f.max} characters`);
      return clean.html;
    }
    if (v === '') return v;
    if (f.kind === 'href') { if (!isButtonLink(v)) errors.push(`${at}: must be a path on the site (/…) or https://…`); return v; }
    if (f.kind === 'video') {
      const film = parseVideoAddress(v);
      if (film) return videoAddress(film);
      errors.push(`${at}: ${VIDEO_ERROR}`);
      return '';
    }
    if (!isMediaAddress(v, mediaPrefix)) errors.push(`${at}: must be a picture in the site's own media library; leave it out and let a person add it`);
    return v;
  };
  const fieldsOf = (fields: Readonly<Record<string, Field>>, value: Checked, at: string, skip: string[] = []) => {
    const out: Checked = {};
    for (const [k, v] of Object.entries(value)) {
      if (skip.includes(k)) continue;
      const where = `${at}.${k.slice(0, 40)}`;
      const f = hasOwn(fields, k) ? fields[k] : undefined;
      if (!f) { errors.push(`${where}: unknown field`); continue; }
      if (f.kind !== 'items') { out[k] = leaf(f, v, where); continue; }
      if (!Array.isArray(v) || v.length > f.max) { errors.push(`${where}: must be a list of at most ${f.max}`); continue; }
      out[k] = v.map((item, i) => {
        if (isObject(item)) return fieldsOf(f.fields, item, `${where}[${i}]`);
        errors.push(`${where}[${i}]: must be an object`);
        return {};
      });
    }
    if (typeof out.image === 'string' && out.image && 'alt' in fields && !(typeof out.alt === 'string' && out.alt.trim())) errors.push(`${at}.alt: a picture needs an alt text`);
    return out;
  };
  /** The look of the section, or null when it is wrong. */
  const section = (type: string, value: unknown, at: string): Checked | null => {
    if (!isObject(value) || NO_SECTION.includes(type)) { errors.push(`${at}.section: ${NO_SECTION.includes(type) ? 'not used by this block' : 'must be an object'}`); return null; }
    for (const [k, v] of Object.entries(value)) {
      if (!hasOwn(DRAFT_SECTION, k)) errors.push(`${at}.section.${k.slice(0, 40)}: unknown field`);
      else if (!DRAFT_SECTION[k].includes(v as string)) errors.push(`${at}.section.${k}: must be one of: ${DRAFT_SECTION[k].join(', ')}`);
    }
    return { ...value };
  };
  /** A whole new block. `newId` gives the ids that the editor needs. */
  const newBlock = (raw: unknown, at: string, newId = newBlockId): Checked => {
    if (!isObject(raw) || typeof raw.type !== 'string') { errors.push(`${at}: must be an object with a type`); return {}; }
    const type = raw.type;
    if (!hasOwn(DRAFT_BLOCKS, type)) {
      errors.push(`${at} (${type.slice(0, 40)}): ${whyNot(type)}`);
      return {};
    }
    const block: Checked = { id: newId(), type, props: fieldsOf(DRAFT_BLOCKS[type], raw, at, ['type', 'section']) };
    if (raw.section !== undefined) {
      const variant = section(type, raw.section, at);
      if (variant && Object.keys(variant).length) block.variant = variant;
    }
    return block;
  };
  return { errors, removed, leaf, fieldsOf, section, newBlock };
}
export type BlockChecker = ReturnType<typeof blockChecker>;
const newBlockId = () => `b${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

export function checkBlocks(input: unknown, mediaPrefix: string, newId = newBlockId): CheckedBlocks {
  const check = blockChecker(mediaPrefix);
  const result = (blocks: Checked[] = []): CheckedBlocks => ({ doc: { v: 2, blocks }, errors: check.errors.slice(0, 20), removed: [...check.removed] });
  if (!Array.isArray(input) || !input.length || input.length > MAX_BLOCKS) { check.errors.push(`blocks: must be a list of 1 to ${MAX_BLOCKS} blocks`); return result(); }
  const blocks = input.map((raw, i) => check.newBlock(raw, `blocks[${i}]`, newId));
  if (!check.errors.length && JSON.stringify(blocks).length > MAX_PAGE_SIZE) check.errors.push(`blocks: the page is too large, at most ${MAX_PAGE_SIZE} characters`);
  return result(blocks);
}
