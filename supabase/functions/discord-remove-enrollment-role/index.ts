/**
 * discord-remove-enrollment-role
 * Removes the participant's Discord module role when they have been removed from a course
 * (remove_enrollment has already set status 'removed'). Called by admin or the course's
 * instructor from the participant list; permission is checked with requireCourseOwnerOrAdmin
 * (verify_jwt = true is enough as a gateway, the function also verifies itself).
 *
 * Without Discord keys/guild id: 503 integration_not_configured (the frontend ignores it).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireCourseOwnerOrAdmin } from '../_shared/authz.ts';
import { notConfigured } from '../_shared/integration.ts';
import { discordBotFetch } from '../_shared/discord.ts';
import { removeEnrollmentRoles, removeRoleTolerant, type RolesDb } from './logic.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const { courseId, userId } = await req.json() as { courseId?: string; userId?: string };
    if (!courseId || !userId) return json({ error: 'courseId och userId krävs', code: 'bad_request' }, 400);

    const auth = await requireCourseOwnerOrAdmin(req, courseId);
    if (!auth.ok) {
      return auth.reason === 'forbidden' ? json({ error: 'Forbidden' }, 403) : json({ error: 'Unauthorized' }, 401);
    }

    const service = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    let guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
    if (!guildId) {
      const { data: setting } = await service.from('admin_settings').select('value').eq('key', 'discord_guild_id').maybeSingle();
      guildId = setting?.value ?? '';
    }
    if (!guildId || !Deno.env.get('DISCORD_BOT_TOKEN')) return notConfigured('discord', corsHeaders);

    const db: RolesDb = {
      async enrollmentStatus(uid, cid) {
        const { data } = await service.from('enrollments').select('payment_status').eq('user_id', uid).eq('course_id', cid).maybeSingle();
        return data?.payment_status ?? null;
      },
      async discordUserId(uid) {
        const { data } = await service.from('profiles').select('discord_user_id').eq('id', uid).maybeSingle();
        return data?.discord_user_id ?? null;
      },
      async activeRoles(uid, cid) {
        const { data } = await service.from('discord_user_roles').select('id, discord_role_id')
          .eq('user_id', uid).eq('course_id', cid).is('removed_at', null);
        return data ?? [];
      },
      async markRoleRemoved(rowId) {
        await service.from('discord_user_roles').update({ removed_at: new Date().toISOString() }).eq('id', rowId);
      },
    };

    const result = await removeEnrollmentRoles(db, (d, r) => removeRoleTolerant(discordBotFetch, guildId, d, r), userId, courseId);
    return json(result, result.status === 'not_removed' ? 409 : 200);
  } catch (e) {
    console.error('[discord-remove-enrollment-role] Oväntat fel:', e);
    return json({ error: String(e), code: 'internal_error' }, 500);
  }
});
