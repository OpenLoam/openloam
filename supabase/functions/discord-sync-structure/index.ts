/**
 * discord-sync-structure
 * Synchronizes the Discord channel structure for a course — only adds,
 * never removes existing channels/threads/roles.
 *
 * Requires a JWT for admin or the course's instructor (requireCourseOwnerOrAdmin).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { authorizeCourseDiscord } from '../_shared/discordStructureAuth.ts';
import { notConfigured } from '../_shared/integration.ts';
import {
  createDiscordForumChannel,
  createDiscordRole,
  createDiscordForumThread,
  addRolePermissionToChannel,
  updateDiscordForumConfig,
  sleep,
} from '../_shared/discord.ts';

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL')              ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DISCORD_GUILD_ID          = Deno.env.get('DISCORD_GUILD_ID')          ?? '';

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
    // Admin or the course's instructor. The course id comes from the call and everything else is fetched via that course.
    const gate = await authorizeCourseDiscord(req);
    if (!gate.ok) return json({ error: gate.error, code: gate.code }, gate.status);
    const courseId = gate.courseId;

    const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Missing bot token ⇒ a clear 503 instead of Discord errors further down
    if (!Deno.env.get('DISCORD_BOT_TOKEN')) return notConfigured('discord', corsHeaders);


    let guildId = DISCORD_GUILD_ID;
    if (!guildId) {
      const { data: setting } = await serviceClient
        .from('admin_settings')
        .select('value')
        .eq('key', 'discord_guild_id')
        .maybeSingle();
      guildId = setting?.value ?? '';
    }
    if (!guildId) return notConfigured('discord', corsHeaders);

    const { data: course } = await serviceClient
      .from('courses')
      .select('id, title, slug, language, discord_category_id')
      .eq('id', courseId)
      .single();
    if (!course) return json({ error: 'Kurs hittades inte', code: 'course_not_found' }, 404);
    if (!course.discord_category_id) {
      return json({ error: 'Ingen Discord-struktur skapad ännu. Använd Skapa Discord-struktur.', code: 'discord_not_created' }, 400);
    }

    const { data: modules } = await serviceClient
      .from('modules')
      .select('id, title, position, discord_forum_channel_id, discord_role_id, discord_role_name')
      .eq('course_id', courseId)
      .order('position');

    if (!modules?.length) return json({ error: 'Kursen har inga moduler', code: 'course_has_no_modules' }, 400);

    const courseSlug = course.slug?.replace(/[^a-z0-9-]/gi, '_').toLowerCase() ?? courseId.slice(0, 8);
    const created: { type: string; name: string }[] = [];

    // Ensure that all modules have a role and a channel
    // Collect existing roles (with index) for permission setting
    const allRoles: { index: number; roleId: string; channelId: string | null }[] = [];

    for (let i = 0; i < modules.length; i++) {
      const mod = modules[i];
      let roleId = mod.discord_role_id;
      const channelId = mod.discord_forum_channel_id;

      // Create role if missing
      if (!roleId) {
        const roleName = `${courseSlug}_modul_${i + 1}`;
        console.log(`[discord-sync] Creating role: ${roleName}`);
        roleId = await createDiscordRole(guildId, roleName);
        if (roleId) {
          await serviceClient
            .from('modules')
            .update({ discord_role_id: roleId, discord_role_name: roleName })
            .eq('id', mod.id);
          created.push({ type: 'role', name: roleName });
        }
        await sleep(600);
      }

      allRoles.push({ index: i, roleId: roleId ?? '', channelId });
    }

    for (let i = 0; i < modules.length; i++) {
      const mod = modules[i];
      let channelId = mod.discord_forum_channel_id;
      const roleId = allRoles[i]?.roleId;

      // Create forum channel if missing
      let lessonTagId: string | null = null;
      if (!channelId && roleId) {
        const allowedRoles = allRoles.slice(i).map(r => r.roleId).filter(Boolean);
        const channelName = `modul-${i + 1}-${mod.title.toLowerCase().replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-').slice(0, 40)}`;
        console.log(`[discord-sync] Creating forum channel: ${channelName}`);
        const result = await createDiscordForumChannel(guildId, channelName, course.discord_category_id!, allowedRoles, course.language);
        channelId = result.channelId;
        lessonTagId = result.lessonTagId;
        if (channelId) {
          await serviceClient
            .from('modules')
            .update({ discord_forum_channel_id: channelId })
            .eq('id', mod.id);
          created.push({ type: 'channel', name: channelName });
        }
        await sleep(600);
      }

      // Update forum configuration on existing channels (guidelines, tags, reaction)
      // Fetch lessonTagId from the existing channel if we did not just create it
      if (channelId && mod.discord_forum_channel_id) {
        const configResult = await updateDiscordForumConfig(channelId, course.language);
        lessonTagId = configResult.lessonTagId;
        await sleep(400);
      }

      // Create missing threads for lessons with discord_thread_enabled
      if (channelId) {
        const { data: lessons } = await serviceClient
          .from('lessons')
          .select('id, title, discord_thread_enabled, discord_thread_id')
          .eq('module_id', mod.id)
          .eq('discord_thread_enabled', true)
          .is('discord_thread_id', null)
          .order('position');

        for (const lesson of lessons ?? []) {
          console.log(`[discord-sync] Creating thread: ${lesson.title}`);
          const tagIds = lessonTagId ? [lessonTagId] : undefined;
          const threadId = await createDiscordForumThread(channelId, lesson.title, course.language, tagIds);
          if (threadId) {
            await serviceClient
              .from('lessons')
              .update({ discord_thread_id: threadId })
              .eq('id', lesson.id);
            created.push({ type: 'thread', name: lesson.title });
          }
          await sleep(600);
        }
      }
    }

    return json({ ok: true, created });

  } catch (e) {
    console.error('[discord-sync] Oväntat fel:', e);
    return json({ error: String(e), code: 'internal_error' }, 500);
  }
});
