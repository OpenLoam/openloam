/** design-mcp: see handler.ts. `verify_jwt = false` in config.toml, a personal design key as bearer. */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { designDeps } from '../_shared/designTools.ts';
import { handleMcp } from './handler.ts';

serve((req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return handleMcp(req, {
    ...designDeps(db),
    validKey: async (hash) => {
      const { data, error } = await db.rpc('use_design_mcp_key', { p_hash: hash });
      if (error) throw new Error(error.message);
      if (data === null) return false;
      // The level only decides what is listed (add_design_proposal checks it again). The column is missing until
      // migration 20261225150000 has run; every key could leave proposals then.
      const { data: key } = await db.from('design_mcp_keys').select('design_level').eq('id', data).maybeSingle();
      return key?.design_level === 'read' ? 'read' : true;
    },
  });
});
