import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig, SiteConfig } from '../_shared/config.ts';
import { mailConfigured, sendBatch } from '../_shared/mail.ts';
import { notConfigured } from '../_shared/integration.ts';
import { loadPreferredLanguages, pickLanguage, type EmailLang } from '../_shared/emailI18n.ts';
import { buildEventReminderDm, buildEventReminderEmail, type EventReminderInput } from '../_shared/emailTemplates.ts';

const CRON_SECRET       = Deno.env.get('CRON_SECRET') ?? '';
const SUPABASE_URL      = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SVC_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DISCORD_BOT_TOKEN = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type Reminder = {
  user_id:          string;
  event_id:         string;
  event_date:       string;       // DATE → "2026-04-04"
  reminder_type:    '24h' | '1h';
  event_title:      string;
  event_start_time: string;       // TIMESTAMPTZ ISO
  location_name:    string | null;
  location_url:     string | null;
  location_type:    string;
  duration_minutes: number;
  email:            string;
  discord_user_id:  string | null;
};

/** Template data for a reminder in the recipient's language. */
function reminderInput(r: Reminder, cfg: SiteConfig, lang: EmailLang): EventReminderInput {
  return {
    lang, site: cfg, reminderType: r.reminder_type, eventTitle: r.event_title, startTime: r.event_start_time,
    locationName: r.location_name, locationUrl: r.location_url, locationType: r.location_type,
    durationMinutes: r.duration_minutes,
  };
}

async function sendDiscordDm(r: Reminder, cfg: SiteConfig, lang: EmailLang): Promise<void> {
  if (!r.discord_user_id || !DISCORD_BOT_TOKEN) return;
  const { title, description } = buildEventReminderDm(reminderInput(r, cfg, lang));

  try {
    const dmRes = await fetch('https://discord.com/api/v10/users/@me/channels', {
      method: 'POST',
      headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient_id: r.discord_user_id }),
    });
    if (!dmRes.ok) return;
    const { id: channelId } = await dmRes.json();
    await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embeds: [{ title, description, color: 0x3d664b, footer: { text: cfg.siteDomain } }],
      }),
    });
  } catch (_) { /* DM is a bonus, not critical */ }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // Authentication via CRON_SECRET
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!CRON_SECRET || token !== CRON_SECRET) {
    return new Response(JSON.stringify({ error: 'Ej behörig.', code: 'unauthorized' }), {
      status: 401,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  try {
    if (!mailConfigured()) return notConfigured('mail', cors);

    const svc = createClient(SUPABASE_URL, SUPABASE_SVC_KEY);
    const cfg = await getSiteConfig();

    // Fetch registrants who should get a reminder
    const { data: rows, error } = await svc.rpc('get_event_reminders');
    if (error) throw error;

    const reminders = (rows ?? []) as Reminder[];
    if (reminders.length === 0) {
      return new Response(JSON.stringify({ message: 'Inga påminnelser att skicka.', sent: 0 }), {
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // The recipients' language (the profile), otherwise the site's default language. Error ⇒ default language for all.
    const langs = await loadPreferredLanguages(svc, reminders.map(r => r.user_id));
    const langOf = (r: Reminder): EmailLang => pickLanguage({ preferred: langs.get(r.user_id), siteDefault: cfg.defaultLanguage });

    // Send mail in batches of 50
    const BATCH = 50;
    let sent = 0, failed = 0;

    for (let i = 0; i < reminders.length; i += BATCH) {
      const batch = reminders.slice(i, i + BATCH);
      const payload = batch.map(r => {
        const mail = buildEventReminderEmail(reminderInput(r, cfg, langOf(r)));
        return { from: cfg.from, to: r.email, subject: mail.subject, html: mail.html };
      });

      const res = await sendBatch(payload);

      if (res.ok) {
        sent += batch.length;

        // Mark as sent
        await svc.from('event_reminder_sent').upsert(
          batch.map(r => ({
            user_id: r.user_id, event_id: r.event_id,
            event_date: r.event_date, reminder_type: r.reminder_type,
          })),
          { onConflict: 'user_id,event_id,event_date,reminder_type', ignoreDuplicates: true },
        );

        // Send Discord DM (fire-and-forget per person)
        await Promise.allSettled(batch.map(r => sendDiscordDm(r, cfg, langOf(r))));
      } else {
        console.error(`Batch ${i} failed:`, res.bodyText);
        failed += batch.length;
      }
    }

    return new Response(JSON.stringify({ sent, failed, total: reminders.length }), {
      headers: { ...cors, 'Content-Type': 'application/json' },
    });

  } catch (err) {
    console.error('send-event-reminder error:', err);
    return new Response(JSON.stringify({ error: String(err), code: 'internal_error' }), {
      status: 500,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }
});
