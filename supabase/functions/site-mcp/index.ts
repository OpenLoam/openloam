/** site-mcp: see handler.ts. `verify_jwt = false` in config.toml, a personal key as bearer. */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { designDeps } from '../_shared/designTools.ts';
import { handleSiteMcp } from './handler.ts';
import { contentSource } from './source.ts';

serve((req) => {
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const options = { auth: { persistSession: false } };
  const service = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', options);
  const visitor = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', options);
  return handleSiteMcp(req, {
    ...designDeps(service),
    ...contentSource(service, visitor),
    mediaPrefix: `${url}/storage/v1/object/public/media/`,
    saveDraft: async (hash, kind, id, draft, visible) => {
      const { data, error } = await service.rpc('save_mcp_draft', { p_hash: hash, p_kind: kind, p_id: id, p_draft: draft, p_visible: visible });
      if (error) throw new Error(error.message);
      return data;
    },
    saveProposal: async (p) => {
      const { data, error } = await service.rpc('save_mcp_proposal', {
        p_hash: p.hash, p_kind: p.kind, p_id: p.id, p_lang: p.lang, p_base: p.base, p_content: p.content, p_note: p.note, p_visible: p.visible,
      });
      // The function is newer than the database: migration 20261229120000 has not been run.
      if (error?.code === 'PGRST202') return 'db_outdated';
      if (error) throw new Error(error.message);
      return data?.outcome;
    },
    siteUrl: async () => {
      const { data, error } = await service.from('admin_settings').select('value').eq('key', 'site_url').maybeSingle();
      if (error) throw new Error(error.message);
      return data?.value || Deno.env.get('SITE_URL') || '';
    },
    useKey: async (hash) => {
      const { data, error } = await service.rpc('use_mcp_key', { p_hash: hash });
      if (error) throw new Error(error.message);
      return data;
    },
  });
});
