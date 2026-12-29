import { useQuery } from '@tanstack/react-query';
import { fetchAiDrafts, type AiDraftKind } from '@/lib/aiDrafts';

/**
 * Which posts or pages are drafts from an AI assistant. The key lies under the admin list's own, so it is
 * fetched again whenever the list is. If it fails the list still works; `failed` says that the marks are missing.
 */
export function useAiDrafts(kind: AiDraftKind) {
  const { data, isError } = useQuery({
    queryKey: [kind === 'blog' ? 'admin-blog-posts' : 'admin-pages', 'ai-drafts'],
    queryFn: () => fetchAiDrafts(kind),
    retry: false,
  });
  return { drafts: data ?? {}, failed: isError };
}
