import type { AppLanguage } from '@/lib/languages';
import type { SupabaseClient } from '@supabase/supabase-js';
import { route } from '@/lib/routes';
import { supabase } from '@/integrations/supabase/client';
import { isMissingTable } from '@/lib/blogCommentArchive';
import { escapeRegExp, extensionOf, sha256Hex } from '@/lib/courseExport/assets';
import { isMediaUrl } from '@/lib/courseExport/exporter';
import { cleanLessonHtml } from '@/lib/courseExport/sanitize';
import { ImageMetadataError } from '@/lib/stripImageMetadata';
import { MEDIA_UPLOAD_OPTIONS } from '@/lib/mediaFolders';
import { prepareImageBytes, type ImageConverter } from '@/lib/prepareImage';
import {
  collectImageUrls,
  extractFromUploads,
  findInUploads,
  IMAGE_EXTENSIONS,
  rewriteImages,
  type UploadsIndex,
} from './images';
import { fetchRemoteImages, remoteCandidates, type InvokeFetch } from './remoteImages';
import { isTagInLanguage } from '@/lib/blogTags';
import { isSafeRedirectTarget, normalizeRedirectPath, wordpressIdPath } from '@/lib/redirectPath';
import type { WxrComment } from './wxrComments';
import { MAX_BYLINE_LENGTH, type ParsedWxr, type WxrPost, type WxrTag } from './wxrImport';

/**
 * Writes imported WordPress posts to `blog_posts`. Runs in the browser
 * as the logged-in admin (RLS), without an edge function. Nothing is overwritten: a colliding slug
 * gets a suffix, and a post with the same title and the same slug (or the slug with an
 * import suffix, `-2`, `-3` …) as an existing one counts as already imported and
 * is skipped, so that a new run does not duplicate.
 * On error what has been created so far is removed again (posts, new tags, uploaded images);
 * redirects and archived comments go with the posts (ON DELETE CASCADE).
 */

const db = supabase as unknown as SupabaseClient;

export type ExistingPost = { slug: string; title: string; import_source_id?: string | null };

export type BlogImportOptions = {
  lang: AppLanguage;
  /** Keep published/scheduled status. Off (default) ⇒ everything becomes a draft. */
  keepStatus: boolean;
  /** The site owner's name: an author with the same name is saved without `byline`. */
  ownerName?: string;
};

/**
 * `byline` for an imported post: the author's name when it differs from
 * the site owner's (case-insensitively), otherwise null, so that a sole blogger does not get
 * the name stored on every post.
 */
export function importByline(author: string | null, ownerName: string | undefined): string | null {
  const name = author?.replace(/\s+/g, ' ').trim().slice(0, MAX_BYLINE_LENGTH).trim();
  if (!name) return null;
  if (ownerName && name.toLowerCase() === ownerName.trim().toLowerCase()) return null;
  return name;
}

export type ImageSource = { kind: 'media' } | { kind: 'uploads'; path: string } | { kind: 'missing' };

export type PlannedPost = { post: WxrPost; slug: string };

export type BlogImportPlan = {
  posts: PlannedPost[];
  alreadyImported: WxrPost[];
  slugChanges: { from: string; to: string; title: string }[];
  /** All image URLs (body text + cover) and where they come from. */
  images: Map<string, ImageSource>;
};

function uniqueSlug(base: string, taken: Set<string>): string {
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  taken.add(slug);
  return slug;
}

export function imageSource(url: string, uploads: UploadsIndex | null, isMedia: (u: string) => boolean): ImageSource {
  if (isMedia(url)) return { kind: 'media' };
  const path = uploads ? findInUploads(uploads, url) : null;
  return path ? { kind: 'uploads', path } : { kind: 'missing' };
}

/** Pure planning (preview and import): slugs, duplicates and image sources. */
export function planBlogImport(
  parsed: ParsedWxr,
  existing: ExistingPost[],
  uploads: UploadsIndex | null,
  isMedia: (u: string) => boolean = isMediaUrl,
): BlogImportPlan {
  const slugsByTitle = new Map<string, string[]>();
  for (const p of existing) {
    const key = p.title.trim();
    slugsByTitle.set(key, [...(slugsByTitle.get(key) ?? []), p.slug]);
  }
  // The same title and the same slug, or the slug with the suffix an earlier import gave it.
  const alreadyThere = (post: WxrPost) => {
    const suffixed = new RegExp(`^${escapeRegExp(post.slug)}-\\d+$`);
    return (slugsByTitle.get(post.title.trim()) ?? []).some((s) => s === post.slug || suffixed.test(s));
  };
  const importedIds = new Set(existing.flatMap((p) => (p.import_source_id ? [p.import_source_id] : [])));
  const taken = new Set(existing.map((p) => p.slug));
  const posts: PlannedPost[] = [];
  const alreadyImported: WxrPost[] = [];
  const slugChanges: BlogImportPlan['slugChanges'] = [];
  const images = new Map<string, ImageSource>();

  for (const post of parsed.posts) {
    // The same source post twice in the same file also counts as already imported.
    if (importedIds.has(post.sourceId) || alreadyThere(post)) {
      alreadyImported.push(post);
      continue;
    }
    importedIds.add(post.sourceId);
    const slug = uniqueSlug(post.slug, taken);
    if (slug !== post.slug) slugChanges.push({ from: post.slug, to: slug, title: post.title });
    posts.push({ post, slug });
    const urls = collectImageUrls(post.body);
    if (post.coverUrl) urls.push(post.coverUrl);
    for (const u of urls) if (!images.has(u)) images.set(u, imageSource(u, uploads, isMedia));
  }
  return { posts, alreadyImported, slugChanges, images };
}

/** The row written for a post (without body/cover, which are calculated after the images). */
export function statusFields(post: WxrPost, opts: BlogImportOptions, now = new Date()) {
  const date = post.date;
  const future = !!date && new Date(date) > now;
  if (opts.keepStatus && (post.status === 'publish' || (post.status === 'future' && !future))) {
    return { is_published: true, published_at: date ?? now.toISOString(), scheduled_publish_at: null };
  }
  if (opts.keepStatus && post.status === 'future' && future) {
    return { is_published: false, published_at: null, scheduled_publish_at: date };
  }
  // Drafts. Published (and password-protected) posts keep the original date until the day they are published.
  const keepDate = post.status === 'publish' || (post.passwordProtected && !future);
  return { is_published: false, published_at: keepDate ? date : null, scheduled_publish_at: null };
}

export type BlogImportProgress = { step: 'images' | 'posts'; done: number; total: number };

export type BlogImportResult = {
  imported: number;
  skippedExisting: number;
  imagesUploaded: number;
  /** Images that were removed from the posts (were neither in media nor in the uploads zip). */
  imagesRemoved: string[];
  /** New redirects from old addresses. */
  redirectsCreated: number;
  /** The table `blog_redirects` does not exist (the migration 20261211130000 has not been run). */
  redirectsUnavailable: boolean;
  /** Names of reused tags that belong to another language than the import's. */
  tagsInOtherLanguage: string[];
  /** Comments saved in the read-only archive. */
  commentsImported: number;
  /** There were comments but no `blog_comment_archive` (the migration 20261225170000 has not been run). */
  commentsUnavailable: boolean;
  /** Fetching from the old site was requested but the function could not be used. */
  remoteFetchUnavailable: boolean;
};

export type RedirectRow = { from_path: string; to_path: string; post_id: string };

/**
 * Redirects for an imported post: the old permalink and `/?p=<id>`
 * to the post's address in the import language (`/en/blog/<slug>`, `/sv/blog/<slug>`). Paths that cannot be normalised, that point to themselves
 * or already exist in `taken` are skipped.
 */
export function redirectRowsFor(
  post: Pick<WxrPost, 'link' | 'wpId'>,
  slug: string,
  postId: string,
  taken: Set<string>,
  lang: AppLanguage = 'en',
): RedirectRow[] {
  const to = route('blog', lang, encodeURIComponent(slug));
  if (!isSafeRedirectTarget(to)) return [];
  const rows: RedirectRow[] = [];
  for (const from of [normalizeRedirectPath(post.link), wordpressIdPath(post.wpId)]) {
    if (!from || taken.has(from) || from === to.toLowerCase()) continue;
    taken.add(from);
    rows.push({ from_path: from, to_path: to, post_id: postId });
  }
  return rows;
}

async function uploadPrepared(
  bytes: Uint8Array,
  name: string,
  mime: string,
  batch: string,
  uploaded: string[],
  urlByTarget: Map<string, string>,
  convert?: ImageConverter,
): Promise<string | null> {
  try {
    const prepared = await prepareImageBytes(bytes, name, mime, convert);
    const outExt = extensionOf(prepared.name);
    const target = `${batch}/${await sha256Hex(prepared.bytes)}.${outExt}`;
    // The same content at several paths (common in WordPress) gives the same target name: upload once.
    const known = urlByTarget.get(target);
    if (known) return known;
    const { error } = await db.storage
      .from('media')
      .upload(target, prepared.bytes, { contentType: prepared.mime || IMAGE_EXTENSIONS[outExt], ...MEDIA_UPLOAD_OPTIONS });
    if (error) throw error;
    uploaded.push(target);
    const url = db.storage.from('media').getPublicUrl(target).data.publicUrl;
    urlByTarget.set(target, url);
    return url;
  } catch (e) {
    // An image that cannot be decoded (e.g. HEIC in Chrome) or is broken is removed from the post.
    if (!(e instanceof ImageMetadataError)) throw e;
    return null;
  }
}

/** The default call to the edge function `blog-import-fetch-image`. */
export const invokeFetchImages: InvokeFetch = (urls) =>
  supabase.functions.invoke('blog-import-fetch-image', { body: { urls } });

async function uploadImages(
  plan: BlogImportPlan,
  uploads: UploadsIndex | null,
  uploaded: string[],
  onProgress?: (p: BlogImportProgress) => void,
  convert?: ImageConverter,
  remote?: InvokeFetch | null,
): Promise<{ pathToUrl: Map<string, string>; remoteToUrl: Map<string, string>; remoteUnavailable: boolean }> {
  const pathToUrl = new Map<string, string>();
  const remoteToUrl = new Map<string, string>();
  const batch = `imports/blog-${Date.now()}`;
  const urlByTarget = new Map<string, string>();
  const paths = [...new Set([...plan.images.values()].flatMap((s) => (s.kind === 'uploads' ? [s.path] : [])))];
  const missing = remote
    ? remoteCandidates([...plan.images.entries()].flatMap(([u, s]) => (s.kind === 'missing' ? [u] : [])))
    : [];
  const total = paths.length + missing.length;
  let done = 0;
  if (total > 0) onProgress?.({ step: 'images', done, total });

  if (uploads && paths.length > 0) {
    const files = extractFromUploads(uploads, paths);
    for (const path of paths) {
      const bytes = files[path];
      if (bytes) {
        const url = await uploadPrepared(bytes, path, IMAGE_EXTENSIONS[extensionOf(path)] ?? '', batch, uploaded, urlByTarget, convert);
        if (url) pathToUrl.set(path, url);
      }
      onProgress?.({ step: 'images', done: ++done, total });
    }
  } else {
    done += paths.length;
  }

  let remoteUnavailable = false;
  if (remote && missing.length > 0) {
    const base = done;
    const fetched = await fetchRemoteImages(missing, remote, (n) => onProgress?.({ step: 'images', done: base + n, total }));
    remoteUnavailable = fetched.unavailable;
    for (const [src, img] of fetched.images) {
      const url = await uploadPrepared(img.bytes, `remote.${img.ext}`, img.mime, batch, uploaded, urlByTarget, convert);
      if (url) remoteToUrl.set(src, url);
    }
    onProgress?.({ step: 'images', done: total, total });
  }
  return { pathToUrl, remoteToUrl, remoteUnavailable };
}

/**
 * Existing tags are reused as they are; new ones belong to the language chosen for the import.
 * `otherLanguage` names the reused ones that belong to another language, and so are missing from its filter.
 */
async function ensureTags(tags: WxrTag[], createdTagIds: string[], lang: AppLanguage): Promise<{ bySlug: Map<string, string>; otherLanguage: string[] }> {
  // `*`: `lang` exists only after migration 20261225180000.
  const { data, error } = await db.from('blog_tags').select('*');
  if (error) throw error;
  const bySlug = new Map<string, string>();
  let maxOrder = 0;
  const existing = (data ?? []) as { id: string; name: string; slug: string; sort_order: number | null; lang?: string | null }[];
  for (const t of existing) {
    if (!bySlug.has(t.slug)) bySlug.set(t.slug, t.id);
    maxOrder = Math.max(maxOrder, t.sort_order ?? 0);
  }
  // A renamed tag keeps its slug, and names are unique: a tag with the same name is the same tag.
  for (const t of tags) {
    const sameName = bySlug.has(t.slug) ? undefined : existing.find((x) => x.name === t.name);
    if (sameName) bySlug.set(t.slug, sameName.id);
  }
  const reused = new Set(tags.map((t) => bySlug.get(t.slug)));
  const otherLanguage = existing.filter((t) => reused.has(t.id) && !isTagInLanguage(t, lang)).map((t) => t.name);
  const missing = tags.filter((t, i) => !bySlug.has(t.slug) && tags.findIndex((x) => x.slug === t.slug) === i);
  if (missing.length > 0) {
    const insert = (extra: { lang?: string }) => db
      .from('blog_tags')
      .insert(missing.map((t, i) => ({ name: t.name, slug: t.slug, sort_order: maxOrder + 1 + i, ...extra })))
      .select('id, slug');
    let { data: created, error: insErr } = await insert({ lang });
    // Before migration 20261225180000 the tags belong to all languages. The failed insert wrote nothing.
    if (insErr && isMissingColumn(insErr)) ({ data: created, error: insErr } = await insert({}));
    if (insErr) throw insErr;
    for (const t of (created ?? []) as { id: string; slug: string }[]) {
      bySlug.set(t.slug, t.id);
      createdTagIds.push(t.id);
    }
  }
  return { bySlug, otherLanguage };
}

export type ExistingPosts = {
  posts: ExistingPost[];
  /** `byline`/`import_source_id` exist (the migration 20261211120000 has been run). */
  hasImportColumns: boolean;
};

/** PostgREST/Postgres error for an unknown column. */
function isMissingColumn(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist/i.test(error.message ?? '');
}

export async function fetchExistingPosts(): Promise<ExistingPosts> {
  const { data, error } = await db.from('blog_posts').select('slug, title, import_source_id');
  if (!error) return { posts: (data ?? []) as ExistingPost[], hasImportColumns: true };
  if (!isMissingColumn(error)) throw error;
  // Before the migration: the import works, but without author names and the source's id.
  const fallback = await db.from('blog_posts').select('slug, title');
  if (fallback.error) throw fallback.error;
  return { posts: (fallback.data ?? []) as ExistingPost[], hasImportColumns: false };
}

/** The table for archived comments exists. Errors other than a missing table show up in the import itself. */
export async function hasCommentArchive(): Promise<boolean> {
  const { error } = await db.from('blog_comment_archive').select('id').limit(1);
  return !error || !isMissingTable(error);
}

const COMMENTS_PER_INSERT = 200;

/**
 * Saves the comments of a post that was just created. Existing posts are never touched, so a new
 * import neither duplicates comments nor brings back one that admin has deleted.
 */
async function insertComments(comments: WxrComment[], postId: string): Promise<void> {
  const ids = new Map(comments.map((c) => [c.sourceId, crypto.randomUUID() as string]));
  // The first comment of each thread before the replies, which refer to it.
  const ordered = [...comments.filter((c) => !c.parentSourceId), ...comments.filter((c) => c.parentSourceId)];
  const rows = ordered.map((c) => ({
    id: ids.get(c.sourceId),
    post_id: postId,
    parent_id: c.parentSourceId ? ids.get(c.parentSourceId) : null,
    posted_at: c.date,
    body: c.text,
    role: c.role,
    source_id: c.sourceId,
  }));
  for (let i = 0; i < rows.length; i += COMMENTS_PER_INSERT) {
    const { error } = await db.from('blog_comment_archive').insert(rows.slice(i, i + COMMENTS_PER_INSERT));
    if (error) throw error;
  }
}

export async function importBlog(
  parsed: ParsedWxr,
  opts: BlogImportOptions & {
    uploads?: UploadsIndex | null;
    onProgress?: (p: BlogImportProgress) => void;
    convert?: ImageConverter;
    now?: Date;
    /** Fetch missing images from the old site via the edge function. */
    fetchRemote?: boolean;
    /** Injectable call (tests). Default: `invokeFetchImages`. */
    invokeFetch?: InvokeFetch;
  },
): Promise<BlogImportResult> {
  const uploads = opts.uploads ?? null;
  const existing = await fetchExistingPosts();
  const plan = planBlogImport(parsed, existing.posts, uploads);
  const uploaded: string[] = [];
  const createdTagIds: string[] = [];
  const createdPostIds: string[] = [];
  const removed = new Set<string>();
  const redirectRows: RedirectRow[] = [];
  const redirectPaths = new Set<string>();
  let remoteUnavailable = false;
  let commentsImported = 0;

  try {
    const anyComments = plan.posts.some((p) => p.post.comments.length > 0);
    const saveComments = anyComments && (await hasCommentArchive());
    const remote = opts.fetchRemote ? (opts.invokeFetch ?? invokeFetchImages) : null;
    const images = await uploadImages(plan, uploads, uploaded, opts.onProgress, opts.convert, remote);
    remoteUnavailable = images.remoteUnavailable;
    const resolve = (url: string): string | null => {
      const src = plan.images.get(url) ?? { kind: 'missing' };
      if (src.kind === 'media') return url;
      if (src.kind === 'uploads') return images.pathToUrl.get(src.path) ?? null;
      return images.remoteToUrl.get(url) ?? null;
    };

    const { bySlug: tagIds, otherLanguage: tagsInOtherLanguage } = await ensureTags(plan.posts.flatMap((p) => p.post.tags), createdTagIds, opts.lang);
    const { data: auth } = await db.auth.getUser();
    const authorId = auth?.user?.id ?? null;

    let done = 0;
    opts.onProgress?.({ step: 'posts', done, total: plan.posts.length });
    for (const { post, slug } of plan.posts) {
      const rewritten = rewriteImages(post.body, resolve);
      rewritten.removed.forEach((u) => removed.add(u));
      const cover = post.coverUrl ? resolve(post.coverUrl) : null;
      if (post.coverUrl && !cover) removed.add(post.coverUrl);
      const now = new Date().toISOString();
      const { data, error } = await db
        .from('blog_posts')
        .insert({
          title: post.title,
          slug,
          excerpt: post.excerpt,
          body: cleanLessonHtml(rewritten.html) ?? '',
          cover_image_url: cover,
          cover_focal_point: 'center',
          lang: opts.lang,
          show_on_homepage: false,
          author_id: authorId,
          updated_at: now,
          ...(existing.hasImportColumns
            ? { byline: importByline(post.author, opts.ownerName), import_source_id: post.sourceId }
            : {}),
          // The column belongs to the same migration as the table; without comments the default will do.
          ...(saveComments && post.hideComments ? { show_comment_archive: false } : {}),
          ...statusFields(post, opts, opts.now),
        })
        .select('id')
        .single();
      if (error) throw error;
      const postId = (data as { id: string }).id;
      createdPostIds.push(postId);
      redirectRows.push(...redirectRowsFor(post, slug, postId, redirectPaths, opts.lang));
      // Two source tags can be the same tag here (one matched on slug, one on name).
      const postTagIds = new Set(post.tags.flatMap((t) => tagIds.get(t.slug) ?? []));
      const links = [...postTagIds].map((tag_id) => ({ post_id: postId, tag_id }));
      if (links.length > 0) {
        const { error: tagErr } = await db.from('blog_post_tags').insert(links);
        if (tagErr) throw tagErr;
      }
      if (saveComments && post.comments.length > 0) {
        await insertComments(post.comments, postId);
        commentsImported += post.comments.length;
      }
      opts.onProgress?.({ step: 'posts', done: ++done, total: plan.posts.length });
    }

    // Redirects last: existing ones (e.g. own ones in the admin list) are never overwritten,
    // and they disappear with the post on restore (ON DELETE CASCADE).
    let redirectsCreated = 0;
    let redirectsUnavailable = false;
    if (redirectRows.length > 0) {
      const { data: inserted, error: redirErr } = await db
        .from('blog_redirects')
        .upsert(redirectRows, { onConflict: 'from_path', ignoreDuplicates: true })
        .select('id');
      if (redirErr && isMissingTable(redirErr)) redirectsUnavailable = true;
      else if (redirErr) throw redirErr;
      else redirectsCreated = (inserted ?? []).length;
    }

    return {
      redirectsCreated,
      redirectsUnavailable,
      tagsInOtherLanguage,
      commentsImported,
      commentsUnavailable: anyComments && !saveComments,
      remoteFetchUnavailable: remoteUnavailable,
      imported: createdPostIds.length,
      skippedExisting: plan.alreadyImported.length,
      imagesUploaded: uploaded.length,
      imagesRemoved: [...removed].sort(),
    };
  } catch (e) {
    await rollback(createdPostIds, createdTagIds, uploaded);
    throw e;
  }
}

async function rollback(postIds: string[], tagIds: string[], files: string[]) {
  try {
    if (postIds.length > 0) {
      const { error } = await db.from('blog_posts').delete().in('id', postIds);
      if (error) console.error('Could not remove the imported posts:', postIds, error);
    }
    if (tagIds.length > 0) {
      const { error } = await db.from('blog_tags').delete().in('id', tagIds);
      if (error) console.error('Could not remove the new tags:', tagIds, error);
    }
    if (files.length > 0) {
      const { error } = await db.storage.from('media').remove(files);
      if (error) console.error('Could not remove the uploaded images:', files, error);
    }
  } catch (e) {
    console.error('The rollback after a failed blog import failed:', e);
  }
}
