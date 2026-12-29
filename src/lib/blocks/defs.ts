import { BLOCK_DEFAULT_FIELDS, STANDARD } from './blockDefaults';
import { z } from 'zod';
import { toEmbedUrl } from '@/lib/videoEmbed';
import { sanitizeHref } from '@/lib/navigation';
import { FEATURE_ICONS } from '@/lib/featureIcons';
import type { ModuleId } from '@/modules/settings';

/**
 * Block definitions without React: zod schema, default values, form fields,
 * accessibility checks and (for layout blocks) which children are allowed.
 * Components and icons are attached in `src/components/blocks/registry.tsx`,
 * so that the parser and the tests do not pull in UI.
 *
 * New block ⇒ add a def here, a `Render` in the registry and labels
 * under `pages.blocks.<type>` in admin.json (sv + en). New fields should be
 * optional with a default value, then `v` does not need to be bumped.
 */

/** Empty string or http(s) address. */
const urlField = (max = 2000) =>
  z.string().trim().max(max).refine((v) => v === '' || /^https?:\/\//i.test(v), { message: 'url' }).default('');

/** Empty, or approved by `sanitizeHref` — the same rule as the menu and the hero CTA. */
const hrefField = () =>
  z.string().trim().max(500).refine((v) => v === '' || sanitizeHref(v) !== null, { message: 'href' }).default('');

/** For image lists: an item with a bad address must not make the parser drop the whole list. `checks` reports it. */
export const isHttpUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//i.test(v.trim());

const text = (max: number) => z.string().max(max).default('');

export type FieldKind = 'text' | 'textarea' | 'richtext' | 'image' | 'href' | 'url' | 'choice' | 'faqItems' | 'featureItems' | 'imageItems' | 'quoteItems';

export type FieldDef = {
  name: string;
  kind: FieldKind;
  /** For `choice`: allowed values. Labels: `pages.options.<name>.<value>`. */
  options?: readonly string[];
};

export type IssueSeverity = 'error' | 'warning';
export type BlockIssue = { code: string; severity: IssueSeverity };

export type BlockDef = {
  type: string;
  schema: z.ZodObject<z.ZodRawShape>;
  fields: readonly FieldDef[];
  /** Item schemas of the list fields: the parser reads the lists item by item, so one bad item never costs the others. */
  items?: Record<string, z.ZodObject<z.ZodRawShape>>;
  /** Checks per block. `error` blocks publishing. */
  checks?: (props: Record<string, unknown>) => BlockIssue[];
  /** false ⇒ the block draws its own background and spacing (hero); the section style is not used. */
  sectionStyle?: boolean;
  /** Only layout blocks (do not exist in v0.1). Other blocks with `children` ⇒ the children are ignored. */
  container?: { allow: readonly string[]; max?: number };
  /** Dynamic block that shows a module's content; module off ⇒ the block is not drawn. */
  module?: ModuleId;
  /** Only on system pages with their own content (the page's built-in list or form). */
  systemOnly?: boolean;
  /** Only on campaign pages: the block shows the campaign's data (not drawn on other pages). */
  campaignOnly?: boolean;
  /** Show the block's help text (pages.blockHelp.<type>) above its fields. */
  note?: boolean;
  /** Fields shown only when another field has a certain value (e.g. image only for an image background). A list ⇒ all must hold. */
  showIf?: Record<string, ShowCondition | readonly ShowCondition[]>;
};
export type ShowCondition = { field: string; values: readonly string[] };
export const conditionsOf = (def: BlockDef, field: string): readonly ShowCondition[] => {
  const cond = def.showIf?.[field];
  return !cond ? [] : 'field' in cond ? [cond] : cond;
};

/** `standard` first in the design choices ⇒ the theme's central default (blockDefaults.ts). */
export const HERO_ALIGNS = [STANDARD, ...BLOCK_DEFAULT_FIELDS.heroAlign.options] as const;
/** `standard` ⇒ the standard hero (Admin → Pages, at the top). Other values are the theme's hero styles. */
export const HERO_BACKGROUNDS = ['standard', 'gradient', 'contours', 'horizon', 'image'] as const;
export const HERO_OVERLAYS = ['standard', 'none', 'light', 'medium', 'strong'] as const;
export const HERO_SIZES = [STANDARD, ...BLOCK_DEFAULT_FIELDS.heroSize.options] as const;
export const FEATURE_COLUMNS = ['auto', '1', '2', '3', '4'] as const;
export const FEATURE_STYLES = [STANDARD, ...BLOCK_DEFAULT_FIELDS.featuresStyle.options] as const;
export const LIST_LIMITS = ['3', '6', '9', '12'] as const;
export const SERVICE_SELECTIONS = ['featured', 'all'] as const;
export const POST_SELECTIONS = ['featured', 'latest'] as const;
/** The neutral legal templates the legalText block can show (src/lib/privacyPolicy.ts and siblings). */
export const LEGAL_DOCUMENTS = ['privacy', 'terms', 'accessibility'] as const;
export const FEATURE_ICON_KEYS = Object.keys(FEATURE_ICONS);
export const IMAGE_POSITIONS = ['left', 'right'] as const;
export const IMAGE_RATIOS = ['auto', 'square', 'landscape', 'portrait'] as const;
export const BANNER_LAYOUTS = ['center', 'left', 'box'] as const;
export const BANNER_HEIGHTS = ['small', 'medium', 'large'] as const;
export const GALLERY_LAYOUTS = ['grid', 'mosaic', 'row'] as const;
export const GALLERY_MAX = 12;
export const QUOTE_SOURCES = ['own', 'reviews'] as const;
export const QUOTE_LAYOUTS = ['single', 'photo', 'cards'] as const;
export const QUOTES_MAX = 12;
export const CTA_STYLES = [STANDARD, ...BLOCK_DEFAULT_FIELDS.ctaStyle.options] as const;
export const FAQ_STYLES = [STANDARD, ...BLOCK_DEFAULT_FIELDS.faqStyle.options] as const;

const heroSchema = z.object({
  eyebrow: text(120),
  title: text(200),
  titleLine2: text(200),
  subtitle: text(500),
  ctaLabel: text(80),
  ctaHref: hrefField(),
  cta2Label: text(80),
  cta2Href: hrefField(),
  videoUrl: z.string().trim().max(2000).default(''),
  align: z.enum(HERO_ALIGNS).default(STANDARD),
  size: z.enum(HERO_SIZES).default(STANDARD),
  background: z.enum(HERO_BACKGROUNDS).default('standard'),
  image: urlField(),
  overlay: z.enum(HERO_OVERLAYS).default('standard'),
});

const featureItemSchema = z.object({
  icon: z.string().max(40).default('CheckCircle'),
  title: z.string().max(200).default(''),
  text: z.string().max(1000).default(''),
});

const featuresSchema = z.object({
  heading: text(200),
  intro: text(1000),
  items: z.array(featureItemSchema).max(12).default([]),
  columns: z.enum(FEATURE_COLUMNS).default('auto'),
  style: z.enum(FEATURE_STYLES).default(STANDARD),
});

/** Common to the dynamic list blocks (services, courses, blog, events). */
const listBase = {
  heading: text(200),
  intro: text(1000),
  limit: z.enum(LIST_LIMITS).default('3'),
  /** Link to the module's page below the list; empty ⇒ no link. */
  linkLabel: text(80),
};
const servicesSchema = z.object({ ...listBase, selection: z.enum(SERVICE_SELECTIONS).default('featured') });
const blogPostsSchema = z.object({ ...listBase, selection: z.enum(POST_SELECTIONS).default('featured') });
const coursesSchema = z.object(listBase);
const eventsSchema = z.object(listBase);
const pageContentSchema = z.object({});
const legalTextSchema = z.object({ document: z.enum(LEGAL_DOCUMENTS).default('privacy') });

const textSchema = z.object({
  html: text(100_000),
});

const imageTextSchema = z.object({
  image: urlField(),
  alt: text(300),
  heading: text(200),
  html: text(20_000),
  imagePosition: z.enum(IMAGE_POSITIONS).default('left'),
  imageRatio: z.enum(IMAGE_RATIOS).default('auto'),
});

const imageBannerSchema = z.object({
  image: urlField(),
  alt: text(300),
  heading: text(200),
  text: text(500),
  buttonLabel: text(80),
  buttonHref: hrefField(),
  layout: z.enum(BANNER_LAYOUTS).default('center'),
  height: z.enum(BANNER_HEIGHTS).default('medium'),
});

// No limits here: what the admin has typed is kept when a draft is opened again, and `checks` reports
// bad addresses, texts that are too long and too many items (all of them block publishing).
const imageItemSchema = z.object({
  image: z.string().trim().default(''),
  alt: z.string().default(''),
});
/** Room for a short text on the smallest image of the gallery, two in a row on a narrow phone. */
export const OVERLAY_TEXT_MAX = 60;
const ITEM_LIMITS: Record<string, number> = { image: 2000, alt: 300, text: 1000, name: 120, role: 120, overlayText: OVERLAY_TEXT_MAX };
const listChecks = (items: Record<string, unknown>[], max: number): BlockIssue[] => {
  const out: BlockIssue[] = [];
  if (items.length > max) out.push({ code: 'tooManyItems', severity: 'error' });
  if (items.some((i) => Object.entries(ITEM_LIMITS).some(([k, limit]) => s(i[k]).length > limit))) out.push({ code: 'itemTooLong', severity: 'error' });
  return out;
};
const galleryItemSchema = imageItemSchema.extend({
  /** Shown on top of the image. */
  overlayText: z.string().default(''),
  /** A click follows it instead of enlarging the image. Checked with `sanitizeHref` in `checks` and when it is drawn. */
  href: z.string().trim().default(''),
});
const gallerySchema = z.object({
  heading: text(200),
  images: z.array(galleryItemSchema).default([]),
  layout: z.enum(GALLERY_LAYOUTS).default('grid'),
});

const quoteItemSchema = imageItemSchema.extend({
  text: z.string().default(''),
  name: z.string().default(''),
  role: z.string().default(''),
});
const quotesSchema = z.object({
  heading: text(200),
  source: z.enum(QUOTE_SOURCES).default('own'),
  layout: z.enum(QUOTE_LAYOUTS).default('single'),
  items: z.array(quoteItemSchema).default([]),
  limit: z.enum(LIST_LIMITS).default('3'),
});

const ctaSchema = z.object({
  heading: text(200),
  text: text(1000),
  buttonLabel: text(80),
  buttonHref: hrefField(),
  style: z.enum(CTA_STYLES).default(STANDARD),
});

const faqItemSchema = z.object({
  question: z.string().max(300).default(''),
  answer: z.string().max(3000).default(''),
});

const faqSchema = z.object({
  heading: text(200),
  items: z.array(faqItemSchema).max(50).default([]),
  style: z.enum(FAQ_STYLES).default(STANDARD),
});

/** Campaign blocks: show the campaign's own data; empty fields ⇒ the campaign's texts. */
const campaignHeroSchema = z.object({
  title: text(200),
  subtitle: text(500),
});
const campaignOffersSchema = z.object({
  productsHeading: text(200),
  eventsHeading: text(200),
  postsHeading: text(200),
});
const emptySchema = z.object({});
const campaignVideoSchema = z.object({ caption: text(500) });

const videoSchema = z.object({
  url: z.string().trim().max(2000).default(''),
  title: text(200),
  caption: text(500),
});

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Images in the RichTextEditor's HTML without alt text. Only a warning: the editor's
 * image dialog has no alt field yet, so the admin cannot fix it there. An image with
 * the text block has the alt field and blocks publishing.
 */
export function richtextImagesWithoutAlt(html: unknown): number {
  if (typeof html !== 'string') return 0;
  return (html.match(/<img\b[^>]*>/gi) ?? []).filter((tag) => !/\balt\s*=\s*("[^"]*[^"\s][^"]*"|'[^']*[^'\s][^']*')/i.test(tag)).length;
}
const richtextChecks = (html: unknown): BlockIssue[] =>
  richtextImagesWithoutAlt(html) ? [{ code: 'richtextImageAltMissing', severity: 'warning' }] : [];

type ImageItem = Record<string, unknown> & { image?: unknown; alt?: unknown };
/** Images in a list: an unusable address or a missing alt text blocks publishing. */
const imageItemChecks = (images: ImageItem[]): BlockIssue[] => {
  const used = images.filter((i) => s(i.image));
  const out: BlockIssue[] = [];
  if (used.some((i) => !isHttpUrl(i.image))) out.push({ code: 'imageUrlInvalid', severity: 'error' });
  if (used.some((i) => !s(i.alt))) out.push({ code: 'imageAltMissing', severity: 'error' });
  return out;
};

const LIST_FIELDS: readonly FieldDef[] = [
  { name: 'heading', kind: 'text' },
  { name: 'intro', kind: 'textarea' },
  { name: 'limit', kind: 'choice', options: LIST_LIMITS },
  { name: 'linkLabel', kind: 'text' },
];

export const BLOCK_DEFS: Record<string, BlockDef> = {
  hero: {
    type: 'hero',
    schema: heroSchema,
    sectionStyle: false,
    fields: [
      { name: 'eyebrow', kind: 'text' },
      { name: 'title', kind: 'text' },
      { name: 'titleLine2', kind: 'text' },
      { name: 'subtitle', kind: 'textarea' },
      { name: 'ctaLabel', kind: 'text' },
      { name: 'ctaHref', kind: 'href' },
      { name: 'cta2Label', kind: 'text' },
      { name: 'cta2Href', kind: 'href' },
      { name: 'videoUrl', kind: 'url' },
      { name: 'align', kind: 'choice', options: HERO_ALIGNS },
      { name: 'size', kind: 'choice', options: HERO_SIZES },
      { name: 'background', kind: 'choice', options: HERO_BACKGROUNDS },
      { name: 'image', kind: 'image' },
      { name: 'overlay', kind: 'choice', options: HERO_OVERLAYS },
    ],
    showIf: {
      image: { field: 'background', values: ['image'] },
      overlay: { field: 'background', values: ['image'] },
    },
    checks: (p) => {
      const out: BlockIssue[] = [];
      if (!s(p.title)) out.push({ code: 'heroTitleMissing', severity: 'warning' });
      if (p.background === 'image' && !s(p.image)) out.push({ code: 'heroImageMissing', severity: 'warning' });
      if (s(p.videoUrl) && !toEmbedUrl(s(p.videoUrl))) out.push({ code: 'videoUrlInvalid', severity: 'warning' });
      return out;
    },
  },
  features: {
    type: 'features',
    schema: featuresSchema,
    items: { items: featureItemSchema },
    fields: [
      { name: 'heading', kind: 'text' },
      { name: 'intro', kind: 'textarea' },
      { name: 'items', kind: 'featureItems' },
      { name: 'columns', kind: 'choice', options: FEATURE_COLUMNS },
      { name: 'style', kind: 'choice', options: FEATURE_STYLES },
    ],
    checks: (p) => {
      const items = Array.isArray(p.items) ? (p.items as { title?: unknown; text?: unknown }[]) : [];
      if (items.length === 0) return [{ code: 'featuresEmpty', severity: 'warning' }];
      return items.some((i) => !s(i.title) && !s(i.text)) ? [{ code: 'featureItemEmpty', severity: 'warning' }] : [];
    },
  },
  services: {
    type: 'services',
    schema: servicesSchema,
    module: 'services',
    fields: [...LIST_FIELDS, { name: 'selection', kind: 'choice', options: SERVICE_SELECTIONS }],
  },
  courses: {
    type: 'courses',
    schema: coursesSchema,
    module: 'courses',
    fields: LIST_FIELDS,
  },
  blogPosts: {
    type: 'blogPosts',
    schema: blogPostsSchema,
    module: 'blog',
    fields: [...LIST_FIELDS, { name: 'selection', kind: 'choice', options: POST_SELECTIONS }],
  },
  events: {
    type: 'events',
    schema: eventsSchema,
    module: 'community',
    fields: LIST_FIELDS,
  },
  legalText: {
    type: 'legalText',
    schema: legalTextSchema,
    note: true,
    fields: [{ name: 'document', kind: 'choice', options: LEGAL_DOCUMENTS }],
  },
  pageContent: {
    type: 'pageContent',
    schema: pageContentSchema,
    sectionStyle: false,
    systemOnly: true,
    fields: [],
  },
  text: {
    type: 'text',
    schema: textSchema,
    fields: [{ name: 'html', kind: 'richtext' }],
    checks: (p) => richtextChecks(p.html),
  },
  imageText: {
    type: 'imageText',
    schema: imageTextSchema,
    fields: [
      { name: 'image', kind: 'image' },
      { name: 'alt', kind: 'text' },
      { name: 'heading', kind: 'text' },
      { name: 'html', kind: 'richtext' },
      { name: 'imagePosition', kind: 'choice', options: IMAGE_POSITIONS },
      { name: 'imageRatio', kind: 'choice', options: IMAGE_RATIOS },
    ],
    checks: (p) => {
      const out = richtextChecks(p.html);
      if (!s(p.image)) out.unshift({ code: 'imageMissing', severity: 'warning' });
      else if (!s(p.alt)) out.unshift({ code: 'imageAltMissing', severity: 'error' });
      return out;
    },
  },
  // The database has the same rule for imageAltMissing (trigger function pages_enforce_publishable).
  // Change both together: it must never refuse something the checks here allow.
  imageBanner: {
    type: 'imageBanner',
    schema: imageBannerSchema,
    sectionStyle: false,
    fields: [
      { name: 'image', kind: 'image' },
      { name: 'alt', kind: 'text' },
      { name: 'heading', kind: 'text' },
      { name: 'text', kind: 'textarea' },
      { name: 'buttonLabel', kind: 'text' },
      { name: 'buttonHref', kind: 'href' },
      { name: 'layout', kind: 'choice', options: BANNER_LAYOUTS },
      { name: 'height', kind: 'choice', options: BANNER_HEIGHTS },
    ],
    checks: (p) => {
      const out: BlockIssue[] = [];
      if (!s(p.image)) out.push({ code: 'imageMissing', severity: 'warning' });
      else if (!s(p.alt)) out.push({ code: 'imageAltMissing', severity: 'error' });
      if (s(p.buttonLabel) && !s(p.buttonHref)) out.push({ code: 'ctaHrefMissing', severity: 'warning' });
      return out;
    },
  },
  gallery: {
    type: 'gallery',
    schema: gallerySchema,
    items: { images: galleryItemSchema },
    fields: [
      { name: 'heading', kind: 'text' },
      { name: 'layout', kind: 'choice', options: GALLERY_LAYOUTS },
      { name: 'images', kind: 'imageItems' },
    ],
    checks: (p) => {
      const images = Array.isArray(p.images) ? (p.images as ImageItem[]) : [];
      return [
        ...listChecks(images, GALLERY_MAX),
        ...(images.some((i) => s(i.image)) ? imageItemChecks(images) : [{ code: 'galleryEmpty', severity: 'warning' } as const]),
        ...(images.some((i) => s(i.image) && s(i.href) && !sanitizeHref(s(i.href))) ? [{ code: 'imageHrefInvalid', severity: 'error' } as const] : []),
      ];
    },
  },
  quotes: {
    type: 'quotes',
    schema: quotesSchema,
    items: { items: quoteItemSchema },
    fields: [
      { name: 'heading', kind: 'text' },
      { name: 'source', kind: 'choice', options: QUOTE_SOURCES },
      { name: 'layout', kind: 'choice', options: QUOTE_LAYOUTS },
      { name: 'limit', kind: 'choice', options: LIST_LIMITS },
      { name: 'items', kind: 'quoteItems' },
    ],
    showIf: {
      items: { field: 'source', values: ['own'] },
      limit: [{ field: 'source', values: ['reviews'] }, { field: 'layout', values: ['cards'] }],
    },
    checks: (p) => {
      if (p.source === 'reviews') return p.layout === 'photo' ? [{ code: 'quotesReviewPhoto', severity: 'warning' }] : [];
      const items = (Array.isArray(p.items) ? (p.items as ImageItem[]) : []).filter((i) => s(i.text));
      const out = listChecks(Array.isArray(p.items) ? (p.items as ImageItem[]) : [], QUOTES_MAX);
      if (!items.length) return [...out, { code: 'quotesEmpty', severity: 'warning' }];
      // Only what is shown is checked: the photo of the first quote, in the layout with a photo.
      if (p.layout === 'photo') out.push(...(s(items[0].image) ? imageItemChecks([items[0]]) : [{ code: 'quotePhotoMissing', severity: 'warning' } as const]));
      if (p.layout !== 'cards' && items.length > 1) out.push({ code: 'quotesOnlyFirst', severity: 'warning' });
      return out;
    },
  },
  cta: {
    type: 'cta',
    schema: ctaSchema,
    fields: [
      { name: 'heading', kind: 'text' },
      { name: 'text', kind: 'textarea' },
      { name: 'buttonLabel', kind: 'text' },
      { name: 'buttonHref', kind: 'href' },
      { name: 'style', kind: 'choice', options: CTA_STYLES },
    ],
    checks: (p) => (s(p.buttonLabel) && !s(p.buttonHref) ? [{ code: 'ctaHrefMissing', severity: 'warning' }] : []),
  },
  faq: {
    type: 'faq',
    schema: faqSchema,
    items: { items: faqItemSchema },
    fields: [
      { name: 'heading', kind: 'text' },
      { name: 'items', kind: 'faqItems' },
      { name: 'style', kind: 'choice', options: FAQ_STYLES },
    ],
    checks: (p) => {
      const items = Array.isArray(p.items) ? (p.items as { question?: unknown }[]) : [];
      if (items.length === 0) return [{ code: 'faqEmpty', severity: 'warning' }];
      return items.some((i) => !s(i.question)) ? [{ code: 'faqQuestionMissing', severity: 'warning' }] : [];
    },
  },
  video: {
    type: 'video',
    schema: videoSchema,
    fields: [
      { name: 'url', kind: 'url' },
      { name: 'title', kind: 'text' },
      { name: 'caption', kind: 'text' },
    ],
    checks: (p) => {
      const out: BlockIssue[] = [];
      if (!toEmbedUrl(s(p.url))) out.push({ code: 'videoUrlInvalid', severity: 'warning' });
      if (!s(p.title)) out.push({ code: 'videoTitleMissing', severity: 'warning' });
      return out;
    },
  },
  campaignHero: {
    type: 'campaignHero',
    schema: campaignHeroSchema,
    sectionStyle: false,
    campaignOnly: true,
    fields: [
      { name: 'title', kind: 'text' },
      { name: 'subtitle', kind: 'textarea' },
    ],
  },
  campaignCountdown: {
    type: 'campaignCountdown',
    schema: emptySchema,
    campaignOnly: true,
    fields: [],
  },
  campaignCoupon: {
    type: 'campaignCoupon',
    schema: emptySchema,
    campaignOnly: true,
    fields: [],
  },
  campaignVideo: {
    type: 'campaignVideo',
    schema: campaignVideoSchema,
    campaignOnly: true,
    fields: [{ name: 'caption', kind: 'text' }],
  },
  campaignBody: {
    type: 'campaignBody',
    schema: emptySchema,
    campaignOnly: true,
    fields: [],
  },
  campaignOffers: {
    type: 'campaignOffers',
    schema: campaignOffersSchema,
    campaignOnly: true,
    fields: [
      { name: 'productsHeading', kind: 'text' },
      { name: 'eventsHeading', kind: 'text' },
      { name: 'postsHeading', kind: 'text' },
    ],
  },
  campaignFreebie: {
    type: 'campaignFreebie',
    schema: emptySchema,
    campaignOnly: true,
    fields: [],
  },
};

/** The order in the "Add block" menu. */
export const BLOCK_TYPES = [
  'hero', 'text', 'imageText', 'imageBanner', 'gallery', 'quotes', 'features', 'cta', 'faq', 'video',
  'services', 'courses', 'blogPosts', 'events', 'legalText', 'pageContent',
  'campaignHero', 'campaignCountdown', 'campaignCoupon', 'campaignVideo', 'campaignBody', 'campaignOffers', 'campaignFreebie',
] as const;
/** Groups in the "Add block" menu. */
export const BLOCK_GROUPS: { id: 'content' | 'dynamic' | 'system' | 'campaign'; types: readonly BlockType[] }[] = [
  { id: 'content', types: ['hero', 'text', 'imageText', 'imageBanner', 'gallery', 'quotes', 'features', 'cta', 'faq', 'video'] },
  { id: 'dynamic', types: ['services', 'courses', 'blogPosts', 'events', 'legalText'] },
  { id: 'system', types: ['pageContent'] },
  { id: 'campaign', types: ['campaignHero', 'campaignCountdown', 'campaignCoupon', 'campaignVideo', 'campaignBody', 'campaignOffers', 'campaignFreebie'] },
];
export type BlockType = (typeof BLOCK_TYPES)[number];

/** Default values = the schema parsed on an empty object. */
export function blockDefaults(type: string, defs: Record<string, BlockDef> = BLOCK_DEFS): Record<string, unknown> {
  const def = defs[type];
  return def ? def.schema.parse({}) : {};
}
