import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { SiteConfig } from './config.ts';
import { loadPreferredLanguages, pickLanguage } from './emailI18n.ts';
import { buildPersonalizer, mailVersions, type PersonalizeDb } from './emailPersonalize.ts';
import { buildCampaignFooter } from './emailTemplates.ts';
import { ACTIVE_ENROLLMENT_STATUSES } from './enrollmentStatus.ts';
import { countBatch, sendBatch } from './mail.ts';
import { filterByCategory, loadOptedIn, loadOptedOut, type PrefsDb } from './marketingConsent.ts';
import { insertSentEmail, type SentEmailClient } from './sentEmailLog.ts';

// Accounts are unsubscribed from 'nyheter' (email_preferences). Leads are unsubscribed from
// 'marknadsforing' ⇒ unsubscribe sets campaign_leads.campaign_unsubscribed_at.
type UnsubCategory = 'nyheter' | 'marknadsforing';
function unsubscribeUrl(siteUrl: string, token: string, category: UnsubCategory): string {
  return siteUrl + '/avregistrering?token=' + encodeURIComponent(token) + '&category=' + category;
}

export interface CampaignEmailRow {
  id: string;
  campaign_id: string;
  subject: string;
  subject_en: string | null;
  html_body: string;
  html_body_en: string | null;
  /** Further languages: `{ de: { subject, html_body } }`. Missing before migration 20261223250000. */
  translations?: Record<string, { subject?: string; html_body?: string }> | null;
  recipient_type: string;
  purpose: string;
}

/**
 * Sends one campaign email that the caller has already reserved (status 'sending') and stores the outcome.
 * Used by send-campaign-email (at once) and send-scheduled-emails (at its time). `supabase` is a service_role client.
 */
export async function sendCampaignEmail(supabase: SupabaseClient, cfg: SiteConfig, campaignEmail: CampaignEmailRow): Promise<{ succeeded: number; failed: number; total: number }> {
  const finish = async (status: 'sent' | 'failed', sentEmailId: string | null) => {
    await supabase.from('campaign_emails').update({ status, sent_email_id: sentEmailId }).eq('id', campaignEmail.id);
  };

  // Fetch recipients based on recipient_type.
  // 'info' = practical info about the campaign one has registered for: only the campaign's leads, no
  // marketing consent required. Everything else is marketing and requires an explicit yes:
  // accounts a row in email_preferences (marknadsforing, or nyheter for 'newsletter'),
  // leads subscribed_to_newsletter = true (the box is unchecked from the start).
  const isInfo = campaignEmail.purpose === 'info' && campaignEmail.recipient_type === 'campaign_leads';
  // leadId is set for leads without an account; their name is read from campaign_leads.
  let recipients: { id: string; email: string; unsubscribe_token: string; unsub_category?: UnsubCategory; leadId?: string }[] = [];
  const campaignId = campaignEmail.campaign_id;
  type ProfileRow = { id: string; email: string | null; unsubscribe_token: string | null };
  // Accounts that got a marketing campaign: only those who said yes to marketing.
  const marketingProfiles = async (ids: string[] | null): Promise<typeof recipients> => {
    const q = supabase.from('profiles').select('id, email, unsubscribe_token');
    const { data } = ids ? await q.in('id', ids) : await q;
    const rows = ((data ?? []) as ProfileRow[]).filter(p => p.email);
    const consenting = await filterByCategory(supabase as unknown as PrefsDb, 'marknadsforing', rows, p => p.id);
    return consenting.map(p => ({ id: p.id, email: p.email as string, unsubscribe_token: p.unsubscribe_token ?? '', unsub_category: 'marknadsforing' as const }));
  };

  if (campaignEmail.recipient_type === 'all') {
    recipients = await marketingProfiles(null);
  } else if (campaignEmail.recipient_type === 'newsletter') {
    const ids = [...await loadOptedIn(supabase as unknown as PrefsDb, 'nyheter')];
    if (ids.length > 0) {
      const { data } = await supabase.from('profiles').select('id, email, unsubscribe_token').in('id', ids);
      recipients = ((data ?? []) as ProfileRow[]).filter(p => p.email)
        .map(p => ({ id: p.id, email: p.email as string, unsubscribe_token: p.unsubscribe_token ?? '', unsub_category: 'nyheter' as const }));
    }
  } else if (campaignEmail.recipient_type === 'course_students') {
    // Fetch course items for the campaign
    const { data: items } = await supabase
      .from('campaign_items')
      .select('item_id')
      .eq('campaign_id', campaignId)
      .eq('item_type', 'course');
    const courseIds = (items ?? []).map((i: { item_id: string }) => i.item_id);
    if (courseIds.length > 0) {
      const { data: enr } = await supabase.from('enrollments').select('user_id').in('course_id', courseIds).in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]); // only free/paid
      const ids = [...new Set<string>((enr ?? []).map((e: { user_id: string }) => e.user_id))];
      if (ids.length > 0) recipients = await marketingProfiles(ids);
    }
  } else if (campaignEmail.recipient_type === 'service_buyers') {
    const { data: items } = await supabase
      .from('campaign_items')
      .select('item_id')
      .eq('campaign_id', campaignId)
      .eq('item_type', 'service');
    const serviceIds = (items ?? []).map((i: { item_id: string }) => i.item_id);
    if (serviceIds.length > 0) {
      const { data: pmts } = await supabase
        .from('payments')
        .select('user_id')
        .in('service_id', serviceIds)
        .eq('status', 'paid');
      const ids = [...new Set<string>((pmts ?? []).map((p: { user_id: string }) => p.user_id).filter(Boolean))];
      if (ids.length > 0) recipients = await marketingProfiles(ids);
    }
  } else if (campaignEmail.recipient_type === 'campaign_leads') {
    // Those unsubscribed from campaign mail are always skipped. Marketing also requires
    // consent (subscribed_to_newsletter); practical info goes to everyone registered.
    let leadsQuery = supabase
      .from('campaign_leads')
      .select('id, email, user_id, unsubscribe_token')
      .eq('campaign_id', campaignId)
      .is('campaign_unsubscribed_at', null);
    if (!isInfo) leadsQuery = leadsQuery.eq('subscribed_to_newsletter', true);
    const { data: leads, error: leadsErr } = await leadsQuery;
    if (leadsErr) throw new Error('Kunde inte hämta leads: ' + leadsErr.message);

    // Leads with an account who opted out of marketing in the profile are skipped for marketing.
    const marketingOptOutSet = isInfo ? new Set<string>() : await loadOptedOut(supabase as unknown as PrefsDb, 'marknadsforing');

    for (const lead of leads ?? []) {
      if (!lead.email || (lead.user_id && marketingOptOutSet.has(lead.user_id))) continue;
      recipients.push({
        id: lead.user_id ?? lead.email,
        email: lead.email,
        unsubscribe_token: lead.unsubscribe_token ?? '',
        unsub_category: 'marknadsforing',
        ...(lead.user_id ? {} : { leadId: lead.id }),
      });
    }
  }

  // Accounts that unsubscribed from news are skipped for marketing (as before).
  if (!isInfo) {
    const optedOutSet = await loadOptedOut(supabase as unknown as PrefsDb, 'nyheter');
    recipients = recipients.filter(r => !optedOutSet.has(r.id));
  }

  if (recipients.length === 0) {
    await finish('sent', null);
    return { succeeded: 0, failed: 0, total: 0 };
  }

  // Placeholders and the versions in other languages.
  const subjectEn = campaignEmail.subject_en ?? '';
  const htmlEn = campaignEmail.html_body_en ?? '';
  const versions = mailVersions(Object.fromEntries(Object.entries(campaignEmail.translations ?? {})
    .map(([lang, v]) => [lang, { subject: v?.subject, html: v?.html_body }])));
  const personalize = await buildPersonalizer(supabase as unknown as PersonalizeDb, {
    subject: campaignEmail.subject,
    html: campaignEmail.html_body,
    subjectEn,
    htmlEn,
    versions,
    recipients: recipients.map(r => ({ id: r.leadId ?? r.id, isLead: !!r.leadId })),
    defaultLang: cfg.defaultLanguage,
    siteName: cfg.siteName,
    siteUrl: cfg.siteUrl,
    discordInviteUrl: cfg.discordInviteUrl,
  });

  // Footer language per recipient (the profile, otherwise the site's default language).
  // Error ⇒ default language, never a stop.
  const langs = await loadPreferredLanguages(supabase, recipients.map(r => r.id));

  // Send in batches of 50
  const BATCH_SIZE = 50;
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    const batchPayload = batch.map(r => {
      const category = r.unsub_category ?? 'nyheter';
      const footer = buildCampaignFooter({
        lang: pickLanguage({ preferred: langs.get(r.id), siteDefault: cfg.defaultLanguage }),
        token: r.unsubscribe_token ?? '', category, site: cfg,
      });
      const personal = personalize(r.leadId ?? r.id);
      const unsubUrl = unsubscribeUrl(cfg.siteUrl, r.unsubscribe_token ?? '', category);
      return {
        from: cfg.from,
        to: r.email,
        subject: personal.subject,
        html: personal.html + footer,
        ...(r.unsubscribe_token ? {
          headers: {
            'List-Unsubscribe': `<${unsubUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        } : {}),
      };
    });

    let counted: ReturnType<typeof countBatch>;
    try {
      counted = countBatch(await sendBatch(batchPayload), batch.length);
    } catch (e) {
      // The connection broke: count the batch as failed, but keep the result of the others.
      console.error('Batch interrupted:', e);
      counted = { succeeded: 0, failed: batch.length, error: 'connection lost' };
    }
    succeeded += counted.succeeded;
    failed += counted.failed;
    if (counted.failed > 0) console.error('Batch failures:', counted.failed, counted.error);
  }

  // Log in sent_emails
  let sentEmailId: string | null = null;
  try {
    const { data: se } = await insertSentEmail(supabase as unknown as SentEmailClient, {
      subject: campaignEmail.subject,
      html: campaignEmail.html_body,
      from_name: cfg.senderName,
      from_email: cfg.senderEmail,
      recipient_type: campaignEmail.recipient_type,
      recipient_count: recipients.length,
      succeeded,
      failed,
      email_type: 'nyheter',
      subject_en: htmlEn.trim() ? subjectEn || null : null,
      html_en: htmlEn.trim() ? htmlEn : null,
      ...(Object.keys(versions).length ? { translations: versions } : {}),
    }, 'campaign', { returnId: true });
    sentEmailId = se?.id ?? null;
  } catch (_) { /* ignore */ }

  await finish(failed > 0 && succeeded === 0 ? 'failed' : 'sent', sentEmailId);
  return { succeeded, failed, total: recipients.length };
}
