import { useQuery } from '@tanstack/react-query';
import { fetchInstructorPages, INSTRUCTOR_PAGES_KEY } from '@/lib/instructorPages';

/** Whether any instructor has turned on their page. Before the answer, or on an error: no. */
export function useHasInstructorPages(enabled: boolean): boolean {
  const { data } = useQuery({ queryKey: INSTRUCTOR_PAGES_KEY, queryFn: fetchInstructorPages, enabled, retry: false, staleTime: 60_000 });
  return !!data?.length;
}
