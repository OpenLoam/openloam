/**
 * Proposed changes to existing pages and blog posts. The AI reads the original with its settings, sends back
 * what should be different, and the whole new version is saved next to the original, never in it. An admin compares
 * them in the editor and applies or discards the proposal. The database keeps the promise: save_mcp_proposal
 * (migration 20261229120000) writes to the table of proposals only.
 *
 * What the AI may not write is taken from the original here (changeBlocks.ts, keptHtml.ts), and `version` makes sure
 * that the original is still the one it read.
 */
import { BLOCKS_SCHEMA, isObject, MAX_BLOCKS } from '../_shared/draftBlocks.ts';
import { blocksToChange, changeBlocks, htmlChanged, htmlToChange, isChangeableDoc } from '../_shared/changeBlocks.ts';
import { cleanDraftHtml } from '../_shared/draftHtml.ts';
import { type Tool, type ToolResult, toolText } from '../_shared/mcpServer.ts';
import type { Row } from './content.ts';
import { type DraftKind, hasBrokenText, INSTALLED, MAX_BODY_HTML, MAX_SUMMARY, MAX_TITLE, UUID } from './drafts.ts';

/** `base` is exactly what save_mcp_proposal compares with the row. Null = there is no such row, or it belongs to a campaign. */
export interface Original { base: Row; slug: string; systemKey: string | null; hasFilm: boolean }
export interface Proposal { hash: string; kind: DraftKind; id: string; lang: string; base: Row; content: Row; note: string; visible: boolean }
export interface ProposalDeps {
  original(kind: DraftKind, id: string): Promise<Original | null>;
  /** The outcome of save_mcp_proposal, or 'db_outdated' when the function does not exist yet. */
  saveProposal(proposal: Proposal): Promise<string>;
  mediaPrefix: string;
}
/** What the key may see, worked out by the handler with the same checks as the read tools. */
export interface View {
  visible(id: string): Promise<boolean>;
  /** Modules whose blocks are not shown to the key. */
  hiddenModules(): Promise<string[]>;
  /** The id of the page's version in another language, when the key may see that one. */
  versionIn(page: { slug: string; systemKey: string | null }, lang: string): Promise<string | null>;
}

const ID = { type: 'string', description: 'The id from the list.' };
const VERSION = { type: 'string', description: '`version` from the answer when you read it for change.' };
const NOTE = { type: 'string', minLength: 1, maxLength: MAX_SUMMARY, description: 'What you changed and why, for the person who decides. Plain text, one to three sentences.' };
const TITLE = { type: 'string', minLength: 1, maxLength: MAX_TITLE };
const summary = (description: string) => ({ type: 'string', maxLength: MAX_SUMMARY, description });
const RULES = 'Nothing changes on the site: a person compares your proposal with the original in admin, and applies or discards it. ' +
  'Leave out every field that should stay as it is. A new proposal for the same thing replaces your earlier one. ' +
  'If somebody has changed the original since you read it nothing is saved, and you read it again.';
const MARKS = 'A mark such as [[kept:1]] in a text stands for a picture, a film or other content that you cannot write; every mark must be there once in the text you send, where the content should be.';

const read = (name: string, title: string, description: string): Tool => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { id: ID, offset: { type: 'integer', minimum: 0, description: 'Where to continue in a long text: nextOffset from the previous answer.' } }, required: ['id'], additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
});
const propose = (name: string, title: string, description: string, properties: Row): Tool => ({
  name, title, description,
  inputSchema: { type: 'object', properties: { id: ID, version: VERSION, ...properties, note: NOTE }, required: ['id', 'version', 'note'], additionalProperties: false },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
});

/** `dataNote` = the sentence that every tool returning text from the site has. */
export const proposalTools = (dataNote: string, languages: readonly string[]): Record<'blog' | 'pages', [read: Tool, propose: Tool]> => ({
  blog: [
    read('get_blog_post_for_change', 'Read a blog post to change it',
      `A blog post in the form that propose_blog_post_change takes. ${MARKS} ${dataNote}`),
    propose('propose_blog_post_change', 'Propose a change to a blog post',
      `Leaves a proposed change to an existing blog post, whoever wrote it. Read it with get_blog_post_for_change first. ${RULES} The film at the top, the cover picture, the tags and the address stay as they are. For the post in another language, leave a new draft with save_blog_draft.`, {
        title: TITLE,
        excerpt: summary('One or two sentences for the list, as plain text. Empty takes it away.'),
        body: { type: 'string', minLength: 1, maxLength: MAX_BODY_HTML, description: `The whole text as simple HTML: p, h2, h3, lists, strong, em, a, blockquote, table. ${MARKS}` },
      }),
  ],
  pages: [
    read('get_page_for_change', 'Read a page to change it',
      `A page in the form that propose_page_change takes: every block with its id, its texts and its settings. \`hasFilm\`, \`hasImage\` and \`hasName\` (a quoted person) mean that there is one; you do not get it, and it is kept. ${MARKS} ${dataNote}`),
    propose('propose_page_change', 'Propose a change to a page',
      `Leaves a proposed change to an existing page, also a built-in one such as the start page. Read it with get_page_for_change first. ${RULES} ` +
      'With `language` you propose the page in another language, made from this one, when it does not exist in that language: translate every text and the title.', {
        language: { enum: languages, description: 'Only for a version in another language than the page you read.' },
        title: TITLE,
        seoTitle: summary('Title for search engines, if other than the title. Empty takes it away.'),
        seoDescription: summary('Description for search engines. Empty takes it away.'),
        blocks: {
          type: 'array', minItems: 1,
          description: `Every block of the page, from top to bottom. { "id": … } keeps a block exactly as it is. { "id": …, and some fields } changes only those fields; \`section\` replaces the whole look. In a list (items, images) send every item: { "item": n } keeps item n, { "item": n, and some fields } changes it, without \`item\` it is new, and an item you leave out is taken away. A block without \`id\` is new and needs a \`type\`. At most ${MAX_BLOCKS}.`,
          items: {
            anyOf: [
              { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], description: 'An existing block. The same fields as a new block of its type, except films.' },
              ...BLOCKS_SCHEMA.items.anyOf,
            ],
          },
        },
        remove: { type: 'array', items: { type: 'string' }, description: 'The ids of the blocks to take away. A block that is neither here nor in `blocks` is an error.' },
      }),
  ],
});

async function versionOf(base: Row): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(base)));
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const missing = () => toolText('Not found. It may not exist, or it is something the key may not read.', true);
const CANNOT = 'This page has a format that only a person can change.';

/** What to show, and the text that is given in pieces. Null = `error` is the answer. */
export async function readForChange(kind: DraftKind, id: string, deps: ProposalDeps, view: View): Promise<{ item: Row; body: string } | { error: ToolResult }> {
  const original = await view.visible(id) ? await deps.original(kind, id) : null;
  if (!original) return { error: missing() };
  const { base } = original;
  const head = { id, version: await versionOf(base), language: base.lang, title: base.title };
  if (kind === 'blog') {
    const { body, ...kept } = htmlToChange('body', base.body);
    return { item: { ...head, excerpt: base.excerpt, ...(original.hasFilm ? { hasFilm: true } : {}), ...kept }, body: body as string };
  }
  if (!isChangeableDoc(base.blocks)) return { error: toolText(CANNOT, true) };
  return {
    item: { ...head, systemPage: original.systemKey, seoTitle: base.seo_title, seoDescription: base.seo_description },
    body: JSON.stringify(blocksToChange(base.blocks, await view.hiddenModules())),
  };
}

const REFUSED: Record<string, string> = {
  invalid_key: 'the key is no longer valid.',
  not_allowed: 'the key may only read here.',
  rate_limited: 'too many drafts and proposals in the last hour. Try again later.',
  too_large: 'the text is too large.',
  invalid: 'the content was not accepted.',
  not_found: 'there is nothing with that id that the key may read.',
  changed: 'somebody has just changed the original. Read it again and make the proposal from the new version.',
  full: 'there are too many proposals waiting. Ask the admin to go through some of them.',
  db_outdated: 'the database of the site needs its latest update before proposals can be left. Tell the admin.',
};

export async function callProposalTool(kind: DraftKind, args: unknown, hash: string, deps: ProposalDeps, view: View, languages: readonly string[] = INSTALLED): Promise<ToolResult> {
  const a = isObject(args) ? args : {};
  const errors: string[] = [];
  const refuse = () => toolText(`Nothing was saved. Correct this and try again:\n- ${errors.slice(0, 20).join('\n- ')}`, true);
  const fields = proposalTools('', languages)[kind === 'blog' ? 'blog' : 'pages'][1].inputSchema.properties as object;
  for (const k of Object.keys(a)) if (!Object.keys(fields).includes(k)) errors.push(`${k.slice(0, 40)}: unknown field`);
  if (typeof a.id !== 'string' || !UUID.test(a.id)) errors.push('id: must be an id from a list');
  if (typeof a.version !== 'string') errors.push('version: required, from the answer when you read it for change');
  const note = typeof a.note === 'string' ? a.note.trim() : '';
  if (!note || note.length > MAX_SUMMARY) errors.push(`note: required, at most ${MAX_SUMMARY} characters`);
  if (a.language !== undefined && !languages.includes(a.language as string)) errors.push(`language: must be one of: ${languages.join(', ')}`);
  if (hasBrokenText(a)) errors.push('the text contains characters that cannot be saved');
  if (errors.length) return refuse();

  const id = a.id as string;
  const original = await view.visible(id) ? await deps.original(kind, id) : null;
  if (!original) return missing();
  const { base } = original;
  if (a.version !== await versionOf(base)) return toolText(`Nothing was saved: ${REFUSED.changed}`, true);
  const lang = (a.language as string | undefined) ?? String(base.lang);
  const otherLanguage = lang !== base.lang;

  const { lang: _lang, ...before } = base;
  const content: Row = { ...before };
  let removed: string[] = [];
  if (a.title !== undefined) {
    const title = typeof a.title === 'string' ? a.title.replace(/\s+/g, ' ').trim() : '';
    if (!title || title.length > MAX_TITLE) errors.push(`title: at most ${MAX_TITLE} characters, and not empty`);
    content.title = title;
  } else if (otherLanguage) errors.push('title: required for a version in another language');
  for (const [name, column] of kind === 'blog' ? [['excerpt', 'excerpt']] : [['seoTitle', 'seo_title'], ['seoDescription', 'seo_description']]) {
    const v = a[name];
    if (v === undefined) continue;
    if (typeof v !== 'string' || v.length > MAX_SUMMARY) errors.push(`${name}: text of at most ${MAX_SUMMARY} characters`);
    else content[column] = v.trim() || null;
  }

  if (kind === 'blog') {
    if (a.body !== undefined) {
      if (typeof a.body !== 'string' || a.body.length > MAX_BODY_HTML) errors.push(`body: HTML of at most ${MAX_BODY_HTML} characters`);
      else {
        const clean = cleanDraftHtml(a.body, deps.mediaPrefix);
        errors.push(...clean.errors.map((e) => `body: ${e}`));
        if (!clean.html) errors.push('body: is empty');
        else if (clean.html.length > MAX_BODY_HTML) errors.push(`body: at most ${MAX_BODY_HTML} characters`);
        removed = clean.removed;
        content.body = htmlChanged(clean.html, base.body, 'body', errors, MAX_BODY_HTML);
      }
    }
  } else {
    if (!isChangeableDoc(base.blocks)) return toolText(CANNOT, true);
    if (a.blocks !== undefined) {
      const next = changeBlocks(base.blocks, a.blocks, a.remove, await view.hiddenModules(), deps.mediaPrefix);
      errors.push(...next.errors);
      removed = next.removed;
      content.blocks = next.doc;
    } else if (a.remove !== undefined) errors.push('blocks: required together with remove');
    else if (otherLanguage) errors.push('blocks: required for a version in another language');
    if (otherLanguage && !errors.length) {
      const existing = await view.versionIn(original, lang);
      if (existing) errors.push(`language: the page already exists in that language, with the id ${existing}. Read that one for change, and propose without \`language\``);
    }
  }
  if (!errors.length && !otherLanguage && JSON.stringify(content) === JSON.stringify(before)) errors.push('nothing is different from the original');
  if (errors.length) return refuse();

  const outcome = await deps.saveProposal({ hash, kind, id, lang, base, content, note, visible: true });
  if (outcome !== 'saved' && outcome !== 'replaced') return toolText(`Nothing was saved: ${REFUSED[outcome] ?? 'unknown error.'}`, true);
  return toolText(`${outcome === 'saved' ? 'Saved the proposal.' : 'Saved the proposal. It replaces your earlier one.'} Nothing has changed on the site. ` +
    `A person compares it with the original under Admin → ${kind === 'blog' ? 'Blog' : 'Pages'}, and applies or discards it.` +
    (removed.length ? ` Not allowed and therefore left out: ${removed.join(', ')}.` : ''));
}
