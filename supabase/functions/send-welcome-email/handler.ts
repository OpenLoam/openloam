import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { insertSentEmail, type SentEmailClient } from '../_shared/sentEmailLog.ts';
import { mailConfigured, sendMail } from '../_shared/mail.ts';
import { notConfigured } from '../_shared/integration.ts';
import { buildWelcomeEmail } from '../_shared/welcomeEmail.ts';
import { ACTIVE_ENROLLMENT_STATUSES } from '../_shared/enrollmentStatus.ts';
import { claimWelcomeEmail, isFresh, releaseClaim } from '../_shared/mailClaim.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** The mail has already been sent: a quiet success, the participant has nothing to do. */
const alreadySent = () => new Response(JSON.stringify({ ok: true, alreadySent: true }),
  { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

export async function handleWelcomeEmail(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  // ── Authentication: verify the user's JWT ──
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Inte autentiserad.', code: 'unauthorized' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  const jwt = authHeader.replace('Bearer ', '');

  // Use the service-role client with getUser(jwt) – the recommended pattern in Edge Functions
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const cfg = await getSiteConfig();
  const { data: { user }, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !user) {
    return new Response(JSON.stringify({ error: 'Ogiltig session.', code: 'session_expired' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  try {
    if (!mailConfigured()) return notConfigured('mail', corsHeaders);

    const { courseId } = await req.json();
    if (!courseId) {
      return new Response(JSON.stringify({ error: 'courseId krävs.', code: 'bad_request' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // Only for the caller's own active enrolment. The cohort comes from there, not from the call.
    const { data: enrollment, error: enrollmentErr } = await supabase.from('enrollments')
      .select('id, cohort_id, enrolled_at')
      .eq('user_id', user.id)
      .eq('course_id', courseId)
      .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES])
      .maybeSingle();
    if (enrollmentErr) throw new Error(enrollmentErr.message);
    if (!enrollment) {
      return new Response(JSON.stringify({ error: 'not_enrolled' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // Fetch course, profile and cohort in parallel
    const [courseRes, profileRes, cohortRes, dripRes] = await Promise.all([
      supabase.from('courses').select('title, slug, description, language').eq('id', courseId).single(),
      supabase.from('profiles').select('name, email, unsubscribe_token').eq('id', user.id).single(),
      supabase.from('cohorts').select('name, start_date, self_paced, drip_base').eq('id', enrollment.cohort_id).maybeSingle(),
      supabase.from('modules').select('id').eq('course_id', courseId)
        .or('available_after_days.not.is.null,available_from.not.is.null').limit(1),
    ]);

    const course = courseRes.data;
    const profile = profileRes.data;
    if (!course || !profile?.email) {
      return new Response(JSON.stringify({ error: 'Kurs eller profil hittades inte.', code: 'course_not_found' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    const cohort = cohortRes.data as { name: string; start_date: string | null; self_paced: boolean | null; drip_base: string | null } | null;
    // The mail follows the course's language (courses.language). The template is shared with enroll-participants.
    const { subject, html, unsubUrl } = buildWelcomeEmail({
      cfg,
      course,
      name: profile.name,
      unsubscribeToken: profile.unsubscribe_token,
      cohort,
      variant: 'signup',
      stepwise: (dripRes.data?.length ?? 0) > 0,
    });

    // Once per enrolment. Claimed last, so that nothing but the send itself can fail afterwards.
    const claim = await claimWelcomeEmail(supabase, enrollment.id);
    if (claim === 'already_sent' || (claim === 'unavailable' && !isFresh(enrollment.enrolled_at))) return alreadySent();

    // Send
    const res = await sendMail({
      from: cfg.from,
      to: profile.email,
      subject,
      html,
      headers: {
        'List-Unsubscribe': `<${unsubUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }).catch((e) => ({ ok: false, bodyText: String(e) }));

    if (!res.ok) {
      if (claim === 'claimed') await releaseClaim(supabase, 'welcome', enrollment.id);
      const errText = res.bodyText;
      console.error('Mail error:', errText);
      return new Response(JSON.stringify({ error: 'E-post kunde inte skickas.', code: 'mail_failed', detail: errText }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // Logga i sent_emails
    try {
      const { error: logErr } = await insertSentEmail(supabase as unknown as SentEmailClient, {
        subject,
        html,
        from_name: cfg.senderName,
        from_email: cfg.senderEmail,
        recipient_type: 'course',
        course_id: courseId,
        recipient_count: 1,
        succeeded: 1,
        failed: 0,
        email_type: 'kursinfo',
      }, 'welcome');
      if (logErr) console.warn('Could not log in sent_emails:', logErr);
    } catch (dbErr) {
      console.warn('Could not log in sent_emails:', dbErr);
    }

    return new Response(JSON.stringify({ ok: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

  } catch (err) {
    console.error('send-welcome-email error:', err);
    return new Response(JSON.stringify({ error: String(err), code: 'internal_error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
}
