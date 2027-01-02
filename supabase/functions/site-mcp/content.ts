/**
 * What the read tools return. Two layers, so that one mistake is not enough to leak something:
 *  1. the queries (source.ts): explicit columns, and without "may read unpublished content" the anon key, so that
 *     the row level security for visitors applies
 *  2. here: every row is checked again with `isPublic…`, and only the fields listed below leave the function
 *
 * "Public" = what a visitor sees on the site. Everything else needs the checkbox on the key: drafts, unpublished and
 * unlisted courses, future dates, modules that are switched off (their blocks on a page too), a closed site, lessons
 * that are not free previews (participants pay for them), and coaching lessons. Never here: prices, participants, reflections, authors, Discord, addresses
 * of videos (only that a post or block has one), attachments, bookings and meetings, quiz answers.
 */
import { readableBlocks } from '../_shared/readableBlocks.ts';
import { readableHtml } from '../_shared/readableHtml.ts';

export type Row = Record<string, unknown>;
export interface Site { modulesOff: string[]; locked: boolean }
/** One page of a list, or one item. `all` = also what a visitor cannot see. */
export interface ContentSource {
  site(): Promise<Site>;
  courses(all: boolean, from: number, to: number): Promise<Row[]>;
  course(all: boolean, id: string): Promise<{ course: Row; modules: Row[]; lessons: Row[] } | null>;
  lesson(all: boolean, id: string): Promise<{ course: Row; module: Row; lesson: Row } | null>;
  posts(all: boolean, from: number, to: number): Promise<Row[]>;
  post(all: boolean, id: string): Promise<Row | null>;
  pages(all: boolean, from: number, to: number): Promise<Row[]>;
  page(all: boolean, id: string): Promise<Row | null>;
}

const future = (v: unknown, now: Date) => typeof v === 'string' && v !== '' && !(Date.parse(v) <= now.getTime());

export const isPublicCourse = (c: Row, site: Site) =>
  !site.locked && !site.modulesOff.includes('courses') && c.is_published === true && c.listed === true;
export const isPublicLesson = (l: Row, module: Row, course: Row, site: Site, now: Date) =>
  isPublicCourse(course, site) && l.is_free_preview === true && l.content_type !== 'coaching' && !future(module.available_from, now);
export const isPublicPost = (p: Row, site: Site, now: Date) =>
  !site.locked && !site.modulesOff.includes('blog') && p.is_published === true && !future(p.published_at, now) &&
  (!p.scheduled_unpublish_at || future(p.scheduled_unpublish_at, now));
/** The system pages that belong to a module (src/lib/blocks/systemPages.ts). */
const PAGE_MODULE: Record<string, string> = { kurser: 'courses', instructors: 'courses', tjanster: 'services', blogg: 'blog', gemenskap: 'community' };
export const isPublicPage = (p: Row, site: Site, now: Date) =>
  !site.locked && p.status === 'published' && !future(p.published_at, now) &&
  !site.modulesOff.includes(PAGE_MODULE[String(p.system_key)] ?? '-');
/** Campaign pages belong to Admin → Campaigns, which is not an area of the key. */
export const isPageInArea = (p: Row) => p.campaign_id === null;

const short = (v: unknown, max = 500) => (typeof v === 'string' ? (v.length > max ? `${v.slice(0, max)}…` : v) : null);
const plain = (html: unknown) => readableHtml(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export const courseItem = (c: Row) => ({
  id: c.id, slug: c.slug, language: c.language, title: short(c.title), description: short(plain(c.description), 300),
  published: c.is_published === true, listed: c.listed === true, updatedAt: c.updated_at,
});
export const postItem = (p: Row) => ({
  id: p.id, slug: p.slug, language: p.lang, title: short(p.title), excerpt: short(p.excerpt),
  published: p.is_published === true, publishedAt: p.published_at, updatedAt: p.updated_at,
});
/** One post. `hasFilm` only says that there is a film at the top, never which one. */
export const postDetails = (p: Row) => ({ ...postItem(p), ...(p.has_film === true ? { hasFilm: true } : {}) });
export const pageItem = (p: Row) => ({
  id: p.id, slug: p.slug, language: p.lang, title: short(p.title), systemPage: p.system_key,
  published: p.status === 'published', publishedAt: p.published_at, updatedAt: p.updated_at,
  seoTitle: short(p.seo_title), seoDescription: short(p.seo_description),
});

export function courseBody(course: Row, modules: Row[], lessons: Row[], readable: (lesson: Row, module: Row) => boolean) {
  const byPosition = (a: Row, b: Row) => Number(a.position) - Number(b.position);
  return {
    description: readableHtml(course.description),
    modules: [...modules].sort(byPosition).map((m) => ({
      title: short(m.title),
      lessons: lessons.filter((l) => l.module_id === m.id).sort(byPosition).map((l) => ({
        id: l.id, title: short(l.title), type: l.content_type ?? 'text', freePreview: l.is_free_preview === true, readable: readable(l, m),
      })),
    })),
  };
}

export const lessonItem = (l: Row, m: Row, c: Row) => ({
  id: l.id, title: short(l.title), type: l.content_type ?? 'text', freePreview: l.is_free_preview === true,
  module: short(m.title), course: { id: c.id, title: short(c.title), language: c.language },
});
/**
 * The text of a lesson. A quiz gives its questions and options, not which one is right. `optionsShown`: each
 * participant sees only so many of them, picked at random.
 */
export function lessonBody(l: Row): string {
  if (l.content_type !== 'quiz') return readableHtml(l.content_html);
  try {
    const questions = JSON.parse(String(l.content))?.questions;
    if (!Array.isArray(questions)) return '';
    return JSON.stringify(questions.map((q: Row) => {
      const options = Array.isArray(q?.options) ? q.options.map(String) : [];
      const shown = Number.isInteger(q?.showCount) ? Number(q.showCount) : 0;
      return { question: String(q?.question ?? ''), options, ...(shown >= 2 && shown < options.length ? { optionsShown: shown } : {}) };
    }));
  } catch {
    return '';
  }
}
export const postBody = (p: Row) => readableHtml(p.body);
/** `modulesOff`: blocks of these modules are not drawn on the site, so they are left out. */
export const pageBody = (p: Row, modulesOff: string[]) => JSON.stringify(readableBlocks(p.blocks, modulesOff));
