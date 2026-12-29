import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  DEFAULT_SETUP_GUIDE, SETUP_GUIDE_KEY, SETUP_GUIDE_QUERY_KEY, parseSetupGuide, type SetupGuideState,
} from '@/lib/setupGuide';

/** The setup guide's state from admin_settings (one shared query). On error: `pending`, but `isLoaded` stays false. */
export function useSetupGuide(enabled = true): { guide: SetupGuideState; isLoaded: boolean } {
  const { data, isSuccess } = useQuery({
    queryKey: SETUP_GUIDE_QUERY_KEY,
    staleTime: Infinity,
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', SETUP_GUIDE_KEY).maybeSingle();
      if (error) throw error;
      return parseSetupGuide(data?.value ?? null);
    },
  });
  return { guide: data ?? DEFAULT_SETUP_GUIDE, isLoaded: isSuccess };
}
