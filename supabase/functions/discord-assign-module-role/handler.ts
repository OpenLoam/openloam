/**
 * The logic for discord-assign-module-role, extracted from index.ts so that it can be tested
 * with a mocked fetch. Talks directly to Supabase REST (service role) instead of supabase-js.
 *
 * Checks: the caller must be admin, the course's instructor or enrolled (free/paid)
 * in the course, and the module must belong to the course. Drip: a participant does not get the module role
 * (403 module_locked) before the module is unlocked; admin and the course's instructor are exempt.
 */
import { requireCourseMember } from '../_shared/authz.ts';
import { notConfiguredBody } from '../_shared/integration.ts';
import { ACTIVE_ENROLLMENT_STATUSES_IN } from '../_shared/enrollmentStatus.ts';
import { getModuleAvailability, type DripBase } from '../_shared/drip.ts';
import { assignGuildRole, removeGuildRole } from '../_shared/discord.ts';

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

type Row = Record<string, unknown>;

function sbHeaders(key: string, extra: Record<string, string> = {}): HeadersInit {
  return { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json', ...extra };
}

export async function handleAssignModuleRole(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({})) as { courseId?: string; moduleId?: string };
    const { courseId, moduleId } = body;
    if (!courseId || !moduleId) return json({ error: 'courseId och moduleId krävs', code: 'bad_request' }, 400);

    const auth = await requireCourseMember(req, courseId);
    if (!auth.ok) {
      return auth.reason === 'forbidden' ? json({ error: 'Forbidden' }, 403) : json({ error: 'Unauthorized' }, 401);
    }
    const userId = auth.userId;

    const url = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const rest = `${url}/rest/v1`;
    const get = async (path: string): Promise<Row[]> => {
      const res = await fetch(`${rest}/${path}`, { headers: sbHeaders(key) });
      if (!res.ok) throw new Error(`REST ${path.split('?')[0]} ${res.status}`);
      const rows = await res.json();
      return Array.isArray(rows) ? rows : [];
    };

    // The module must belong to the course (otherwise any module could be requested).
    const [newModule] = await get(
      `modules?id=eq.${encodeURIComponent(moduleId)}&select=course_id,discord_role_id,discord_role_name,available_after_days,available_from&limit=1`,
    );
    if (!newModule || newModule.course_id !== courseId) return json({ error: 'Forbidden' }, 403);

    // Drip: course staff (admin or linked active instructor) are exempt.
    let staff = auth.isAdmin;
    if (!staff && auth.isInstructor) {
      const links = await get(
        `course_instructors?course_id=eq.${encodeURIComponent(courseId)}&user_id=eq.${encodeURIComponent(userId)}&select=course_id&limit=1`,
      );
      staff = links.length > 0;
    }
    if (!staff) {
      const [enr] = await get(
        `enrollments?course_id=eq.${encodeURIComponent(courseId)}&user_id=eq.${encodeURIComponent(userId)}&payment_status=${ACTIVE_ENROLLMENT_STATUSES_IN}&select=enrolled_at,cohorts(start_date,drip_base)&limit=1`,
      );
      const cohort = (enr?.cohorts ?? null) as { start_date?: string | null; drip_base?: string | null } | null;
      const dripBase: DripBase = cohort?.drip_base === 'enrolled_at' ? 'enrolled_at' : 'cohort_start';
      const { available } = getModuleAvailability(
        newModule as { available_after_days?: number | null; available_from?: string | null },
        (enr?.enrolled_at as string | undefined) ?? null,
        cohort?.start_date ?? null,
        dripBase,
      );
      if (!available) return json({ error: 'module_locked' }, 403);
    }

    // Fetch guild ID
    let guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
    if (!guildId) {
      const [setting] = await get('admin_settings?key=eq.discord_guild_id&select=value&limit=1');
      guildId = (setting?.value as string | undefined) ?? '';
    }
    // Called fire-and-forget on every lesson: keep status 200 but add the default fields.
    if (!guildId || !Deno.env.get('DISCORD_BOT_TOKEN')) {
      return json({ ok: false, reason: 'discord ej konfigurerat', ...notConfiguredBody('discord') });
    }

    const [profile] = await get(`profiles?id=eq.${encodeURIComponent(userId)}&select=discord_user_id&limit=1`);
    if (!profile?.discord_user_id) {
      // No Discord account linked — skip silently
      return json({ ok: false, reason: 'inget discord_user_id', code: 'no_discord_account' });
    }
    const discordUserId = profile.discord_user_id as string;

    if (!newModule.discord_role_id) return json({ ok: false, reason: 'modul saknar discord_role_id', code: 'module_role_missing' });
    const roleId = newModule.discord_role_id as string;

    // Check whether the user already has this role (avoid duplicate work)
    const [existingRole] = await get(
      `discord_user_roles?user_id=eq.${encodeURIComponent(userId)}&course_id=eq.${encodeURIComponent(courseId)}&removed_at=is.null&select=id,discord_role_id,module_id&limit=1`,
    );
    if (existingRole?.module_id === moduleId) return json({ ok: true, reason: 'roll redan tilldelad' });

    // Remove the previous role if it exists
    if (existingRole?.discord_role_id) {
      console.log(`[discord-assign] Tar bort gammal roll: ${existingRole.discord_role_id}`);
      await removeGuildRole(guildId, discordUserId, existingRole.discord_role_id as string);
      await fetch(`${rest}/discord_user_roles?id=eq.${encodeURIComponent(String(existingRole.id))}`, {
        method: 'PATCH',
        headers: sbHeaders(key, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ removed_at: new Date().toISOString() }),
      });
    }

    console.log(`[discord-assign] Tilldelar roll: ${newModule.discord_role_name ?? roleId}`);
    const success = await assignGuildRole(guildId, discordUserId, roleId);
    if (success) {
      // Upsert into discord_user_roles (unique constraint on user_id + course_id)
      await fetch(`${rest}/discord_user_roles?on_conflict=user_id,course_id`, {
        method: 'POST',
        headers: sbHeaders(key, { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' }),
        body: JSON.stringify({
          user_id: userId,
          course_id: courseId,
          module_id: moduleId,
          discord_role_id: roleId,
          assigned_at: new Date().toISOString(),
          removed_at: null,
        }),
      });
    }
    return json({ ok: success });
  } catch (e) {
    console.error('[discord-assign] Oväntat fel:', e);
    return json({ error: String(e), code: 'internal_error' }, 500);
  }
}
