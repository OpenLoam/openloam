import { supabase } from '@/integrations/supabase/client';

/**
 * The read-only archive of comments from the previous blog: table
 * `blog_comment_archive` (migration 20261225170000), filled by the WordPress import. Anonymous: a
 * comment is only a text, a date and a role. Both switches (per post and for the site) are enforced
 * by RLS; admin always reads everything, so what admin is shown on the public page is decided here.
 */
export const BLOG_COMMENT_ARCHIVE_KEY = 'blog_comment_archive';
export const COMMENT_ARCHIVE_SETTING_QUERY_KEY = ['blog-comment-archive-setting'] as const;
export const COMMENT_ARCHIVE_QUERY_KEY = ['blog-comment-archive'] as const;

export type ArchivedCommentRole = 'reader' | 'author';

export type ArchivedComment = {
  id: string;
  parentId: string | null;
  postedAt: string | null;
  role: ArchivedCommentRole;
  body: string;
};

export type CommentArchiveSetting = { v: 1; enabled: boolean };

/**
 * Crash-safe: missing, broken or unknown version ⇒ on. Only an explicit `false` turns it off.
 * Keep in sync with the SQL function `blog_comment_archive_enabled()`, which the policy uses.
 */
export function parseCommentArchiveSetting(raw: string | null | undefined): CommentArchiveSetting {
  try {
    const p = raw ? JSON.parse(raw) : null;
    return { v: 1, enabled: !(p?.v === 1 && p.enabled === false) };
  } catch {
    return { v: 1, enabled: true };
  }
}

export async function fetchCommentArchiveSetting(): Promise<CommentArchiveSetting> {
  const { data, error } = await supabase
    .from('admin_settings').select('value').eq('key', BLOG_COMMENT_ARCHIVE_KEY).maybeSingle();
  if (error) throw error;
  return parseCommentArchiveSetting(data?.value);
}

export async function saveCommentArchiveSetting(enabled: boolean): Promise<void> {
  const { error } = await supabase.from('admin_settings').upsert({
    key: BLOG_COMMENT_ARCHIVE_KEY, value: JSON.stringify({ v: 1, enabled }), updated_at: new Date().toISOString(),
  });
  if (error) throw error;
}

/** PostgREST/Postgres error for a table that does not exist (the migration has not been run). */
export function isMissingTable(error: { code?: string; message?: string }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205' || /relation .* does not exist|could not find the table/i.test(error.message ?? '');
}

const COLUMNS = 'id, post_id, parent_id, posted_at, body, role';
export type ArchiveRow = {
  id: string; post_id: string; parent_id: string | null; posted_at: string | null; body: string; role: string;
};

export function rowToComment(row: ArchiveRow): ArchivedComment {
  return {
    id: row.id,
    parentId: row.parent_id,
    postedAt: row.posted_at,
    role: row.role === 'author' ? 'author' : 'reader',
    body: row.body,
  };
}

/** The API gives at most 1,000 rows per call (`max_rows`). */
const PAGE = 1000;

/** All comments (of one post, or of the whole blog), oldest first. */
export async function fetchArchiveRows(postId?: string): Promise<ArchiveRow[]> {
  const rows: ArchiveRow[] = [];
  for (;;) {
    const query = supabase.from('blog_comment_archive').select(COLUMNS);
    const { data, error } = await (postId ? query.eq('post_id', postId) : query)
      .order('posted_at', { ascending: true, nullsFirst: true })
      .order('id')
      .range(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

/** More comments than this start collapsed on the public page. */
export const OPEN_UP_TO = 5;

/** What the public page needs to begin with: the number of comments, and all of them if they are few. */
export async function fetchArchiveStart(postId: string): Promise<{ total: number; comments: ArchivedComment[] }> {
  const { data, error, count } = await supabase
    .from('blog_comment_archive').select(COLUMNS, { count: 'exact' }).eq('post_id', postId)
    .order('posted_at', { ascending: true, nullsFirst: true }).order('id').limit(OPEN_UP_TO);
  if (error) throw error;
  const comments = (data ?? []).map(rowToComment);
  return { total: count ?? comments.length, comments };
}

export type CommentThread = ArchivedComment & { replies: ArchivedComment[] };

/** One level of replies, in the order given. A reply without its parent stands on its own. */
export function commentThreads(comments: ArchivedComment[]): CommentThread[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const isReply = (c: ArchivedComment) => c.parentId !== null && byId.get(c.parentId)?.parentId === null;
  const threads = new Map<string, CommentThread>();
  for (const c of comments) if (!isReply(c)) threads.set(c.id, { ...c, replies: [] });
  for (const c of comments) if (isReply(c)) threads.get(c.parentId!)!.replies.push(c);
  return [...threads.values()];
}

export type FoundComment = ArchivedComment & { postId: string; postTitle: string };
export const SEARCH_LIMIT = 50;

/** Admin: search in the text of all archived comments (or those of one post), newest first. */
export async function searchArchive(text: string, postId?: string): Promise<{ total: number; comments: FoundComment[] }> {
  let query = supabase.from('blog_comment_archive').select(`${COLUMNS}, blog_posts(title)`, { count: 'exact' });
  if (postId) query = query.eq('post_id', postId);
  const term = text.trim();
  // % and _ are wildcards in ilike.
  if (term) query = query.ilike('body', `%${term.replace(/[\\%_]/g, '\\$&')}%`);
  const { data, error, count } = await query
    .order('posted_at', { ascending: false, nullsFirst: false }).order('id').limit(SEARCH_LIMIT);
  if (error) throw error;
  const rows = (data ?? []) as unknown as (ArchiveRow & { blog_posts: { title: string } | null })[];
  return {
    total: count ?? rows.length,
    comments: rows.map((r) => ({ ...rowToComment(r), postId: r.post_id, postTitle: r.blog_posts?.title ?? '' })),
  };
}

/** Deletes one comment for good. Replies to it stay and stand on their own. */
export async function deleteArchivedComment(id: string): Promise<void> {
  const { data, error } = await supabase.from('blog_comment_archive').delete().eq('id', id).select('id');
  if (error) throw error;
  if ((data ?? []).length === 0) throw new Error('The comment was not deleted');
}
