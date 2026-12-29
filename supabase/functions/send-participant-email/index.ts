/**
 * send-participant-email: email selected participants in a course (admin or the course's instructor).
 * The logic and the tests are in handler.ts. `verify_jwt = false` in config.toml; permission is
 * checked with requireCourseOwnerOrAdmin for the course in the call.
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireCourseOwnerOrAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { mailConfigured, sendBatch } from '../_shared/mail.ts';
import { ACTIVE_ENROLLMENT_STATUSES } from '../_shared/enrollmentStatus.ts';
import { filterByCategory, type PrefsDb } from '../_shared/marketingConsent.ts';
import { CATEGORY, handleSendParticipantEmail, type Deps, type Recipient } from './handler.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  try {
    const service = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');

    const deps: Deps = {
      authorize: (courseId) => requireCourseOwnerOrAdmin(req, courseId),
      async course(id) {
        const { data } = await service.from('courses').select('title, language').eq('id', id).maybeSingle();
        return data ?? null;
      },
      async activeRecipients(courseId, userIds) {
        const out: Recipient[] = [];
        // The in-list in the URL is kept short: 100 ids per query.
        for (let i = 0; i < userIds.length; i += 100) {
          const chunk = userIds.slice(i, i + 100);
          const { data: enr, error } = await service.from('enrollments').select('user_id')
            .eq('course_id', courseId).in('user_id', chunk).in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]);
          if (error) throw error;
          const ids = (enr ?? []).map((e) => e.user_id);
          if (!ids.length) continue;
          const { data: profs, error: pErr } = await service.from('profiles').select('id, email, unsubscribe_token').in('id', ids);
          if (pErr) throw pErr;
          for (const p of profs ?? []) {
            if (p.email) out.push({ user_id: p.id, email: p.email, unsubscribe_token: p.unsubscribe_token ?? null });
          }
        }
        return out;
      },
      filterConsent: (recipients) =>
        filterByCategory(service as unknown as PrefsDb, CATEGORY, recipients, (r) => r.user_id),
      async recipientsLast24h(userId) {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data, error } = await service.from('sent_emails').select('recipient_count')
          .eq('sent_by', userId).gte('sent_at', since);
        if (error) throw error;
        return (data ?? []).reduce((sum, r) => sum + (r.recipient_count ?? 0), 0);
      },
      async callerEmail(userId) {
        const { data } = await service.from('profiles').select('email').eq('id', userId).maybeSingle();
        return data?.email ?? null;
      },
      siteConfig: getSiteConfig,
      mailConfigured,
      sendBatch,
      async logSent({ subject, html, courseId, sentBy, succeeded, failed }) {
        const cfg = await getSiteConfig();
        const { error } = await service.from('sent_emails').insert({
          subject, html,
          from_name: cfg.senderName,
          from_email: cfg.senderEmail,
          recipient_type: 'participants',
          course_id: courseId,
          recipient_count: succeeded + failed,
          succeeded, failed,
          email_type: CATEGORY,
          sent_by: sentBy,
        });
        if (error) throw error;
      },
    };

    const body = await req.json().catch(() => null);
    const result = await handleSendParticipantEmail(body, deps);
    return json(result.body, result.status);
  } catch (e) {
    console.error('[send-participant-email] Unexpected error:', e);
    return json({ error: 'internal' }, 500);
  }
});
