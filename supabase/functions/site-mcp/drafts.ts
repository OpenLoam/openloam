/**
 * The draft tools: an AI leaves drafts of blog posts and pages; a person publishes them in admin.
 * This file checks and sanitises the content. Whether a draft may be changed or a new copy is left is decided by
 * save_mcp_draft in the database, in the same step as the write (migrations 20261226110000 and 20261227100000).
 */
import { BLOCKS_SCHEMA, checkBlocks, VIDEO_ERROR, VIDEO_HINT } from '../_shared/draftBlocks.ts';
import { cleanDraftHtml } from '../_shared/draftHtml.ts';
import { EMAIL_PACKS } from '../_shared/emailTexts.generated.ts';
import { type Tool, type ToolResult, toolText } from '../_shared/mcpServer.ts';
import { parseVideoAddress, videoAddress } from '../_shared/videoAddress.ts';

export type DraftKind = 'blog' | 'page';
export interface SavedDraft { outcome: string; id?: string; slug?: string }
export interface DraftDeps {
  saveDraft(hash: string, kind: DraftKind, id: string | null, draft: Record<string, unknown>, visible: boolean): Promise<SavedDraft>;
  /** Public addresses of the site's own media: https://<project>/storage/v1/object/public/media/ */
  mediaPrefix: string;
}

export const MAX_BODY_HTML = 100_000;
/** Characters in one request, for a key that may leave drafts. */
export const MAX_DRAFT_REQUEST = 300_000;
export const MAX_TITLE = 200;
export const MAX_SUMMARY = 500;
/** The languages of the site when nothing else is said: English and the installed packs. */
export const INSTALLED = ['en', ...Object.keys(EMAIL_PACKS)];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const RULES = 'Saves a draft that visitors cannot see; a person reads it and publishes it in admin. ' +
  'Leave out `id` for a new draft. With `id` you replace the whole draft, if you created it with this key and nobody has changed or published it since; ' +
  'otherwise the original is left as it is and your text is saved as a new draft. To change something that exists, use the tool that proposes a change instead. ' +
  'Reading gives only `hasFilm: true` where there is a film, never its address: ask the user for the address and send it again, or the film is lost.';
const common = (languages: readonly string[]) => ({
  id: { type: 'string', description: 'The draft to replace, or the post or page your text is a new version of.' },
  title: { type: 'string', minLength: 1, maxLength: MAX_TITLE },
  slug: { type: 'string', pattern: SLUG.source, maxLength: 90, description: 'Last part of the address. Made from the title when left out.' },
  language: { enum: languages },
});
const tool = (languages: readonly string[], name: string, title: string, description: string, properties: Record<string, unknown>, required: string[]): Tool => ({
  name, title, description: `${description} ${RULES}`,
  inputSchema: { type: 'object', properties: { ...common(languages), ...properties }, required: ['title', 'language', ...required], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
});
const summary = (description: string) => ({ type: 'string', maxLength: MAX_SUMMARY, description });

/** `languages`: those the site offers. */
export const draftTools = (languages: readonly string[]): Record<'blog' | 'pages', Tool> => ({
  blog: tool(languages, 'save_blog_draft', 'Leave a blog draft', 'Leaves a draft of a blog post.', {
    excerpt: summary('One or two sentences for the list, as plain text.'),
    body: { type: 'string', minLength: 1, maxLength: MAX_BODY_HTML, description: 'Simple HTML: p, h2, h3, lists, strong, em, a, blockquote, table. No styles, scripts or embeds, and only pictures from the site itself.' },
    videoUrl: { type: 'string', maxLength: 500, description: `The film at the top of the post. ${VIDEO_HINT}` },
  }, ['body']),
  pages: tool(languages, 'save_page_draft', 'Leave a page draft', 'Leaves a draft of a page built with blocks. Pictures and the look of an original do not come along; a person adds them. Films do not either: send their addresses again.', {
    seoTitle: summary('Title for search engines, if other than the title.'),
    seoDescription: summary('Description for search engines.'),
    blocks: BLOCKS_SCHEMA,
  }, ['blocks']),
});

/** Same result as `slugify` in src/lib/blocks/paths.ts. */
const slugify = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 90).replace(/-+$/, '');

/** NUL and half characters cannot be stored in the database. */
export function hasBrokenText(v: unknown): boolean {
  if (typeof v === 'string') return v.includes('\0') || /\p{Surrogate}/u.test(v);
  if (!v || typeof v !== 'object') return false;
  return Object.values(v).some(hasBrokenText);
}

/** `isVisible`: may the key read the row with this id, apart from its own drafts? */
export async function callDraftTool(kind: DraftKind, args: unknown, hash: string, deps: DraftDeps, isVisible: (id: string) => Promise<boolean>, languages: readonly string[] = INSTALLED): Promise<ToolResult> {
  const a = (args && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>;
  const errors: string[] = [];
  let removed: string[] = [];
  const known = Object.keys(draftTools(languages)[kind === 'blog' ? 'blog' : 'pages'].inputSchema.properties as object);
  for (const k of Object.keys(a)) if (!known.includes(k)) errors.push(`${k.slice(0, 40)}: unknown field`);

  const title = typeof a.title === 'string' ? a.title.replace(/\s+/g, ' ').trim() : '';
  if (!title || title.length > MAX_TITLE) errors.push(`title: required, at most ${MAX_TITLE} characters`);
  if (!languages.includes(a.language as string)) errors.push(`language: must be one of: ${languages.join(', ')}`);
  if (a.id !== undefined && (typeof a.id !== 'string' || !UUID.test(a.id))) errors.push('id: must be an id from a list or from an earlier answer');
  const slug = a.slug ?? (slugify(title) || (kind === 'blog' ? 'post' : 'page'));
  if (typeof slug !== 'string' || slug.length > 90 || !SLUG.test(slug)) errors.push('slug: small letters a-z, digits and hyphens, at most 90');
  else if (kind === 'page' && /^(system|kampanj)(-|$)/.test(slug)) errors.push('slug: must not begin with "system" or "kampanj"; choose another slug');
  const optional = (name: string): string | null => {
    const v = a[name];
    if (v === undefined) return null;
    if (typeof v !== 'string' || v.length > MAX_SUMMARY) { errors.push(`${name}: text of at most ${MAX_SUMMARY} characters`); return null; }
    return v.trim() || null;
  };

  const draft: Record<string, unknown> = { title, slug, lang: a.language };
  if (kind === 'blog') {
    draft.excerpt = optional('excerpt');
    if (typeof a.body !== 'string' || a.body.length > MAX_BODY_HTML) errors.push(`body: required, HTML of at most ${MAX_BODY_HTML} characters`);
    else {
      const clean = cleanDraftHtml(a.body, deps.mediaPrefix);
      errors.push(...clean.errors.map((e) => `body: ${e}`));
      if (!clean.html) errors.push('body: is empty');
      else if (clean.html.length > MAX_BODY_HTML) errors.push(`body: at most ${MAX_BODY_HTML} characters`);
      removed = clean.removed;
      draft.body = clean.html;
    }
    // Only sent when there is a film: a database without migration 20261227100000 refuses the whole draft because of
    // the field, so posts without films can still be saved there, and a film is never lost in silence.
    if (a.videoUrl !== undefined && a.videoUrl !== '') {
      const film = parseVideoAddress(a.videoUrl);
      if (film) draft.video_url = videoAddress(film);
      else errors.push(`videoUrl: ${VIDEO_ERROR}`);
    }
  } else {
    draft.seo_title = optional('seoTitle');
    draft.seo_description = optional('seoDescription');
    const checked = checkBlocks(a.blocks, deps.mediaPrefix);
    errors.push(...checked.errors);
    removed = checked.removed;
    draft.blocks = checked.doc;
  }
  if (!errors.length && hasBrokenText(draft)) errors.push('the text contains characters that cannot be saved');
  if (errors.length) return toolText(`Nothing was saved. Correct this and try again:\n- ${errors.slice(0, 20).join('\n- ')}`, true);

  const id = (a.id as string | undefined) ?? null;
  const saved = await deps.saveDraft(hash, kind, id, draft, id !== null && await isVisible(id));
  const refused: Record<string, string> = {
    invalid_key: 'the key is no longer valid.',
    not_allowed: 'the key may only read here.',
    rate_limited: 'too many drafts in the last hour. Try again later.',
    too_large: 'the text is too large.',
    invalid: `the content was not accepted.${draft.video_url ? ' If it is because of the film, the database of the site needs its latest update; tell the admin, or leave the film out.' : ''}`,
    not_found: 'there is nothing with that id. Leave out `id` to save a new draft.',
    full: 'there are too many AI drafts waiting. Ask the admin to go through or delete some of them.',
  };
  const done: Record<string, string> = {
    created: 'Saved a new draft.',
    updated: 'Changed the draft.',
    copied: 'The original was not changed, because it is not an untouched draft of yours. Your text was saved as a new draft instead; use the new id from now on.',
  };
  if (!Object.keys(done).includes(saved.outcome)) return toolText(`Nothing was saved: ${refused[saved.outcome] ?? 'unknown error.'}`, true);
  return toolText([
    JSON.stringify({ outcome: saved.outcome, id: saved.id, slug: saved.slug }),
    `${done[saved.outcome]} Visitors cannot see it. A person reads and publishes it under Admin → ${kind === 'blog' ? 'Blog' : 'Pages'}.` +
      (removed.length ? ` Not allowed and therefore left out: ${removed.join(', ')}.` : ''),
  ]);
}
