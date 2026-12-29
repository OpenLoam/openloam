import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { queryFailed } from '@/lib/queryFailed';
import {
  DEFAULT_INSTRUCTOR_BILLING, INSTRUCTOR_BILLING_KEY, parseInstructorBilling, serializeInstructorBilling,
  type InstructorBilling,
} from '@/lib/instructorBilling';

export const INSTRUCTOR_BILLING_QUERY_KEY = ['instructor-billing'] as const;

/**
 * The fee per enrolment for instructors, from admin_settings. Before the data has arrived or on error: off.
 * `isSetUp`: the setting has been saved at some point, also when the fee is turned off now.
 */
export function useInstructorBilling(): { billing: InstructorBilling; isSetUp: boolean; isLoaded: boolean; isError: boolean } {
  const query = useQuery({
    queryKey: INSTRUCTOR_BILLING_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', INSTRUCTOR_BILLING_KEY).maybeSingle();
      if (error) throw error;
      return parseInstructorBilling(data?.value ?? null);
    },
  });
  const { data, isSuccess } = query;
  return {
    billing: data ?? DEFAULT_INSTRUCTOR_BILLING,
    // The parser gives this very object only when the row is missing or cannot be read.
    isSetUp: data !== undefined && data !== DEFAULT_INSTRUCTOR_BILLING,
    isLoaded: isSuccess,
    isError: queryFailed(query),
  };
}

/**
 * The only way to write `instructor_billing`. The switch (Settings → Modules) and the price
 * (Fees → Settings) are separate forms on the same row, so `change` gets the row as it is in the
 * database now, never the cached one (staleTime is Infinity), and returns what to store.
 * Throws, and writes nothing, if the row cannot be read.
 */
export function useUpdateInstructorBilling() {
  const queryClient = useQueryClient();
  return useCallback(async (change: (latest: InstructorBilling) => InstructorBilling): Promise<InstructorBilling> => {
    const { data, error } = await supabase
      .from('admin_settings').select('value').eq('key', INSTRUCTOR_BILLING_KEY).maybeSingle();
    if (error) throw error;
    const next = change(parseInstructorBilling(data?.value ?? null));
    const { error: writeError } = await supabase.from('admin_settings').upsert({
      key: INSTRUCTOR_BILLING_KEY, value: serializeInstructorBilling(next), updated_at: new Date().toISOString(),
    });
    if (writeError) throw writeError;
    queryClient.setQueryData(INSTRUCTOR_BILLING_QUERY_KEY, next);
    return next;
  }, [queryClient]);
}
