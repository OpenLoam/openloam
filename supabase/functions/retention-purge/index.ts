/**
 * retention-purge: data retention. Called by pg_cron once a day with CRON_SECRET as bearer
 * (verify_jwt = false in supabase/config.toml). Logic and tests: handler.ts.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handlePurge } from './handler.ts';

serve((req) => {
  // Read configuration in the handler, never at top level.
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return handlePurge(req, {
    cronSecret: Deno.env.get('CRON_SECRET') ?? '',
    purge: async () => {
      const { data, error } = await db.rpc('purge_expired_data');
      return { data, error };
    },
  });
});
