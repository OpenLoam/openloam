import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { SiteConfig } from './config.ts';
import { insertSentEmail, type SentEmailClient } from './sentEmailLog.ts';
import { countBatch, sendBatch } from './mail.ts';
import { ACTIVE_ENROLLMENT_STATUSES } from './enrollmentStatus.ts';
import { filterByCategory, type PrefsDb } from './marketingConsent.ts';
import { buildFooter } from './emailFooter.ts';
import { emailLang } from './emailI18n.ts';
import { buildPersonalizer, mailVersions, type PersonalizeDb } from './emailPersonalize.ts';

/** A manual mailing (Admin → Email), sent at once by send-email or later by send-scheduled-emails. */
export interface Mailing {
  subject: string;
  html: string;
  subjectEn?: unknown;
  htmlEn?: unknown;
  /** Versions in further languages: `{ es: { subject, html } }`. */
  translations?: unknown;
  recipientType?: string;
  courseId?: string | null;
  campaignId?: string | null;
  fromName?: string | null;
  fromEmail?: string | null;
  emailType?: string | null;
}
export interface MailingResult { succeeded: number; failed: number; total: number; mailError: string | null; error?: string; code?: string }

/** No line breaks and a plausible address: it ends up in the mail's From header. */
export function validFromEmail(fromEmail: string): boolean {
  return !/[\r\n]/.test(fromEmail) && /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(fromEmail.trim());
}

/** Works out the recipients and their consent, sends, and logs in sent_emails. `supabase` is a service_role client. */
export async function sendMailing(supabase: SupabaseClient, cfg: SiteConfig, mailing: Mailing): Promise<MailingResult> {
  const { subject, html, recipientType, courseId, campaignId, fromName, fromEmail, emailType, subjectEn, htmlEn } = mailing;

  // Fetch the recipients' id, email and unsubscribe_token
  let recipients: { id: string; email: string; unsubscribe_token: string }[] = [];
  // Ids that come from campaign_leads (not accounts); the consent is subscribed_to_newsletter.
  const leadIds = new Set<string>();
  // The footer follows the course's language for course sends; other sends are in Swedish where installed
  let footerLang = emailLang(null);

  if (recipientType === 'course' && courseId) {
    const { data: course } = await supabase.from('courses').select('language').eq('id', courseId).single();
    footerLang = emailLang(course?.language);
    // Participants in a specific course via enrollments → profiles
    const { data: enrollments } = await supabase
      .from('enrollments')
      .select('user_id')
      .eq('course_id', courseId)
      .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]); // only free/paid get course sends
    const userIds = (enrollments ?? []).map((e: { user_id: string }) => e.user_id);
    if (userIds.length > 0) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, email, unsubscribe_token')
        .in('id', userIds);
      recipients = (profiles ?? [])
        .map((p: { id: string; email: string; unsubscribe_token: string }) => ({
          id: p.id, email: p.email, unsubscribe_token: p.unsubscribe_token,
        }))
        .filter((r: { email: string }) => r.email);
    }
  } else if (recipientType === 'campaign_leads') {
    // Leads from a campaign — filter out the unsubscribed
    const query = supabase
      .from('campaign_leads')
      .select('id, email, unsubscribe_token')
      .eq('subscribed_to_newsletter', true);
    if (campaignId) query.eq('campaign_id', campaignId);
    const { data: leads } = await query;
    for (const l of leads ?? []) leadIds.add((l as { id: string }).id);
    recipients = (leads ?? [])
      .filter((l: { email: string }) => l.email)
      .map((l: { id: string; email: string; unsubscribe_token: string }) => ({
        id: l.id, email: l.email, unsubscribe_token: l.unsubscribe_token ?? '',
      }));
  } else if (recipientType === 'all_including_leads') {
    // All registered users + leads (deduplicated on email)
    const [{ data: profiles }, { data: leads }] = await Promise.all([
      supabase.from('profiles').select('id, email, unsubscribe_token'),
      supabase.from('campaign_leads')
        .select('id, email, unsubscribe_token')
        .eq('subscribed_to_newsletter', true),
    ]);
    const seen = new Set<string>();
    const merged: typeof recipients = [];
    for (const p of profiles ?? []) {
      if (p.email && !seen.has(p.email.toLowerCase())) {
        seen.add(p.email.toLowerCase());
        merged.push({ id: p.id, email: p.email, unsubscribe_token: p.unsubscribe_token ?? '' });
      }
    }
    for (const l of leads ?? []) {
      if (l.email && !seen.has(l.email.toLowerCase())) {
        seen.add(l.email.toLowerCase());
        merged.push({ id: l.id, email: l.email, unsubscribe_token: l.unsubscribe_token ?? '' });
        leadIds.add(l.id);
      }
    }
    recipients = merged;
  } else {
    // All registered users
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, email, unsubscribe_token');
    recipients = (profiles ?? [])
      .map((p: { id: string; email: string; unsubscribe_token: string }) => ({
        id: p.id, email: p.email, unsubscribe_token: p.unsubscribe_token,
      }))
      .filter((r: { email: string }) => r.email);
  }

  if (recipients.length === 0) {
    return { succeeded: 0, failed: 0, total: 0, mailError: null, error: 'Inga mottagare hittades', code: 'no_recipients' };
  }

  // Consent per category: kursinfo goes to everyone; nyheter, marknadsforing and nykurser
  // require an explicit yes in email_preferences; kursaktiviteter goes to everyone except those who said no.
  // Leads (campaign_leads) are already filtered on subscribed_to_newsletter, their consent.
  const category = emailType ?? 'nyheter';
  const leadRecipients = recipients.filter(r => leadIds.has(r.id));
  const accountRecipients = recipients.filter(r => !leadIds.has(r.id));
  recipients = [
    ...await filterByCategory(supabase as unknown as PrefsDb, category, accountRecipients, r => r.id),
    ...leadRecipients,
  ];

  if (recipients.length === 0) {
    return { succeeded: 0, failed: 0, total: 0, mailError: null, error: 'Alla mottagare har valt bort denna mejltyp', code: 'all_opted_out' };
  }

  const senderName = fromName?.trim() || cfg.senderName;
  const senderEmail = fromEmail?.trim() || cfg.senderEmail;
  const fromAddress = `${senderName} <${senderEmail}>`;
  const canUnsub = category !== 'kursinfo';

  // Placeholders ({{name}} ...) and the optional English version, per recipient.
  // Returns subject and html unchanged when neither is used.
  const versions = mailVersions(mailing.translations);
  const personalize = await buildPersonalizer(supabase as unknown as PersonalizeDb, {
    subject,
    html,
    subjectEn: typeof subjectEn === 'string' ? subjectEn : '',
    htmlEn: typeof htmlEn === 'string' ? htmlEn : '',
    versions,
    recipients: recipients.map(r => ({ id: r.id, isLead: leadIds.has(r.id) })),
    courseId: recipientType === 'course' ? courseId : null,
    defaultLang: footerLang,
    siteName: cfg.siteName,
    siteUrl: cfg.siteUrl,
    discordInviteUrl: cfg.discordInviteUrl,
  });

  // Send in batches of 50 (the provider's batch API)
  const BATCH_SIZE = 50;
  let succeeded = 0;
  let failed = 0;
  let lastMailError: string | null = null;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);


    const batchPayload = batch.map((r) => {
      const personal = personalize(r.id);
      const footer = buildFooter(r.unsubscribe_token ?? '', category, senderName, cfg.siteUrl, cfg.siteDomain, cfg.contactEmail, personal.lang);
      const unsubUrl = cfg.siteUrl + '/avregistrering?token=' + encodeURIComponent(r.unsubscribe_token ?? '') + '&category=' + encodeURIComponent(category);

      return {
        from: fromAddress,
        to: r.email,
        subject: personal.subject,
        html: personal.html + footer,
        ...(canUnsub && r.unsubscribe_token ? {
          headers: {
            'List-Unsubscribe': `<${unsubUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        } : {}),
      };
    });

    let counted: ReturnType<typeof countBatch>;
    let httpStatus: number | null = null;
    try {
      const response = await sendBatch(batchPayload);
      httpStatus = response.status;
      counted = countBatch(response, batch.length);
    } catch (e) {
      // The connection broke: count the batch as failed, but keep the result of the others.
      console.error('Batch interrupted:', e);
      counted = { succeeded: 0, failed: batch.length, error: 'The connection to the mail service was lost. Some of these may have arrived.' };
    }
    succeeded += counted.succeeded;
    failed += counted.failed;
    if (counted.failed > 0) {
      console.error('Batch failures:', counted.failed, 'HTTP', httpStatus, counted.error);
      lastMailError ??= counted.error;
    }
  }

  // Save in the sent_emails table (ignore errors if the table does not exist yet)
  try {
    const { error: logErr } = await insertSentEmail(supabase as unknown as SentEmailClient, {
      subject,
      html,
      from_name: senderName,
      from_email: senderEmail,
      recipient_type: recipientType ?? 'all',
      course_id: courseId || null,
      recipient_count: recipients.length,
      succeeded,
      failed,
      email_type: category,
      // Raw templates (placeholders unreplaced), like subject/html; null when no English version was sent.
      subject_en: typeof htmlEn === 'string' && htmlEn.trim() ? (typeof subjectEn === 'string' && subjectEn.trim() ? subjectEn : null) : null,
      html_en: typeof htmlEn === 'string' && htmlEn.trim() ? htmlEn : null,
      ...(Object.keys(versions).length ? { translations: versions } : {}),
    }, 'manual');
    if (logErr) console.warn('Could not save to sent_emails:', logErr);
  } catch (dbErr) {
    console.warn('Could not save to sent_emails:', dbErr);
  }

  return { succeeded, failed, total: recipients.length, mailError: lastMailError };
}
