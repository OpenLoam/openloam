/** open-badges: see handler.ts. `verify_jwt = false` in config.toml: anyone may check a badge. */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handleBadges } from './handler.ts';
import { findCertificate, findSite } from './lookup.ts';

serve((req) => {
  const env = (name: string) => Deno.env.get(name);
  const db = createClient(env('SUPABASE_URL') ?? '', env('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  return handleBadges(req, { env, site: () => findSite(db, env), certificate: (id) => findCertificate(db, id) });
});
