// Per-attendee lead handling for cal-webhook, split out so it can be tested.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { pickLanguage } from '../_shared/emailI18n.ts';
import { buildNewsletterConfirmEmail } from '../_shared/emailTemplates.ts';
import { confirmUrl, startNewsletterConfirmation } from '../_shared/newsletterConsent.ts';

/**
 * Saves the booker as a lead. `subscribed_to_newsletter` is never written here: a new lead gets the
 * default (false) and an existing consent is never downgraded on a rebooking. A ticked newsletter
 * box only starts a pending request, confirmed by email, and only when no consent applies yet.
 * Returns true when the lead was saved.
 */
export async function saveAttendeeLead(
  supabase: SupabaseClient,
  campaignId: string,
  attendee: { email: string; name: string | null; language?: string },
  newsletter: boolean,
): Promise<boolean> {
  const { email, name } = attendee;
  const { data: profile } = await supabase
    .from('profiles')
    .select('id, preferred_language')
    .eq('email', email)
    .maybeSingle();

  const { data: existing } = await supabase
    .from('campaign_leads')
    .select('id, subscribed_to_newsletter')
    .eq('campaign_id', campaignId)
    .eq('email', email)
    .maybeSingle();

  let leadId: string | null = existing?.id ?? null;
  let error: unknown = null;
  if (existing) {
    ({ error } = await supabase.from('campaign_leads').update({
      name: name ?? undefined,
      user_id: profile?.id ?? undefined,
    }).eq('id', existing.id));
  } else {
    const res = await supabase.from('campaign_leads').insert({
      campaign_id: campaignId,
      email,
      name,
      user_id: profile?.id ?? null,
    }).select('id').single();
    error = res.error;
    leadId = res.data?.id ?? null;
  }
  if (error || !leadId) {
    console.error('[cal-webhook] lead error:', error);
    return false;
  }

  if (newsletter && !existing?.subscribed_to_newsletter) {
    const token = await startNewsletterConfirmation(supabase, leadId);
    if (token) {
      try {
        const cfg = await getSiteConfig();
        const mail = buildNewsletterConfirmEmail({
          lang: pickLanguage({ preferred: profile?.preferred_language ?? attendee.language, siteDefault: cfg.defaultLanguage }),
          site: cfg,
          name,
          confirmUrl: confirmUrl(cfg.siteUrl, token),
        });
        const res = await sendMail({ from: cfg.from, to: email, subject: mail.subject, html: mail.html });
        if (!res.ok) console.error('[cal-webhook] could not send the confirmation email:', res.status, res.bodyText);
      } catch (mailErr) {
        // The booking and the lead are saved; a rebooking sends a new link once this one has expired.
        console.error('[cal-webhook] could not send the confirmation email:', mailErr);
      }
    }
  }
  return true;
}
