import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { queryFailed } from '@/lib/queryFailed';
import { UNSETTLED_FEE_STATUSES, UNSETTLED_STATEMENT_STATUSES, type UnsettledFees } from '@/lib/instructorFeesModule';

/** Starts with `instructor-fees`, so everything that invalidates FEE_QUERY_KEYS refetches it. */
export const UNSETTLED_FEES_QUERY_KEY = ['instructor-fees', 'unsettled'] as const;

/**
 * Whether instructor fees or statements are unsettled: `'all'` = anyone's (admins), a
 * user id = that instructor's own, `null` = do not check. RLS gives an instructor only their own rows
 * anyway; the filter makes it explicit.
 */
export function useUnsettledFees(whose: string | null): UnsettledFees {
  const query = useQuery({
    queryKey: [...UNSETTLED_FEES_QUERY_KEY, whose],
    enabled: whose !== null,
    staleTime: 60_000,
    queryFn: async () => {
      // A pending fee whose instructor's account is deleted can never be put in a statement, so it
      // would keep the tab open for good. A billed one is still settled through its statement.
      let feeQuery = supabase.from('instructor_fees').select('id', { count: 'exact', head: true })
        .in('status', [...UNSETTLED_FEE_STATUSES]).or('status.eq.billed,instructor_id.not.is.null');
      let statementQuery = supabase.from('instructor_statements').select('id', { count: 'exact', head: true })
        .in('status', [...UNSETTLED_STATEMENT_STATUSES]);
      if (whose !== null && whose !== 'all') {
        feeQuery = feeQuery.eq('instructor_id', whose);
        statementQuery = statementQuery.eq('instructor_id', whose);
      }
      const [fees, statements] = await Promise.all([feeQuery, statementQuery]);
      const error = fees.error ?? statements.error;
      if (error) throw error;
      // A missing count is not zero: treat it as "could not be checked".
      if (fees.count === null || statements.count === null) throw new Error('count missing');
      return fees.count + statements.count > 0;
    },
  });
  const { data } = query;
  if (queryFailed(query)) return 'error';
  if (data === undefined) return 'loading';
  return data ? 'some' : 'none';
}
