// Confirms the newsletter consent of a lead (double opt-in). Called by the public page
// /bekrafta-prenumeration with the token from the email link. The token is the authorisation, so the
// function runs with verify_jwt = false and never reveals anything about the lead.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { confirmNewsletter } from '../_shared/newsletterConsent.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

/** POST { token }. A POST (not a GET link) so that mail scanners following links cannot confirm. */
export async function handleConfirmNewsletter(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let token: unknown;
  try {
    token = (await req.json())?.token;
  } catch {
    return json({ error: 'invalid_token' }, 400);
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
  const result = await confirmNewsletter(supabase, token);
  switch (result.status) {
    case 'confirmed': return json({ success: true });
    case 'already_confirmed': return json({ success: true, already: true });
    case 'expired': return json({ error: 'expired' }, 410);
    case 'invalid': return json({ error: 'invalid_token' }, 404);
    default: return json({ error: 'failed' }, 500);
  }
}
