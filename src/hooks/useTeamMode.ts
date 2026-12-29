import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { queryFailed } from '@/lib/queryFailed';
import { DEFAULT_TEAM_MODE, TEAM_MODE_KEY, parseTeamMode, type TeamMode } from '@/lib/teamMode';

export const TEAM_MODE_QUERY_KEY = ['team-mode'] as const;

/** Team mode from admin_settings (one shared query). Before the data has arrived or on error: off. */
export function useTeamMode(): { teamMode: TeamMode; enabled: boolean; isLoaded: boolean; isError: boolean } {
  const query = useQuery({
    queryKey: TEAM_MODE_QUERY_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', TEAM_MODE_KEY).maybeSingle();
      if (error) throw error;
      return parseTeamMode(data?.value ?? null);
    },
  });
  const { data, isSuccess } = query;
  const teamMode = data ?? DEFAULT_TEAM_MODE;
  return { teamMode, enabled: teamMode.enabled, isLoaded: isSuccess, isError: queryFailed(query) };
}
