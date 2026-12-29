/**
 * What an AI may read of a block page: the texts and button links of each known block. Everything else is
 * left out: video and image addresses, the design choices, and nested blocks (no block has any today). An unknown
 * block gives only its type. A film gives only `hasFilm: true`, never its address or service.
 * src/test/readableBlocks.test.ts keeps this in step with src/lib/blocks/defs.ts.
 */
import { readableHtml } from './readableHtml.ts';

type Field = 'text' | 'html' | 'film' | readonly string[];
export const READABLE_BLOCKS: Readonly<Record<string, Readonly<Record<string, Field>>>> = {
  hero: {
    eyebrow: 'text', title: 'text', titleLine2: 'text', subtitle: 'text',
    ctaLabel: 'text', ctaHref: 'text', cta2Label: 'text', cta2Href: 'text', videoUrl: 'film',
  },
  text: { html: 'html' },
  imageText: { alt: 'text', heading: 'text', html: 'html' },
  imageBanner: { alt: 'text', heading: 'text', text: 'text', buttonLabel: 'text', buttonHref: 'text' },
  gallery: { heading: 'text', images: ['alt', 'overlayText', 'href'] },
  quotes: { heading: 'text', items: ['text'] }, // not whose words they are: a person, often a participant
  features: { heading: 'text', intro: 'text', items: ['title', 'text'] },
  cta: { heading: 'text', text: 'text', buttonLabel: 'text', buttonHref: 'text' },
  faq: { heading: 'text', items: ['question', 'answer'] },
  video: { url: 'film', title: 'text', caption: 'text' },
  services: { heading: 'text', intro: 'text', linkLabel: 'text' },
  courses: { heading: 'text', intro: 'text', linkLabel: 'text' },
  blogPosts: { heading: 'text', intro: 'text', linkLabel: 'text' },
  events: { heading: 'text', intro: 'text', linkLabel: 'text' },
  legalText: {},
  pageContent: {},
};

/** Blocks that show a module's content; the site does not draw them while the module is off (`module` in the defs). */
export const BLOCK_MODULES: Readonly<Record<string, string>> = { services: 'services', courses: 'courses', blogPosts: 'blog', events: 'community' };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Quotes that are saved in the block but not drawn (QuotesBlock.tsx) are left out. */
export function drawnItems<T extends Record<string, unknown>>(type: string, props: Record<string, unknown>, items: T[]): T[] {
  if (type !== 'quotes') return items;
  if (props.source === 'reviews') return [];
  const quotes = items.filter((q) => typeof q.text === 'string' && q.text.trim());
  return props.layout === 'cards' ? quotes : quotes.slice(0, 1);
}

export function readableBlocks(doc: unknown, modulesOff: readonly string[] = []): Record<string, unknown>[] {
  const blocks = isObject(doc) && Array.isArray(doc.blocks) ? doc.blocks : [];
  return blocks.filter(isObject).filter((b) => typeof b.type === 'string' && !modulesOff.includes(BLOCK_MODULES[b.type])).map((b) => {
    const type = b.type as string;
    if (!Object.keys(READABLE_BLOCKS).includes(type)) return { type: type.slice(0, 40), note: 'The content of this block is not available.' };
    const props = isObject(b.props) ? b.props : {};
    const out: Record<string, unknown> = { type };
    for (const [name, field] of Object.entries(READABLE_BLOCKS[type])) {
      const v = props[name];
      if (field === 'film') {
        if (typeof v === 'string' && v.trim()) out.hasFilm = true;
      } else if (typeof field !== 'string') {
        out[name] = drawnItems(type, props, (Array.isArray(v) ? v : []).filter(isObject))
          .map((item) => Object.fromEntries(field.map((f) => [f, typeof item[f] === 'string' ? item[f] : ''])));
      } else if (typeof v === 'string' && v) out[name] = field === 'html' ? readableHtml(v) : v;
    }
    return out;
  });
}
