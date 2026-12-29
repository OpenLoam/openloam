import type { AppLanguage } from '@/lib/languages';
import type { ArchivedComment } from '@/lib/blogCommentArchive';
/**
 * Shared model for exporting and importing blog posts. A post as it is
 * read from `blog_posts` (+ tags), independent of the format.
 */
export type BlogTagRef = {
  name: string;
  nameEn: string | null;
  slug: string;
  /** The language the tag belongs to; null = all languages. */
  lang: string | null;
};

export type BlogPostExport = {
  title: string;
  slug: string;
  excerpt: string | null;
  /** HTML from the RichTextEditor. */
  body: string;
  coverImageUrl: string | null;
  videoUrl: string | null;
  isPublished: boolean;
  publishedAt: string | null;
  scheduledPublishAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  lang: AppLanguage;
  tags: BlogTagRef[];
  /** The post's own author name; null = the site owner. */
  byline: string | null;
  /** The archive of comments from the previous blog, oldest first. */
  comments: ArchivedComment[];
  /** The archive is switched off on the post. */
  hideComments: boolean;
};

/** Row from `blog_posts` with embedded tags, as the export fetches it. */
export type BlogPostRow = {
  id?: string;
  title: string;
  slug: string;
  excerpt: string | null;
  body: string;
  cover_image_url: string | null;
  video_url: string | null;
  is_published: boolean | null;
  published_at: string | null;
  scheduled_publish_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  lang: string;
  /** Missing before migration 20261211120000. */
  byline?: string | null;
  /** Missing before migration 20261225170000. */
  show_comment_archive?: boolean;
  blog_post_tags?: { blog_tags: { name: string; name_en: string | null; slug: string; lang?: string | null } | null }[] | null;
};

export function rowToExport(row: BlogPostRow, comments: ArchivedComment[] = []): BlogPostExport {
  return {
    title: row.title,
    slug: row.slug,
    excerpt: row.excerpt,
    body: row.body ?? '',
    coverImageUrl: row.cover_image_url,
    videoUrl: row.video_url,
    isPublished: !!row.is_published,
    publishedAt: row.published_at,
    scheduledPublishAt: row.scheduled_publish_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lang: row.lang,
    byline: row.byline?.trim() || null,
    comments,
    hideComments: row.show_comment_archive === false,
    tags: (row.blog_post_tags ?? [])
      .map((t) => t.blog_tags)
      .filter((t): t is NonNullable<typeof t> => !!t)
      .map((t) => ({ name: t.name, nameEn: t.name_en, slug: t.slug, lang: t.lang ?? null })),
  };
}

/** The status as WordPress expresses it. */
export type WpStatus = 'publish' | 'draft' | 'future';

export function postStatus(post: BlogPostExport, now = new Date()): WpStatus {
  if (post.isPublished) return 'publish';
  if (post.scheduledPublishAt && new Date(post.scheduledPublishAt) > now) return 'future';
  return 'draft';
}
