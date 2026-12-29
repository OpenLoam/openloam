/**
 * The queries of the read tools. Always explicit columns, never `*`: a new column is not sent to an AI until
 * someone adds it here. Without "may read unpublished content" everything goes through the anon key, so the
 * policies for visitors decide, and the filters below narrow it further (content.ts checks each row once more).
 */
import type { ContentSource, Row } from './content.ts';
import type { Original } from './proposals.ts';
import { type DraftKind, INSTALLED } from './drafts.ts';

const COURSE = 'id, slug, language, title, description, is_published, listed, updated_at';
const MODULE = 'id, title, position, available_from';
const LESSON_TITLE = 'id, module_id, title, position, content_type, is_free_preview';
const LESSON = `id, title, content_type, is_free_preview, content_html, content, modules!inner(title, available_from, courses!inner(${COURSE}))`;
const POST_ITEM = 'id, slug, lang, title, excerpt, is_published, published_at, scheduled_unpublish_at, updated_at';
const PAGE_ITEM = 'id, slug, lang, title, system_key, campaign_id, status, published_at, updated_at, seo_title, seo_description';

/** The few query methods used here. Loose instead of the supabase-js type: see _shared/payments.ts. */
interface Query extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  select(columns: string): Query;
  eq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  in(column: string, values: unknown[]): Query;
  or(filter: string): Query;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): Query;
  range(from: number, to: number): Query;
  maybeSingle(): Query;
}
export interface Client { from(table: string): unknown; rpc(fn: string, args: Record<string, unknown>): unknown }
const table = (client: Client, name: string) => client.from(name) as Query;

async function run<T>(query: Query): Promise<T | null> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T | null;
}

/** What the proposed changes need, besides the read tools. */
export interface ChangeSource {
  /** The languages the site offers. */
  languages(): Promise<string[]>;
  /** The whole original, whoever may see it: the handler has checked that the key may (isVisible). */
  original(kind: DraftKind, id: string): Promise<Original | null>;
  /** The same page in another language: a built-in page by its key, others by their address. */
  pageIn(all: boolean, page: { slug: string; systemKey: string | null }, lang: string): Promise<Row | null>;
}

export function contentSource(service: Client, visitor: Client, now = () => new Date().toISOString()): ContentSource & ChangeSource {
  const from = (all: boolean, name: string) => table(all ? service : visitor, name);
  const courses = (all: boolean) => {
    const q = from(all, 'courses').select(COURSE);
    return all ? q : q.eq('is_published', true).eq('listed', true);
  };
  const posts = (all: boolean, columns: string) => {
    const q = from(all, 'blog_posts').select(columns);
    return all ? q : q.eq('is_published', true)
      .or(`published_at.is.null,published_at.lte.${now()}`)
      .or(`scheduled_unpublish_at.is.null,scheduled_unpublish_at.gt.${now()}`);
  };
  const pages = (all: boolean, columns: string) => {
    const q = from(all, 'pages').select(columns).is('campaign_id', null);
    return all ? q : q.eq('status', 'published').or(`published_at.is.null,published_at.lte.${now()}`);
  };

  return {
    // The same rules as parseEnabledLanguages in src/lib/languages.ts: missing, broken or empty ⇒ all installed.
    languages: async () => {
      const rows = await run<{ value: string }[]>(table(service, 'admin_settings').select('value').in('key', ['languages']));
      try {
        const v = JSON.parse(rows?.[0]?.value ?? 'null');
        const enabled = v?.v === 1 && Array.isArray(v.enabled) ? INSTALLED.filter((code) => v.enabled.includes(code)) : [];
        return enabled.length ? enabled : INSTALLED;
      } catch { return INSTALLED; }
    },
    site: async () => {
      const rows = await run<{ key: string; value: string }[]>(table(service, 'admin_settings').select('key, value').in('key', ['modules', 'site_lock']));
      const parsed = (key: string): Row => {
        try {
          const v = JSON.parse(rows?.find((r) => r.key === key)?.value ?? 'null');
          return v?.v === 1 ? v : {};
        } catch { return {}; }
      };
      // The same defaults as src/modules/settings.ts and src/lib/siteLock.ts: on, and open.
      const enabled = (parsed('modules').enabled ?? {}) as Row;
      return { modulesOff: Object.keys(enabled).filter((id) => enabled[id] === false), locked: parsed('site_lock').enabled === true };
    },

    courses: async (all, a, b) => (await run<Row[]>(courses(all).order('created_at', { ascending: false }).order('id').range(a, b))) ?? [],
    course: async (all, id) => {
      const course = await run<Row>(courses(all).eq('id', id).maybeSingle());
      if (!course) return null;
      const modules = (await run<Row[]>(from(all, 'modules').select(MODULE).eq('course_id', id).order('position'))) ?? [];
      // The policies give a visitor only the free previews; the titles of the rest are public through this function.
      const lessons = all
        ? await run<Row[]>(table(service, 'lessons').select(LESSON_TITLE).in('module_id', modules.map((m) => m.id)))
        : await run<Row[]>(visitor.rpc('get_course_outline', { p_course_id: id }) as Query);
      return { course, modules, lessons: lessons ?? [] };
    },
    lesson: async (all, id) => {
      const q = from(all, 'lessons').select(LESSON).eq('id', id);
      const row = await run<Row>((all ? q : q.eq('is_free_preview', true).or('content_type.is.null,content_type.neq.coaching')).maybeSingle());
      if (!row) return null;
      const { modules, ...lesson } = row;
      const { courses: course, ...module } = modules as Row;
      return { lesson, module, course: course as Row };
    },

    posts: async (all, a, b) =>
      (await run<Row[]>(posts(all, POST_ITEM).order('published_at', { ascending: false, nullsFirst: true }).order('id').range(a, b))) ?? [],
    // The film's address stops here: only whether there is one goes on.
    post: async (all, id) => {
      const row = await run<Row>(posts(all, `${POST_ITEM}, body, video_url`).eq('id', id).maybeSingle());
      if (!row) return null;
      const { video_url, ...post } = row;
      return { ...post, has_film: typeof video_url === 'string' && video_url.trim() !== '' };
    },

    pages: async (all, a, b) => (await run<Row[]>(pages(all, PAGE_ITEM).order('created_at', { ascending: false }).order('id').range(a, b))) ?? [],
    page: (all, id) => run<Row>(pages(all, `${PAGE_ITEM}, blocks`).eq('id', id).maybeSingle()),
    pageIn: (all, page, lang) => {
      const q = pages(all, PAGE_ITEM).eq('lang', lang);
      return run<Row>((page.systemKey ? q.eq('system_key', page.systemKey) : q.is('system_key', null).eq('slug', page.slug)).maybeSingle());
    },

    // `base` has exactly the columns that save_mcp_proposal compares. The film's address stops here, as above.
    original: async (kind, id) => {
      if (kind === 'blog') {
        const row = await run<Row>(table(service, 'blog_posts').select('title, lang, excerpt, body, slug, video_url').eq('id', id).maybeSingle());
        if (!row) return null;
        const { slug, video_url, ...base } = row;
        return { base, slug: String(slug), systemKey: null, hasFilm: typeof video_url === 'string' && video_url.trim() !== '' };
      }
      const row = await run<Row>(pages(true, 'title, lang, seo_title, seo_description, blocks, slug, system_key').eq('id', id).maybeSingle());
      if (!row) return null;
      const { slug, system_key, ...base } = row;
      return { base, slug: String(slug), systemKey: typeof system_key === 'string' ? system_key : null, hasFilm: false };
    },
  };
}
