import { isHttpUrl } from './defs';

/**
 * When a block draws nothing. The blocks use these conditions themselves, and `BlockRenderer` uses them to
 * find the section that is really the one above a section edge.
 */
type Props = Record<string, unknown>;
const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';
type Item = { image: string; title: string; text: string; question: string };
const list = (v: unknown) => (Array.isArray(v) ? (v as Item[]) : []);

export const shownImages = <T extends { image: string }>(images: T[]): T[] => images.filter((i) => isHttpUrl(i.image));
export const shownQuotes = <T extends { text: string }>(items: T[]): T[] => items.filter((i) => filled(i.text));
export const shownFeatures = <T extends { title: string; text: string }>(items: T[]): T[] => items.filter((i) => filled(i.title) || filled(i.text));
export const shownQuestions = <T extends { question: string }>(items: T[]): T[] => items.filter((i) => filled(i.question));

export const bannerHasText = (p: { heading?: unknown; text?: unknown; buttonLabel?: unknown }) =>
  filled(p.heading) || filled(p.text) || filled(p.buttonLabel);

/** Known from the block's own fields. In the editor's preview, empty lists explain themselves instead. */
export function isEmptyBlock(type: string, p: Props, ctx: { preview: boolean; hasNativeContent: boolean }): boolean {
  switch (type) {
    case 'imageBanner': return !isHttpUrl(p.image) && !bannerHasText(p);
    case 'features': return !shownFeatures(list(p.items)).length && !p.heading && !p.intro;
    case 'faq': return !shownQuestions(list(p.items)).length && !p.heading;
    case 'text': return !p.html;
    case 'gallery': return !ctx.preview && !shownImages(list(p.images)).length;
    case 'quotes': return !ctx.preview && p.source === 'own' && !shownQuotes(list(p.items)).length;
    case 'pageContent': return !ctx.preview && !ctx.hasNativeContent;
    default: return false;
  }
}
