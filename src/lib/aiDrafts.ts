import { supabase } from '@/integrations/supabase/client';

/**
 * Drafts that an admin's AI assistant has left, and the log of what each key changed.
 * Written only by the database function save_mcp_draft and its triggers (migration 20261226110000), and the log also by
 * save_mcp_proposal; admin reads.
 * The tables are missing in the generated types until they are regenerated, hence the untyped client.
 */
export type AiDraftKind = 'blog' | 'page';
/** `edited`: a person has changed, tagged, scheduled or published it since, so the assistant can no longer change it. */
export interface AiDraft { edited: boolean }

type Row = Record<string, unknown>;
type Result = PromiseLike<{ data: Row[] | null; error: { message: string; code?: string } | null }>;
type Query = Result & {
  eq(c: string, v: string): Query;
  not(c: string, op: 'is', v: null): Query;
  in(c: string, v: string[]): Query;
  order(c: string, o: { ascending: boolean }): Query;
  limit(n: number): Query;
};
export const table = (name: string) =>
  (supabase as unknown as { from(t: string): { select(c: string): Query; delete(): { eq(c: string, v: string): Result } } }).from(name);

/** null = the table does not exist: the migration has not run, so there are no AI drafts. */
export async function rows(query: Result): Promise<Row[] | null> {
  const { data, error } = await query;
  if (error && (error.code === '42P01' || error.code === 'PGRST205')) return null;
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** The AI drafts of one kind, by the id of the post or page. */
export async function fetchAiDrafts(kind: AiDraftKind): Promise<Record<string, AiDraft>> {
  const column = kind === 'blog' ? 'blog_post_id' : 'page_id';
  const found = await rows(table('mcp_drafts').select(`${column}, taken_over_at`).not(column, 'is', null).order('created_at', { ascending: false }));
  return Object.fromEntries((found ?? []).map((r) => [String(r[column]), { edited: r.taken_over_at !== null }]));
}

/**
 * May this draft hold text that no person has read? Then it must be opened and saved (or published) in its editor,
 * which writes exactly what it shows; it is not published from a list or linked to a campaign, which publishes by itself.
 * `drafts` null = could not be checked: every draft counts as unread.
 */
export const isUnreadAiDraft = (row: { id: string; is_published?: boolean | null }, drafts: Record<string, AiDraft> | null) =>
  !row.is_published && (drafts === null || drafts[row.id]?.edited === false);

/** Asked for after the posts, so that every post already in the list has its mark. Null when it fails. */
export const fetchBlogMarks = () => fetchAiDrafts('blog').catch(() => null);

export const AI_LOG_LENGTH = 50;
export interface AiChange {
  id: string; keyId: string; keyName: string; action: 'created' | 'updated' | 'copied' | 'proposed'; kind: AiDraftKind; at: string;
  /** null = the draft has been deleted. The title is read now; it is not in the log. */
  title: string | null;
}
/** The latest changes, or null before the migration has run. */
export async function fetchAiChanges(): Promise<AiChange[] | null> {
  const log = await rows(table('mcp_change_log').select('id, key_id, key_name, action, kind, item_id, created_at').order('created_at', { ascending: false }).limit(AI_LOG_LENGTH));
  if (!log) return null;
  const titles = new Map<string, string>();
  for (const [kind, name] of [['blog', 'blog_posts'], ['page', 'pages']]) {
    const ids = [...new Set(log.filter((r) => r.kind === kind).map((r) => String(r.item_id)))];
    if (ids.length) for (const r of (await rows(table(name).select('id, title').in('id', ids))) ?? []) titles.set(String(r.id), String(r.title));
  }
  return log.map((r) => ({
    id: String(r.id), keyId: String(r.key_id), keyName: String(r.key_name), action: r.action as AiChange['action'], kind: r.kind as AiDraftKind,
    at: String(r.created_at), title: titles.get(String(r.item_id)) ?? null,
  }));
}
