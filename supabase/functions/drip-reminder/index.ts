import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { mailConfigured, sendBatch } from '../_shared/mail.ts';
import { notConfigured } from '../_shared/integration.ts';
import { buildModuleReminderEmail } from '../_shared/courseEmails.ts';

const CRON_SECRET               = Deno.env.get('CRON_SECRET') ?? '';
const SUPABASE_URL              = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type Recipient = {
  user_id:           string;
  module_id:         string;
  module_title:      string;
  course_id:         string;
  course_title:      string;
  course_slug:       string;
  course_language:   string; // 'sv' | 'en'
  email:             string;
  unsubscribe_token: string;
  unlock_at:         string; // ISO string from PostgreSQL
};

serve(async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // ── Authentication via CRON_SECRET ───────────────────────────
  const authHeader = req.headers.get('Authorization') ?? '';
  const provided   = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!CRON_SECRET || provided !== CRON_SECRET) {
    return new Response(
      JSON.stringify({ error: 'Ej behörig.', code: 'unauthorized' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  try {
    if (!mailConfigured()) return notConfigured('mail', corsHeaders);

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const cfg = await getSiteConfig();

    // ── 1. Fetch recipients via PostgreSQL functions ───────────────────────
    const [{ data: relRows, error: relErr }, { data: fixRows, error: fixErr }] =
      await Promise.all([
        supabase.rpc('get_drip_reminder_relative'),
        supabase.rpc('get_drip_reminder_fixed'),
      ]);

    if (relErr) console.error('Relative drip query error:', relErr);
    if (fixErr) console.error('Fixed drip query error:', fixErr);

    // ── 2. Merge and deduplicate on (user_id, module_id) ───────────────
    const seen   = new Set<string>();
    const merged: Recipient[] = [];

    for (const row of [...(relRows ?? []), ...(fixRows ?? [])]) {
      const key = `${row.user_id}::${row.module_id}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(row as Recipient);
      }
    }

    if (merged.length === 0) {
      return new Response(
        JSON.stringify({ message: 'Inga påminnelser att skicka.', sent: 0, failed: 0 }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // ── 3. Send mail (batches of 50) ─────────────────────────
    const BATCH_SIZE = 50;
    let succeeded    = 0;
    let failed       = 0;

    for (let i = 0; i < merged.length; i += BATCH_SIZE) {
      const batch   = merged.slice(i, i + BATCH_SIZE);
      const payload = batch.map((r) => ({
        from:    cfg.from,
        to:      r.email,
        ...buildModuleReminderEmail(r, cfg),
      }));

      const res = await sendBatch(payload);

      if (res.ok) {
        succeeded += batch.length;

        // ── 4. Mark as sent (ignore if the row already exists) ───────────────────
        const sentRows = batch.map((r) => ({
          user_id:   r.user_id,
          module_id: r.module_id,
        }));
        const { error: insertErr } = await supabase
          .from('drip_reminder_sent')
          .upsert(sentRows, { onConflict: 'user_id,module_id', ignoreDuplicates: true });

        if (insertErr) {
          console.warn('Could not mark the reminders as sent:', insertErr);
        }
      } else {
        const errText = res.bodyText;
        console.error(`Batch ${i}–${i + BATCH_SIZE} failed:`, errText);
        failed += batch.length;
      }
    }

    return new Response(
      JSON.stringify({ sent: succeeded, failed, total: merged.length }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );

  } catch (err) {
    console.error('drip-reminder error:', err);
    return new Response(
      JSON.stringify({ error: String(err), code: 'internal_error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
