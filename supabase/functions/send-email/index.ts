import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { mailConfigured } from '../_shared/mail.ts';
import { sendMailing, validFromEmail } from '../_shared/mailing.ts';
import { notConfigured } from '../_shared/integration.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  // ── Authentication: verify the JWT and check admin permission ──
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(
      JSON.stringify({ error: 'Inte autentiserad.', code: 'unauthorized' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Verify the token and check admin (shared check, _shared/authz.ts)
  const auth = await requireAdmin(req);
  if (!auth.ok && auth.reason !== 'forbidden') {
    return new Response(
      JSON.stringify({ error: 'Ogiltig session. Logga in igen och försök på nytt.', code: 'session_expired' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const cfg = await getSiteConfig();

  if (!auth.ok) {
    return new Response(
      JSON.stringify({ error: 'Ej behörig. Endast administratörer kan skicka e-post.', code: 'forbidden' }),
      { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  // ── End of authentication ──

  try {
    if (!mailConfigured()) return notConfigured('mail', corsHeaders);

    const { subject, html, recipientType, courseId, campaignId, fromName, fromEmail, emailType, subjectEn, htmlEn, translations } = await req.json();

    if (!subject || !html) {
      return new Response(
        JSON.stringify({ error: 'subject och html krävs', code: 'bad_request' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Validate fromEmail: no CRLF characters and valid email format
    if (fromEmail && !validFromEmail(fromEmail)) {
      return new Response(
        JSON.stringify({ error: 'Ogiltig fromEmail-adress.', code: 'invalid_from_email' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const result = await sendMailing(supabase, cfg, { subject, html, recipientType, courseId, campaignId, fromName, fromEmail, emailType, subjectEn, htmlEn, translations });
    return new Response(
      JSON.stringify(result),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (err) {
    console.error('send-email error:', err);
    return new Response(
      JSON.stringify({ error: String(err), code: 'internal_error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
