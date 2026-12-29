import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * Number of payments waiting (`status = 'pending'`) on the connected account. After disconnecting,
 * no events arrive for the account, so they risk getting stuck (plan 3.6). Admin may read
 * `payments` via RLS ("Admin full access payments"). Error ⇒ null (does not warn).
 */
export function usePendingPlatformPayments(accountId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['stripe-connection', 'pending-payments', accountId],
    enabled: enabled && !!accountId,
    staleTime: 0,
    queryFn: async (): Promise<number | null> => {
      const { count, error } = await supabase
        .from('payments')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending')
        .eq('stripe_account_id', accountId as string);
      return error ? null : (count ?? 0);
    },
  });
}
