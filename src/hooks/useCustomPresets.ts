import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { CUSTOM_PRESETS_KEY, CUSTOM_PRESETS_QUERY_KEY, parseCustomPresets, type CustomPreset } from '@/lib/customPresets';

/** The admin's own design presets (`admin_settings.custom_design_presets`). Shared query entry. */
export function useCustomPresets(): { presets: CustomPreset[]; isLoaded: boolean } {
  const { data, isSuccess } = useQuery({
    queryKey: CUSTOM_PRESETS_QUERY_KEY,
    queryFn: async () => {
      const { data } = await supabase.from('admin_settings').select('value').eq('key', CUSTOM_PRESETS_KEY).maybeSingle();
      return data?.value ?? null;
    },
    staleTime: 60 * 1000,
  });
  const presets = useMemo(() => parseCustomPresets(data), [data]);
  return { presets, isLoaded: isSuccess };
}
