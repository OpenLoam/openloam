import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { PURCHASE_RETENTION_KEY, PURCHASE_RETENTION_OFF, parsePurchaseRetention, type PurchaseRetention } from '@/lib/purchaseRetention';

export const PURCHASE_RETENTION_QUERY_KEY = ['purchase-retention'] as const;

/** How long purchase records are kept, shared by the settings card and the privacy policy. Before data arrives or on error: off, 7 years. */
export function usePurchaseRetention(): { purchaseRetention: PurchaseRetention; isSuccess: boolean; isError: boolean } {
  const { data, isSuccess, isError } = useQuery({
    queryKey: PURCHASE_RETENTION_QUERY_KEY,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_settings').select('value').eq('key', PURCHASE_RETENTION_KEY).maybeSingle();
      if (error) throw error;
      return parsePurchaseRetention(data?.value);
    },
  });
  return { purchaseRetention: data ?? PURCHASE_RETENTION_OFF, isSuccess, isError };
}
