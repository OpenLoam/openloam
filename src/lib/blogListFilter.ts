/** The filter above the list in Admin → Blog. An AI draft is also a draft, and so is a scheduled post. */
export const BLOG_STATUSES = ['all', 'published', 'drafts', 'ai'] as const;
export type BlogStatus = typeof BLOG_STATUSES[number];
/** `tagId` null = any tag. */
export interface BlogListFilter { status: BlogStatus; tagId: string | null }
export const NO_BLOG_FILTER: BlogListFilter = { status: 'all', tagId: null };

interface ListedPost { id: string; is_published: boolean; blog_post_tags: { tag_id: string }[] }
type AiDrafts = Record<string, unknown>;

const hasStatus = (post: ListedPost, status: BlogStatus, aiDrafts: AiDrafts) =>
  status === 'all' || (status === 'published' ? post.is_published : !post.is_published && (status === 'drafts' || post.id in aiDrafts));
const hasTag = (post: ListedPost, tagId: string | null) => !tagId || post.blog_post_tags.some((t) => t.tag_id === tagId);

export function filterPosts<P extends ListedPost>(posts: P[], { status, tagId }: BlogListFilter, aiDrafts: AiDrafts): P[] {
  return posts.filter((p) => hasStatus(p, status, aiDrafts) && hasTag(p, tagId));
}

/** How many posts each status would show, with the tag that is chosen. */
export function countByStatus(posts: ListedPost[], tagId: string | null, aiDrafts: AiDrafts): Record<BlogStatus, number> {
  const count = (status: BlogStatus) => filterPosts(posts, { status, tagId }, aiDrafts).length;
  return { all: count('all'), published: count('published'), drafts: count('drafts'), ai: count('ai') };
}

/** Only tags that a post has, so that no choice is empty from the start. */
export const usedTags = <T extends { id: string }>(tags: T[], posts: ListedPost[]): T[] =>
  tags.filter((tag) => posts.some((p) => hasTag(p, tag.id)));
