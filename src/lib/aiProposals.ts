import { rows, table, type AiDraftKind } from '@/lib/aiDrafts';
import { diffBlocks, htmlLines } from '@/lib/proposalDiff';
import { sameJson } from '@/lib/undoHistory';

/**
 * Changes to existing pages and blog posts that an admin's AI assistant has proposed. Written only by the
 * database function save_mcp_proposal (migration 20261229120000); admin reads and deletes. Applying one is an
 * ordinary edit: the editor is filled in, admin saves, and then the proposal is deleted.
 */
export interface AiProposalMark {
  id: string;
  /** The page or post it was made from. */
  itemId: string;
  /** The language it is for. Another one than the page's = a version of the page in that language. */
  lang: string;
}
type Fields = Record<string, unknown>;
export interface AiProposal extends AiProposalMark { keyName: string; note: string; at: string; base: Fields; content: Fields }

const columnOf = (kind: AiDraftKind) => (kind === 'blog' ? 'blog_post_id' : 'page_id');

/** All that are waiting, latest first. None before the migration has run. */
export async function fetchAiProposals(kind: AiDraftKind): Promise<AiProposalMark[]> {
  const column = columnOf(kind);
  const found = await rows(table('mcp_proposals').select(`id, ${column}, lang`).not(column, 'is', null).order('created_at', { ascending: false }));
  return (found ?? []).map((r) => ({ id: String(r.id), itemId: String(r[column]), lang: String(r.lang) }));
}

/** One with its content, or null when it has been applied, discarded or replaced. */
export async function fetchAiProposal(kind: AiDraftKind, id: string): Promise<AiProposal | null> {
  const column = columnOf(kind);
  const r = (await rows(table('mcp_proposals').select(`id, ${column}, lang, key_name, note, base, content, created_at`).eq('id', id)))?.[0];
  return r ? {
    id: String(r.id), itemId: String(r[column]), lang: String(r.lang), keyName: String(r.key_name), note: String(r.note ?? ''),
    at: String(r.created_at), base: (r.base ?? {}) as Fields, content: (r.content ?? {}) as Fields,
  } : null;
}

/** Also fine when it is already gone. */
export async function deleteAiProposal(id: string): Promise<void> {
  const { error } = await table('mcp_proposals').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

/** Has the original been changed since the proposal was made? Only what a proposal can change counts. */
export const isOutdated = (proposal: AiProposal, current: Fields): boolean =>
  Object.keys(proposal.content).some((k) => !sameJson(proposal.base[k] ?? null, current[k] ?? null)
    // The editor fills in standard values when it saves; that is no change.
    && !(k === 'blocks' && diffBlocks(proposal.base[k], current[k]).length === 0));

type PostText = { title: string; excerpt: string | null; body: string };
/**
 * Is every field that the proposal changed in a blog post back as it is saved? The text editor may write the same
 * text with other HTML when its own undo is used.
 */
export function isTakenBack(proposal: AiProposal, saved: PostText, form: PostText): boolean {
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const body = form.body === saved.body
    || (htmlLines(form.body) === htmlLines(saved.body) && htmlLines(proposal.content.body) !== htmlLines(saved.body));
  return body && form.title === saved.title && text(form.excerpt) === text(saved.excerpt);
}

interface ListedPage { id: string; slug: string; lang: string; system_key?: string | null; campaign_id?: string | null }
/** The same page in another language: a built-in page by its key, others by their address. */
const isVersionOf = (page: ListedPage, source: ListedPage, lang: string) =>
  page.lang === lang && !page.campaign_id && (page.system_key ?? null) === (source.system_key ?? null) && (!!source.system_key || page.slug === source.slug);

/**
 * Which page each proposal belongs to now. `versions` = for a language that the page does not exist in. If that
 * version has been made since (or the assistant could not see it), the proposal is shown with it.
 */
export function placeProposals<P extends ListedPage>(marks: AiProposalMark[], pages: P[]) {
  const byPage: Record<string, AiProposalMark[]> = {};
  const versions: { mark: AiProposalMark; source: P }[] = [];
  for (const mark of marks) {
    const source = pages.find((p) => p.id === mark.itemId);
    if (!source) continue;
    const target = source.lang === mark.lang ? source : pages.find((p) => isVersionOf(p, source, mark.lang));
    if (target) (byPage[target.id] ??= []).push(mark);
    else versions.push({ mark, source });
  }
  return { byPage, versions };
}
