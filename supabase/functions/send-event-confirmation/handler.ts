import { readNotifySettings } from '../_shared/notifySettings.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { escapeHtml } from '../_shared/escapeHtml.ts';
import { adminMailLang, EMAIL_TEXT, fill, pickLanguage } from '../_shared/emailI18n.ts';
import { buildEventConfirmationEmail, formatEventDate } from '../_shared/emailTemplates.ts';
import { sendDiscordChannelEmbed, buildAdminDiscordEmbed } from '../_shared/discord.ts';
import { claimEventConfirmation, FRESH_MS, isFresh, releaseClaim } from '../_shared/mailClaim.ts';

const SUPABASE_URL           = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY      = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

export async function handleEventConfirmation(req: Request): Promise<Response> {
  const DISCORD_BOT_TOKEN = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // Requires a logged-in user; the recipient is always the caller themselves
  // (the anon key passes the gateway's JWT check but gives no user).
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors });
  }
  const user_id = user.id;

  const { event_id, event_date } = await req.json();
  if (!event_id || !event_date) {
    return new Response(JSON.stringify({ error: 'event_id och event_date krävs', code: 'bad_request' }), { status: 400, headers: cors });
  }

  const svc = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE);
  const cfg = await getSiteConfig();

  // Verify that the signup exists and is new. Each signup is confirmed once, see the claim below.
  const { data: signup, error: signupErr } = await svc
    .from('event_signups')
    .select('id, created_at, stripe_session_id')
    .gte('created_at', new Date(Date.now() - FRESH_MS).toISOString())
    .eq('event_id', event_id)
    .eq('event_date', event_date)
    .eq('user_id', user_id)
    // A started checkout for a paid event is a `pending` signup: no link until it is paid. Free signups have `paid`.
    .eq('payment_status', 'paid')
    .maybeSingle();
  if (signupErr) {
    console.error('[send-event-confirmation] signup:', signupErr.message);
    return new Response(JSON.stringify({ error: 'internal_error' }), { status: 500, headers: cors });
  }
  if (!signup) {
    return new Response(JSON.stringify({ error: 'Ingen anmälan hittad', code: 'signup_not_found' }), { status: 404, headers: cors });
  }

  // Nothing more to send: a quiet success, the participant has nothing to do.
  const nothingToSend = () => new Response(
    JSON.stringify({ ok: true, emailSent: false, discordSent: false, nothingToSend: true }),
    { headers: { ...cors, 'Content-Type': 'application/json' } },
  );
  // A signup paid through Stripe is confirmed by stripe-webhook.
  if (signup.stripe_session_id) return nothingToSend();

  // Fetch event
  const { data: event } = await svc.from('events').select('*').eq('id', event_id).single();
  if (!event) return new Response(JSON.stringify({ error: 'Event hittades ej', code: 'event_not_found' }), { status: 404, headers: cors });

  // Fetch profile
  const { data: profile } = await svc.from('profiles').select('name, email, discord_user_id, preferred_language').eq('id', user_id).single();
  const recipientEmail = profile?.email ?? '';
  const recipientName  = profile?.name ?? recipientEmail;

  if (!recipientEmail) {
    return new Response(JSON.stringify({ error: 'Ingen e-post hittad', code: 'no_email' }), { status: 400, headers: cors });
  }

  // The recipient's language (the profile), otherwise the site's default language. Date and time in Europe/Stockholm.
  const lang = pickLanguage({ preferred: profile?.preferred_language, siteDefault: cfg.defaultLanguage });
  const mail = buildEventConfirmationEmail({ lang, site: cfg, event, eventDate: event_date, recipientName });
  // The admin notifications have their own language (not the recipient's).
  const a = EMAIL_TEXT[adminMailLang()].admin;
  const formattedDate = formatEventDate(event_date, adminMailLang());

  // Once per signup, and at most ten a day per person. Covers the mail, the Discord message and the admin notice.
  let claim: Awaited<ReturnType<typeof claimEventConfirmation>>;
  try {
    claim = await claimEventConfirmation(svc, signup.id);
  } catch (e) {
    console.error('[send-event-confirmation]', e);
    return new Response(JSON.stringify({ error: 'internal_error' }), { status: 500, headers: cors });
  }
  if (claim === 'limit') console.warn('[send-event-confirmation] daily limit reached, nothing sent');
  if (claim === 'already_sent' || claim === 'limit' || (claim === 'unavailable' && !isFresh(signup.created_at))) {
    return nothingToSend();
  }

  const emailRes = await sendMail({
    from: cfg.from,
    to: [recipientEmail],
    subject: mail.subject,
    html: mail.html,
  }).catch((e) => ({ ok: false, bodyText: String(e) }));
  if (!emailRes.ok) console.error('[send-event-confirmation] mail error:', emailRes.bodyText);

  // ── Discord DM (if discord_user_id exists) ─────────────────────────────────
  let discordSent = false;
  const discordUserId = profile?.discord_user_id;
  if (discordUserId && DISCORD_BOT_TOKEN) {
    try {
      // Open DM channel
      const dmRes = await fetch('https://discord.com/api/v10/users/@me/channels', {
        method: 'POST',
        headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient_id: discordUserId }),
      });
      if (dmRes.ok) {
        const { id: channelId } = await dmRes.json();
        const msgRes = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
          method: 'POST',
          headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            embeds: [{
              title: mail.discordTitle,
              description: mail.discordDescription,
              color: 0x3d664b,
              footer: { text: cfg.siteDomain },
            }],
          }),
        });
        discordSent = msgRes.ok;
      }
    } catch (_) { /* Discord DM is a bonus, not a critical error */ }
  }

  // Neither reached the participant: a new attempt may send again (and then the admin notice goes out again too).
  if (!emailRes.ok && !discordSent && claim === 'claimed') await releaseClaim(svc, 'event', signup.id);

  // ── Admin notification (direct, no inter-function HTTP) ───────────────
  try {
    const ns = await readNotifySettings(svc, ['notify_new_event_signups', 'discord_notify_new_event_signups']);

    const adminEmail       = ns['admin_email']?.trim();
    const emailOn          = adminEmail && ns['notify_new_event_signups'] !== 'false';
    const discordChannelId = ns['discord_admin_channel_id']?.trim();
    const discordOn        = discordChannelId && ns['discord_notify_new_event_signups'] === 'true';

    // Mail
    if (emailOn) {
      const adminHtml = `
<div style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;color:#1a1a1a">
  <h2 style="margin:0 0 16px">${a.eventHeading}</h2>
  <table style="border-collapse:collapse">
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${a.event}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(event.title)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${a.date}</td><td style="padding:4px 0">${escapeHtml(formattedDate)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${a.participant}</td><td style="padding:4px 0">${escapeHtml(profile?.name ?? recipientEmail)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#6b7280">${a.email}</td><td style="padding:4px 0">${escapeHtml(recipientEmail)}</td></tr>
  </table>
  <hr style="margin-top:24px;border:none;border-top:1px solid #e5e7eb"/>
  <p style="color:#9ca3af;font-size:12px;margin:8px 0 0">${fill(a.footer, { site: escapeHtml(cfg.siteDomain) })}</p>
</div>`;
      const adminRes = await sendMail({
        from: `${a.sender} <${cfg.senderEmail}>`,
        to: [adminEmail],
        subject: fill(a.eventSubject, { title: event.title, date: formattedDate }),
        html: adminHtml,
      });
      if (!adminRes.ok) {
        console.error('[send-event-confirmation] admin-mejl fel:', adminRes.bodyText);
      }
    }

    // Discord
    if (discordOn) {
      const embed = buildAdminDiscordEmbed('new_event_signup', {
        event_title: event.title,
        event_date: formattedDate,
        user_name: profile?.name ?? '',
        user_email: recipientEmail,
        discord_user_id: profile?.discord_user_id ?? '',
      });
      await sendDiscordChannelEmbed(discordChannelId!, embed);
    }
  } catch (e) {
    console.error('[send-event-confirmation] admin-notifiering fel:', e);
  }

  return new Response(
    JSON.stringify({ ok: true, emailSent: emailRes.ok, discordSent }),
    { headers: { ...cors, 'Content-Type': 'application/json' } }
  );
}
