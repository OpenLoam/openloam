// Database implementation of WebhookStore against `stripe_connection` (service_role).
// Only reads and clears; writing on connect/activate is in stripe-connect.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { ConnectionRow, WebhookStore } from './handler.ts';
import { type FlagDb, writePlatformConnected } from '../_shared/platformPublicFlag.ts';

export function createStore(db: SupabaseClient): WebhookStore {
  const table = () => db.from('stripe_connection');
  return {
    async getRow() {
      const { data, error } = await table().select('status, account_id, livemode, connected_at').eq('id', true).maybeSingle();
      if (error) throw new Error('stripe_connection: läsning misslyckades');
      return (data as ConnectionRow | null) ?? null;
    },
    async clearConnection(accountId) {
      const { data, error } = await table()
        .update({
          status: 'disconnected',
          account_id: null,
          livemode: null,
          active: false,
          connected_at: null,
          connected_by: null,
          pending_state_hash: null,
          pending_expires_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', true)
        .eq('account_id', accountId)
        .eq('status', 'connected')
        .select('id');
      // No matching row (already cleared or account switched) is not an error, and then the flag is not touched.
      if (!error && Array.isArray(data) && data.length > 0) await writePlatformConnected(db as unknown as FlagDb, false);
      return !error;
    },
  };
}
