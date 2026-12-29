import { pageVersion, type AppLanguage } from '@/lib/languages';

/**
 * Blog tags per language. `blog_tags.lang` is the language a tag belongs to; NULL, or a missing
 * column (before migration 20261225180000), means all languages.
 */
export type TagWithLanguage = { slug: string; lang?: string | null };
type TaggedPost = { blog_post_tags: { blog_tags: { slug: string } | null }[] };

export function isTagInLanguage(tag: { lang?: string | null }, lang: AppLanguage): boolean {
  return !tag.lang || tag.lang === lang;
}

function hasTag(post: TaggedPost, slug: string): boolean {
  return post.blog_post_tags.some((t) => t.blog_tags?.slug === slug);
}

/**
 * The tags in the blog's filter: those of the languages given (the visitor's, and the posts' when the list
 * falls back to another language) that at least one listed post has. The chosen tag is always there, so
 * that a link to it can be seen and undone.
 */
export function tagsForFilter<T extends TagWithLanguage>(
  tags: T[], posts: TaggedPost[], languages: (AppLanguage | undefined)[], active: string | null,
): T[] {
  return tags.filter((tag) => tag.slug === active
    || (languages.some((lang) => lang && isTagInLanguage(tag, lang)) && posts.some((p) => hasTag(p, tag.slug))));
}

/** The posts a visitor's list shows: those in their language, or when there are none in the same fallback language as a page has. */
export function postsForLanguage<P extends { lang: string }>(posts: P[], language: AppLanguage): P[] {
  const shown = pageVersion(posts, language)?.lang;
  return posts.filter((p) => p.lang === shown);
}

/** Posts with the tag in the visitor's list, or in any language when the list has none (a link to such a tag). */
export function postsWithTag<P extends TaggedPost>(listed: P[], all: P[], slug: string): P[] {
  const found = listed.filter((p) => hasTag(p, slug));
  return found.length > 0 ? found : all.filter((p) => hasTag(p, slug));
}

/** The tags offered for a post: those of its language and of all languages, plus the ones already chosen. */
export function tagsForPost<T extends { id: string; lang?: string | null }>(
  tags: T[], lang: AppLanguage, chosen: readonly string[],
): T[] {
  return tags.filter((tag) => isTagInLanguage(tag, lang) || chosen.includes(tag.id));
}
