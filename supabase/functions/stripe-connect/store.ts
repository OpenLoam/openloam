// Database implementation of ConnectStore against `stripe_connection` (single-row table, service_role).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { ConnectionRow, ConnectStore } from './handler.ts';
import { type FlagDb, writePlatformConnected } from '../_shared/platformPublicFlag.ts';

type Db = SupabaseClient;

export function createStore(db: Db): ConnectStore {
  const table = () => db.from('stripe_connection');
  return {
    async getRow() {
      const { data, error } = await table()
        .select('status, account_id, livemode, active, connected_at')
        .eq('id', true)
        .maybeSingle();
      if (error) throw new Error('stripe_connection: läsning misslyckades');
      return (data as ConnectionRow | null) ?? null;
    },

    async setPending(hash, expiresAt) {
      const { error } = await table()
        .update({ pending_state_hash: hash, pending_expires_at: expiresAt.toISOString(), updated_at: new Date().toISOString() })
        .eq('id', true);
      return !error;
    },

    async clearPending() {
      await table().update({ pending_state_hash: null, pending_expires_at: null }).eq('id', true);
    },

    async consumePending(hash, now) {
      const { data, error } = await table()
        .update({ pending_state_hash: null, pending_expires_at: null })
        .eq('id', true)
        .eq('pending_state_hash', hash)
        .gt('pending_expires_at', now.toISOString())
        .select('id');
      return !error && Array.isArray(data) && data.length === 1;
    },

    async saveConnection({ accountId, livemode, userId, now }) {
      const { error } = await table()
        .update({
          status: 'connected',
          account_id: accountId,
          livemode,
          active: false,
          connected_at: now.toISOString(),
          connected_by: userId,
          updated_at: now.toISOString(),
        })
        .eq('id', true);
      if (!error) await writePlatformConnected(db as unknown as FlagDb, true);
      return !error;
    },

    async setActive(active) {
      let q = table().update({ active, updated_at: new Date().toISOString() }).eq('id', true);
      if (active) q = q.eq('status', 'connected');
      const { data, error } = await q.select('id');
      return !error && Array.isArray(data) && data.length === 1;
    },

    async clearConnection() {
      const { error } = await table()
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
        .eq('id', true);
      if (!error) await writePlatformConnected(db as unknown as FlagDb, false);
      return !error;
    },

    async isAdmin(userId) {
      const { data } = await db.from('profiles').select('is_admin').eq('id', userId).maybeSingle();
      return data?.is_admin === true;
    },
  };
}
