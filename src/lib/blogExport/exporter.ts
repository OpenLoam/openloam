import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import {
  fetchArchiveRows, fetchCommentArchiveSetting, isMissingTable, rowToComment, type ArchivedComment,
} from '@/lib/blogCommentArchive';
import { isMediaUrl, mapLimit, mediaPrefix } from '@/lib/courseExport/exporter';
import type { MarkdownReadmeLabels } from './markdown';
import { rowToExport, type BlogPostExport, type BlogPostRow } from './types';
import { buildWxr, type WxrOptions } from './wxr';

const db = supabase as unknown as SupabaseClient;

export type BlogExportFormat = 'wxr' | 'markdown';

/** Archived comments per post. Empty when the migration 20261225170000 has not been run. */
async function fetchCommentsByPost(): Promise<Map<string, ArchivedComment[]>> {
  const byPost = new Map<string, ArchivedComment[]>();
  try {
    for (const row of await fetchArchiveRows()) {
      const list = byPost.get(row.post_id);
      if (list) list.push(rowToComment(row));
      else byPost.set(row.post_id, [rowToComment(row)]);
    }
  } catch (e) {
    if (!isMissingTable(e as { code?: string; message?: string })) throw e;
  }
  return byPost;
}

/** All posts (all statuses and languages) with tags, oldest first. Only admin sees drafts (RLS). */
export async function fetchBlogPostsForExport(opts: { comments?: boolean } = {}): Promise<BlogPostExport[]> {
  const comments = opts.comments ? await fetchCommentsByPost() : null;
  const { data, error } = await db
    .from('blog_posts')
    // `*` instead of a column list: `byline` and the tag's `lang` exist only after their migrations.
    .select('*, blog_post_tags(blog_tags(*))')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as unknown as BlogPostRow[]).map((row) => rowToExport(row, comments?.get(row.id ?? '')));
}

function stamp(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export async function exportBlogWxr(opts: Omit<WxrOptions, 'now'>): Promise<{ blob: Blob; filename: string; count: number }> {
  // The archive switched off for the whole site is off on every post in the file, so that an import
  // elsewhere does not show what is hidden here. An error stops the export rather than losing that.
  const [all, archive] = await Promise.all([fetchBlogPostsForExport({ comments: true }), fetchCommentArchiveSetting()]);
  const posts = archive.enabled ? all : all.map((p) => (p.comments.length > 0 ? { ...p, hideComments: true } : p));
  const now = new Date();
  const xml = buildWxr(posts, { ...opts, now });
  return {
    blob: new Blob([xml], { type: 'application/xml;charset=utf-8' }),
    filename: `blogg-${stamp(now)}.wxr.xml`,
    count: posts.length,
  };
}

export async function exportBlogMarkdown(opts: {
  readme: MarkdownReadmeLabels;
  onProgress?: (done: number, total: number) => void;
}): Promise<{ blob: Blob; filename: string; count: number; assetCount: number; keptAsLinks: string[] }> {
  // turndown is loaded only when someone exports Markdown.
  const [{ buildMarkdownZip }, posts] = await Promise.all([import('./markdown'), fetchBlogPostsForExport()]);
  const now = new Date();
  const result = await buildMarkdownZip(posts, {
    mediaPrefix: mediaPrefix(),
    isMedia: isMediaUrl,
    readme: opts.readme,
    mapLimit,
    onProgress: opts.onProgress,
    now,
  });
  return {
    blob: new Blob([result.zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    filename: `blogg-${stamp(now)}-markdown.zip`,
    count: posts.length,
    assetCount: result.assetCount,
    keptAsLinks: result.keptAsLinks,
  };
}
