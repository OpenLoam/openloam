/**
 * reset-two-step-login: logic and tests in handler.ts. `verify_jwt = false` in config.toml; the caller is
 * checked with requireAdmin, which also requires the admin's own code when they have an authenticator.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { pickLanguage } from '../_shared/emailI18n.ts';
import { sendMail } from '../_shared/mail.ts';
import { handleReset, type Deps } from './handler.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const service = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
    const deps: Deps = {
      authorize: () => requireAdmin(req),
      async reset(userId, by) {
        const { data, error } = await service.rpc('reset_two_step_login', { p_target: userId, p_by: by });
        if (error) throw error;
        return data as number;
      },
      async person(userId) {
        const [{ data, error }, { data: setting }] = await Promise.all([
          service.from('profiles').select('email, name, preferred_language').eq('id', userId).maybeSingle(),
          service.from('admin_settings').select('value').eq('key', 'default_language').maybeSingle(),
        ]);
        if (error) throw error;
        return data?.email
          ? { email: data.email, name: data.name, lang: pickLanguage({ preferred: data.preferred_language, siteDefault: setting?.value }) }
          : null;
      },
      site: getSiteConfig,
      sendMail,
    };
    const result = await handleReset(await req.json().catch(() => null), deps);
    return json(result.body, result.status);
  } catch (e) {
    console.error('[reset-two-step-login] Unexpected error:', e);
    return json({ error: 'internal_error' }, 500);
  }
});
