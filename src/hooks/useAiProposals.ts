import { useQuery } from '@tanstack/react-query';
import type { AiDraftKind } from '@/lib/aiDrafts';
import { fetchAiProposal, fetchAiProposals } from '@/lib/aiProposals';

/** Under the admin list's own key, like the marks of AI drafts: fetched again whenever the list is. */
const key = (kind: AiDraftKind) => [kind === 'blog' ? 'admin-blog-posts' : 'admin-pages', 'ai-proposals'];

/** Proposed changes that are waiting. If they cannot be fetched the list still works. */
export function useAiProposals(kind: AiDraftKind) {
  const { data, isError } = useQuery({ queryKey: key(kind), queryFn: () => fetchAiProposals(kind), retry: false });
  return { proposals: data ?? [], failed: isError };
}

/** One proposal with its content; null = it is gone. */
export function useAiProposal(kind: AiDraftKind, id: string | null) {
  return useQuery({ queryKey: [...key(kind), id], enabled: !!id, queryFn: () => fetchAiProposal(kind, id!), retry: false });
}
