/**
 * enroll-participants: admin or the course's instructor adds participants manually.
 * The logic and the tests are in handler.ts. `verify_jwt = false` in config.toml; permission
 * is checked with requireCourseOwnerOrAdmin (the course is looked up from the cohort).
 */
import { insertSentEmail, type SentEmailClient } from '../_shared/sentEmailLog.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireCourseOwnerOrAdmin } from '../_shared/authz.ts';
import { getSiteConfig } from '../_shared/config.ts';
import { sendMail } from '../_shared/mail.ts';
import { handleEnrollParticipants, type Deps, type ProfileRow } from './handler.ts';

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
      async cohort(id) {
        const { data } = await service.from('cohorts').select('course_id, name, start_date, self_paced, drip_base').eq('id', id).maybeSingle();
        return data ?? null;
      },
      async course(id) {
        const { data } = await service.from('courses').select('title, slug, description, language').eq('id', id).maybeSingle();
        return data ?? null;
      },
      async manualAddsLast24h(userId) {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { count } = await service.from('enrollments').select('id', { count: 'exact', head: true })
          .eq('added_by', userId).eq('source', 'manual').gte('enrolled_at', since);
        return count ?? 0;
      },
      async findProfileByEmail(email) {
        const { data } = await service.from('profiles').select('id, name, unsubscribe_token').eq('email', email).limit(1);
        return (data?.[0] as ProfileRow | undefined) ?? null;
      },
      async profile(userId) {
        const { data } = await service.from('profiles').select('id, name, unsubscribe_token').eq('id', userId).maybeSingle();
        return (data as ProfileRow | null) ?? null;
      },
      async invite(email, name) {
        const { data, error } = await service.auth.admin.generateLink({
          type: 'invite',
          email,
          options: { data: name ? { name } : {} },
        });
        if (error || !data?.user?.id || !data.properties?.hashed_token) {
          console.error('[enroll-participants] the invitation failed:', error?.message);
          return null;
        }
        return { userId: data.user.id, hashedToken: data.properties.hashed_token };
      },
      async courseHasDrip(courseId) {
        const { data } = await service.from('modules').select('id')
          .eq('course_id', courseId)
          .or('available_after_days.not.is.null,available_from.not.is.null')
          .limit(1);
        return (data?.length ?? 0) > 0;
      },
      async deleteUser(userId) {
        const { error } = await service.auth.admin.deleteUser(userId);
        if (error) throw error;
      },
      async enroll(userId, cohortId, addedBy) {
        const { data, error } = await service.rpc('enroll_participant', { p_user: userId, p_cohort: cohortId, p_added_by: addedBy });
        if (error) throw error;
        return (Array.isArray(data) ? data[0]?.result : data?.result) ?? 'failed';
      },
      siteConfig: getSiteConfig,
      sendMail,
      async logSent({ subject, html, courseId, succeeded, failed }) {
        const cfg = await getSiteConfig();
        const { error } = await insertSentEmail(service as unknown as SentEmailClient, {
          subject, html,
          from_name: cfg.senderName,
          from_email: cfg.senderEmail,
          recipient_type: 'course',
          course_id: courseId,
          recipient_count: succeeded + failed,
          succeeded, failed,
          email_type: 'kursinfo',
        }, 'welcome');
        if (error) console.warn('[enroll-participants] could not log to sent_emails:', error);
      },
    };

    const body = await req.json().catch(() => null);
    const result = await handleEnrollParticipants(body, deps);
    return json(result.body, result.status);
  } catch (e) {
    console.error('[enroll-participants] Unexpected error:', e);
    return json({ error: 'internal' }, 500);
  }
});
