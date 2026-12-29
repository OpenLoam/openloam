import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { sendCampaignEmail } from '../_shared/campaignMailing.ts';
import { mailConfigured } from '../_shared/mail.ts';
import { notConfigured } from '../_shared/integration.ts';

const SUPABASE_URL            = Deno.env.get('SUPABASE_URL')            ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export async function handleSendCampaignEmail(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });

  // Authentication: accepts either a JWT (admin from the frontend) or service role (from pg_net)
  const authHeader = req.headers.get('Authorization') ?? '';
  // Without a token the call is denied here (previously only the cloud gateway stood in the way).
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Ogiltig session.', code: 'session_expired' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // If JWT token: check that the caller is admin
  if (!SUPABASE_SERVICE_ROLE_KEY || authHeader !== `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) {
    const auth = await requireAdmin(req);
    if (!auth.ok) {
      const forbidden = auth.reason === 'forbidden';
      return new Response(JSON.stringify({ error: forbidden ? 'Ej behörig.' : 'Ogiltig session.', code: forbidden ? 'forbidden' : 'session_expired' }), {
        status: forbidden ? 403 : 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const cfg = await getSiteConfig();

  try {
    const { campaign_email_id } = await req.json();
    if (!campaign_email_id) {
      return new Response(JSON.stringify({ error: 'campaign_email_id krävs', code: 'bad_request' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Before the status changes, so that the campaign mail can be sent once the key is in place
    if (!mailConfigured()) return notConfigured('mail', corsHeaders);

    // Fetch the campaign mail
    const { data: campaignEmail, error: emailErr } = await supabase
      .from('campaign_emails')
      .select('*, campaigns(id, name)')
      .eq('id', campaign_email_id)
      .single();

    if (emailErr || !campaignEmail) {
      return new Response(JSON.stringify({ error: 'Kampanjmejlet hittades inte', code: 'campaign_email_not_found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Reserve it: only one caller can move it to 'sending', so it is never sent twice at the same time.
    const { data: reserved } = await supabase.from('campaign_emails').update({ status: 'sending' })
      .eq('id', campaign_email_id).in('status', ['pending', 'failed']).select('id');
    if (!reserved?.length) {
      return new Response(JSON.stringify({ error: 'Mejlet har redan skickats', code: 'already_sent' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const result = await sendCampaignEmail(supabase, cfg, campaignEmail);
    return new Response(JSON.stringify(result), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('send-campaign-email error:', err);
    return new Response(JSON.stringify({ error: String(err), code: 'internal_error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
