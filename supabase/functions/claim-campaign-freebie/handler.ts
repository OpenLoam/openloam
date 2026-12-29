import { localized } from '../_shared/contentTranslations.ts';
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { pickLanguage } from '../_shared/emailI18n.ts';
import { buildFreebieCourseEmail, buildFreebiePdfEmail } from '../_shared/emailTemplates.ts';
import { clientIp, verifyTurnstile } from '../_shared/turnstile.ts';
import { confirmUrl, startNewsletterConfirmation } from '../_shared/newsletterConsent.ts';
import { siteUrlFor } from '../_shared/sitePaths.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const emailRegex = /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/;

/** At most this many calls per IP and hour. */
export const CLAIMS_PER_IP_PER_HOUR = 5;
/** At most this many mails per address and campaign in 24 hours: anyone can write someone else's address. */
export const MAILS_PER_ADDRESS_PER_DAY = 3;

async function hmacHex(key: string, value: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Counts the call and says whether the IP address has passed the limit. Only an HMAC of the address is saved
 * (the key is the service role key, so the address cannot be computed from the table). Errors, e.g. that
 * the table is missing, are logged and let through: the limit is a protection, not a prerequisite.
 */
export async function overRateLimit(supabase: SupabaseClient, ip: string | null): Promise<boolean> {
  if (!ip) return false;
  return (await countAttempt(supabase, ip, 3600_000) ?? 0) > CLAIMS_PER_IP_PER_HOUR;
}

/** Saves one attempt for `key` and gives the number within `windowMs`, this one included. Null = could not be counted. */
async function countAttempt(supabase: SupabaseClient, key: string, windowMs: number): Promise<number | null> {
  try {
    const ipHash = await hmacHex(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? 'freebie', key);
    const { error: insErr } = await supabase.from('freebie_claim_attempts').insert({ ip_hash: ipHash });
    if (insErr) throw insErr;
    const since = new Date(Date.now() - windowMs).toISOString();
    const { count, error: cntErr } = await supabase
      .from('freebie_claim_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('ip_hash', ipHash)
      .gte('created_at', since);
    if (cntErr) throw cntErr;
    return count ?? 0;
  } catch (err) {
    console.error('[freebie] the limit could not be checked:', err);
    return null;
  }
}

/** Outcome of the freebie course enrollment; saved in `campaign_leads.freebie_enrollment_status`. */
export type FreebieEnrollmentStatus =
  | 'enrolled'
  | 'already_enrolled'
  | 'no_account'
  | 'cohort_full'
  | 'no_cohort'
  | 'failed';

const RPC_RESULTS: readonly FreebieEnrollmentStatus[] = ['enrolled', 'already_enrolled', 'cohort_full', 'no_cohort'];

/** Outcomes where the person got no course seat despite an account: the mail says so. */
export function isSeatMissing(status: FreebieEnrollmentStatus | null): boolean {
  return status === 'cohort_full' || status === 'no_cohort' || status === 'failed';
}

/**
 * Enrolls in a cohort with a seat left via the RPC `enroll_campaign_freebie` (service_role):
 * the default cohort first, then open cohorts after the start date. The seat is counted and taken in
 * the database under a lock on the cohort row, so the rule also holds for simultaneous registrations.
 * An existing enrollment is never changed. Errors give `failed` (logged), never a thrown error.
 */
export async function enrollFreebie(
  supabase: SupabaseClient,
  userId: string,
  courseId: string,
): Promise<FreebieEnrollmentStatus> {
  const { data, error } = await supabase.rpc('enroll_campaign_freebie', { p_user: userId, p_course: courseId });
  if (error) {
    console.error('[freebie] the enrollment failed:', error);
    return 'failed';
  }
  const row = Array.isArray(data) ? data[0] : data;
  const result = (row as { result?: unknown } | null)?.result;
  if (typeof result === 'string' && (RPC_RESULTS as readonly string[]).includes(result)) {
    if (result === 'cohort_full') console.error('[freebie] all cohorts are full, no enrollment:', courseId);
    if (result === 'no_cohort') console.error('[freebie] the course has no default cohort and no open one, no enrollment:', courseId);
    return result as FreebieEnrollmentStatus;
  }
  console.error('[freebie] unexpected answer from enroll_campaign_freebie:', data);
  return 'failed';
}

export async function handleClaimFreebie(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: corsHeaders });


  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  try {
    // `language` (optional, sv/en): the language the registration was made in, used for leads without an account.
    // `subscribed_to_newsletter`: only an explicit true is a request; missing ⇒ no.
    // The request is only pending until the confirmation link in the mail has been clicked (double opt-in).
    // `captcha_token`: Turnstile token from the form (required when TURNSTILE_SECRET_KEY is set).
    const body = await req.json();
    const { campaign_id, email, name, language } = body;
    const newsletterRequested = body.subscribed_to_newsletter === true;

    // Validation
    if (!campaign_id || !email) {
      return new Response(JSON.stringify({ error: 'campaign_id och email krävs', code: 'bad_request' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (/[\r\n]/.test(email) || !emailRegex.test(email.trim())) {
      return new Response(JSON.stringify({ error: 'Ogiltig e-postadress', code: 'invalid_email' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Abuse protection: CAPTCHA and a limit per IP, before anything that writes or sends mail.
    const ip = clientIp(req);
    if (await verifyTurnstile(body.captcha_token, ip) === 'failed') {
      return new Response(JSON.stringify({ error: 'captcha_failed' }), {
        status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (await overRateLimit(supabase, ip)) {
      return new Response(JSON.stringify({ error: 'rate_limited' }), {
        status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Fetch the campaign and check that it is active and has a freebie
    const { data: campaign, error: campErr } = await supabase
      .from('campaigns')
      .select('*') // `*`: `translations` only exists after migration 20261223250000
      .eq('id', campaign_id)
      .single();

    if (campErr || !campaign) {
      return new Response(JSON.stringify({ error: 'Kampanjen hittades inte', code: 'campaign_not_found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (campaign.status !== 'active') {
      return new Response(JSON.stringify({ error: 'Kampanjen är inte aktiv', code: 'campaign_not_active' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!campaign.freebie_type) {
      return new Response(JSON.stringify({ error: 'Kampanjen har ingen freebie', code: 'campaign_no_freebie' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check whether the lead already exists
    const { data: existing } = await supabase
      .from('campaign_leads')
      .select('id, freebie_delivered, subscribed_to_newsletter')
      .eq('campaign_id', campaign_id)
      .eq('email', cleanEmail)
      .maybeSingle();

    // The same answer whoever has signed up before, has an account or got a seat in the course: the form is
    // open, and anyone can write someone else's address. What happened is in the mail and in Campaigns → Results.
    const received = () => new Response(JSON.stringify({ success: true }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

    // Someone who has had the mail gets it once more. If the limit can't be checked, only a first mail is sent.
    const repeated = existing?.freebie_delivered === true;
    const mails = await countAttempt(supabase, `mail:${campaign_id}:${cleanEmail}`, 24 * 3600_000);
    if (mails === null ? repeated : mails > MAILS_PER_ADDRESS_PER_DAY) return received();

    // Find any existing account
    const { data: profile } = await supabase
      .from('profiles')
      .select('id, email, unsubscribe_token, preferred_language')
      .eq('email', cleanEmail)
      .maybeSingle();

    const isCourseFreebie = campaign.freebie_type === 'course' && !!campaign.freebie_course_id;

    // Upsert lead — fetch back id and unsubscribe_token
    // A lead that has had its mail is left as it is.
    const leads = supabase.from('campaign_leads');
    const { data: lead, error: leadErr } = await (repeated
      ? leads.select('id, unsubscribe_token').eq('id', existing!.id).single()
      : leads.upsert({
        campaign_id,
        email: cleanEmail,
        name: name?.trim() || null,
        user_id: profile?.id ?? null,
        // subscribed_to_newsletter is deliberately not written here: a new lead gets the column
        // default (false) and an existing consent is never downgraded.
        freebie_delivered: false,
        // Course freebie without an account: no enrollment possible yet. Other outcomes are set below.
        freebie_enrollment_status: isCourseFreebie && !profile?.id ? 'no_account' : null,
      }, { onConflict: 'campaign_id,email' })
      .select('id, unsubscribe_token')
      .single());

    if (leadErr) {
      console.error('Lead upsert error:', leadErr);
      return new Response(JSON.stringify({ error: 'Kunde inte spara lead', code: 'signup_failed' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Course freebie and account: enroll in a cohort with a seat left. The outcome is saved on
    // the lead so that the admin sees why an enrollment did not happen. Errors do not stop the lead/mail.
    let enrollment: FreebieEnrollmentStatus | null = isCourseFreebie && !profile?.id ? 'no_account' : null;
    if (isCourseFreebie && profile?.id) {
      enrollment = await enrollFreebie(supabase, profile.id, campaign.freebie_course_id);
      // The first outcome stays when a repeated claim only finds the enrollment it led to.
      const { error: statusErr } = repeated && enrollment === 'already_enrolled' ? { error: null } : await supabase
        .from('campaign_leads')
        .update({ freebie_enrollment_status: enrollment })
        .eq('id', lead.id);
      if (statusErr) console.error('[freebie] could not save the enrolment outcome on the lead:', statusErr);
    }
    const seatMissing = isSeatMissing(enrollment);

    // The box "newsletter and offers": the consent is only pending until the person has
    // confirmed via the link in the mail. A consent that already applies is never touched, and a no never touches
    // existing choices. The account's opt-in is written by confirm-newsletter, not here.
    let confirmToken: string | null = null;
    if (newsletterRequested && !existing?.subscribed_to_newsletter) {
      confirmToken = await startNewsletterConfirmation(supabase, lead.id);
    }

    // Config is fetched only here: a missing SITE_URL may only stop the mail, never
    // the saving of the lead/enrollment above. The admin sees freebie_delivered=false.
    let cfg: Awaited<ReturnType<typeof getSiteConfig>>;
    try {
      cfg = await getSiteConfig();
    } catch (cfgErr) {
      console.error('[freebie] configuration missing, no mail sent:', cfgErr);
      return received();
    }

    // The recipient's language: the account's preferred_language, otherwise the language the registration was made in,
    // otherwise the site's default language.
    const lang = pickLanguage({
      preferred: profile?.preferred_language ?? language,
      siteDefault: cfg.defaultLanguage,
    });
    const freebieTitle = localized(campaign, 'freebie_title', lang) || campaign.name;

    // Build the email content
    let freebieHtml = '';
    let freebieSubject = '';

    if (campaign.freebie_type === 'pdf' && campaign.freebie_file_url) {
      // Generate a signed URL (7 days) if it is a Supabase Storage URL
      let downloadUrl = campaign.freebie_file_url;
      const storageMatch = campaign.freebie_file_url.match(/\/storage\/v1\/object\/(.+)/);
      if (storageMatch) {
        const path = storageMatch[1].replace(/^public\//, '');
        const bucket = path.split('/')[0];
        const filePath = path.split('/').slice(1).join('/');
        const { data: signed } = await supabase.storage
          .from(bucket)
          .createSignedUrl(filePath, 60 * 60 * 24 * 7); // 7 days
        if (signed?.signedUrl) downloadUrl = signed.signedUrl;
      }

      const mail = buildFreebiePdfEmail({
        lang, site: cfg, name, title: freebieTitle,
        downloadUrl, unsubToken: lead.unsubscribe_token,
        confirmUrl: confirmToken ? confirmUrl(cfg.siteUrl, confirmToken) : undefined,
      });
      freebieSubject = mail.subject;
      freebieHtml = mail.html;
    } else if (campaign.freebie_type === 'course' && campaign.freebie_course_id) {
      // Fetch course info
      const { data: course } = await supabase
        .from('courses')
        .select('title, slug')
        .eq('id', campaign.freebie_course_id)
        .single();

      const mail = buildFreebieCourseEmail({
        lang, site: cfg, name,
        courseTitle: course?.title ?? freebieTitle,
        courseUrl: course?.slug ? siteUrlFor(cfg.siteUrl, 'courses', lang, course.slug) : siteUrlFor(cfg.siteUrl, 'courses', lang),
        signupUrl: cfg.siteUrl + '/signup',
        hasAccount: !!profile?.id,
        seatMissing,
        unsubToken: lead.unsubscribe_token,
        confirmUrl: confirmToken ? confirmUrl(cfg.siteUrl, confirmToken) : undefined,
      });
      freebieSubject = mail.subject;
      freebieHtml = mail.html;
    }

    // Send mail
    if (freebieSubject && freebieHtml) {
      const res = await sendMail({
        from: cfg.from,
        to: cleanEmail,
        subject: freebieSubject,
        html: freebieHtml,
      });

      if (res.ok) {
        await supabase.from('campaign_leads').update({ freebie_delivered: true }).eq('id', lead.id);
      } else {
        const errText = res.bodyText;
        console.error('Resend error:', res.status, errText);
        // The lead is already saved. The admin sees freebie_delivered=false in the list.
      }
    }

    return received();
  } catch (err) {
    console.error('claim-campaign-freebie error:', err);
    return new Response(JSON.stringify({ error: String(err), code: 'internal_error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}
