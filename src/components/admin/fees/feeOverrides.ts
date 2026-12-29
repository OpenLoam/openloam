import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/** An instructor with their own fee (profiles.instructor_fee_cents: null = standard, 0 = no fee). */
export type InstructorFeeRow = { id: string; name: string | null; email: string | null; instructor_fee_cents: number | null };
export const FEE_OVERRIDES_QUERY_KEY = ['admin-instructor-fee-overrides'] as const;

export const toMajor = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, '');

/** Admin: every instructor with their own fee. */
export function useInstructorFeeOverrides(enabled: boolean) {
  return useQuery({
    queryKey: FEE_OVERRIDES_QUERY_KEY,
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('profiles').select('id, name, email, instructor_fee_cents').eq('is_instructor', true).order('name');
      if (error) throw error;
      return (data ?? []) as InstructorFeeRow[];
    },
  });
}
