import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

const ALLOWED_CATEGORIES = ['kursaktiviteter', 'nykurser', 'marknadsforing', 'nyheter'];

const CATEGORY_LABELS: Record<string, string> = {
  kursaktiviteter: 'kursaktiviteter',
  nykurser:        'nya kurser',
  marknadsforing:  'erbjudanden och kampanjer',
  nyheter:         'nyhetsbrev',
};

export async function handleUnsubscribe(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }


  const url = new URL(req.url);
  const token = url.searchParams.get('token');
  const category = url.searchParams.get('category');

  // DELETE ?token=xxx — delete a campaign lead (the right to be forgotten)
  if (req.method === 'DELETE') {
    if (!token) {
      return new Response(JSON.stringify({ error: 'token krävs', code: 'bad_request' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { error: delErr } = await supabase
      .from('campaign_leads')
      .delete()
      .eq('unsubscribe_token', token);
    if (delErr) {
      console.error('Lead delete error:', delErr);
      return new Response(JSON.stringify({ error: 'Kunde inte radera uppgifterna.', code: 'delete_failed' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ deleted: true }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Validate parameters
  if (!token || !category) {
    return new Response(
      JSON.stringify({ error: 'Saknade parametrar: token och category krävs.', code: 'bad_request' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // kursinfo cannot be unsubscribed
  if (category === 'kursinfo') {
    return new Response(
      JSON.stringify({ error: 'Kursinformation är obligatorisk och kan inte avregistreras. Du kan hantera övriga e-postinställningar via din profil.', code: 'mandatory_category' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (!ALLOWED_CATEGORIES.includes(category)) {
    return new Response(
      JSON.stringify({ error: 'Ogiltig kategori.', code: 'invalid_category' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 1. Try to find a registered user via unsubscribe_token
  const { data: profile } = await supabase
    .from('profiles')
    .select('id')
    .eq('unsubscribe_token', token)
    .maybeSingle();

  if (profile) {
    const { error: upsertErr } = await supabase
      .from('email_preferences')
      .upsert(
        { user_id: profile.id, category, opted_in: false, updated_at: new Date().toISOString() },
        { onConflict: 'user_id,category' }
      );
    if (upsertErr) {
      console.error('Upsert error:', upsertErr);
      return new Response(
        JSON.stringify({ error: 'Kunde inte uppdatera inställningen. Försök igen.', code: 'update_failed' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const label = CATEGORY_LABELS[category] ?? category;
    return new Response(
      JSON.stringify({ success: true, message: 'Du har avregistrerats från ' + label + '.' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // 2. Try to find a campaign lead via unsubscribe_token
  const { data: lead } = await supabase
    .from('campaign_leads')
    .select('id, email')
    .eq('unsubscribe_token', token)
    .maybeSingle();

  if (lead) {
    // marknadsforing = the link in campaign mail (send-campaign-email): stop campaign sends
    // to the address in all campaigns. Other categories (the newsletter link from send-email)
    // remove the newsletter consent for this very row, as before.
    const { error: leadErr } = category === 'marknadsforing'
      ? await supabase
          .from('campaign_leads')
          .update({ campaign_unsubscribed_at: new Date().toISOString() })
          .eq('email', lead.email)
          .is('campaign_unsubscribed_at', null)
      : await supabase
          .from('campaign_leads')
          .update({ subscribed_to_newsletter: false })
          .eq('id', lead.id);
    if (leadErr) {
      console.error('Lead unsubscribe error:', leadErr);
      return new Response(
        JSON.stringify({ error: 'Kunde inte uppdatera inställningen. Försök igen.', code: 'update_failed' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (category !== 'marknadsforing') {
      // Invalidate a confirmation link so an old mail cannot switch consent back on. A separate
      // update whose failure is only logged: the unsubscribe must work before the migration has run.
      const { error: tokenErr } = await supabase
        .from('campaign_leads')
        .update({ newsletter_confirm_token_hash: null, newsletter_confirm_expires_at: null })
        .eq('id', lead.id);
      if (tokenErr) console.error('Could not clear the confirmation token:', tokenErr);
    }
    const label = CATEGORY_LABELS[category] ?? category;
    return new Response(
      JSON.stringify({ success: true, is_lead: true, lead_id: lead.id, message: 'Du har avregistrerats från ' + label + '.' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ error: 'Token hittades inte. Länken kan vara felaktig eller ha löpt ut.', code: 'token_not_found' }),
    { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}
