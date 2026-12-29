import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { DEFAULT_TAX_PROFILE, TAX_PROFILE_KEY, parseTaxProfile, type TaxProfile } from '@/lib/taxProfile';

export const TAX_PROFILE_QUERY_KEY = ['tax-profile'] as const;

/** The tax profile from admin_settings (one shared query). Before the data has arrived or on error: Swedish default. */
export function useTaxProfile(): { taxProfile: TaxProfile; isLoaded: boolean } {
  const { data, isSuccess } = useQuery({
    queryKey: TAX_PROFILE_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', TAX_PROFILE_KEY).maybeSingle();
      if (error) throw error;
      return parseTaxProfile(data?.value ?? null);
    },
  });
  return { taxProfile: data ?? DEFAULT_TAX_PROFILE, isLoaded: isSuccess };
}
