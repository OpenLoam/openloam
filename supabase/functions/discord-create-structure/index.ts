/**
 * discord-create-structure — verify_jwt: false (handled internally)
 * Creates the Discord channel structure for a course:
 *   - A channel category with the course's name
 *   - A Forum channel per module
 *   - A role per module (courseslug_module_N)
 *   - Threads per lesson (if discord_thread_enabled = true)
 *
 * Requires a JWT for admin or the course's instructor (requireCourseOwnerOrAdmin).
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { authorizeCourseDiscord } from '../_shared/discordStructureAuth.ts';
import { notConfigured } from '../_shared/integration.ts';
import {
  createDiscordCategory,
  createDiscordForumChannel,
  createDiscordRole,
  createDiscordForumThread,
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

  let release: (() => PromiseLike<unknown>) | null = null;
  try {
    // Admin or the course's instructor. The course id comes from the call and everything else is fetched via that course.
    const gate = await authorizeCourseDiscord(req);
    if (!gate.ok) return json({ error: gate.error, code: gate.code }, gate.status);
    const courseId = gate.courseId;

    const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Missing bot token ⇒ a clear 503 instead of Discord errors further down
    if (!Deno.env.get('DISCORD_BOT_TOKEN')) return notConfigured('discord', corsHeaders);

    // Fetch guild ID — from env or admin_settings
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

    // Fetch the course with modules and lessons
    const { data: course } = await serviceClient
      .from('courses')
      .select('id, title, slug, language, discord_category_id')
      .eq('id', courseId)
      .single();
    if (!course) return json({ error: 'Kurs hittades inte', code: 'course_not_found' }, 404);

    if (course.discord_category_id) {
      return json({ error: 'Discord-strukturen är redan skapad. Använd Synka Discord för att uppdatera.', code: 'discord_already_created' }, 400);
    }

    const { data: modules } = await serviceClient
      .from('modules')
      .select('id, title, position, discord_forum_channel_id, discord_role_id')
      .eq('course_id', courseId)
      .order('position');

    if (!modules?.length) return json({ error: 'Kursen har inga moduler', code: 'course_has_no_modules' }, 400);

    // Atomic guard against double creation (two clicks/simultaneous calls): only one call may set
    // discord_structure_created_at while the category id is still missing. A guard older than
    // 10 min counts as abandoned (the function died midway) and can be retaken. The final write
    // at the bottom sets the real timestamp; on error the guard is released.
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data: claimed } = await serviceClient
      .from('courses')
      .update({ discord_structure_created_at: new Date().toISOString() })
      .eq('id', courseId)
      .is('discord_category_id', null)
      .or(`discord_structure_created_at.is.null,discord_structure_created_at.lt.${staleBefore}`)
      .select('id');
    if (!claimed?.length) {
      return json({ error: 'Discord-strukturen skapas redan eller är redan skapad.', code: 'discord_already_created' }, 409);
    }
    const releaseClaim = () => serviceClient
      .from('courses')
      .update({ discord_structure_created_at: null })
      .eq('id', courseId)
      .is('discord_category_id', null);
    release = releaseClaim;

    const results: Record<string, unknown> = {
      categoryId: null,
      modules: [],
    };

    // 1. Create the channel category
    console.log(`[discord-create] Creating category: ${course.title}`);
    const categoryId = await createDiscordCategory(guildId, `🎓 ${course.title}`);
    if (!categoryId) {
      await releaseClaim();
      return json({ error: 'Kunde inte skapa Discord-kategori', code: 'discord_category_failed' }, 500);
    }
    results.categoryId = categoryId;
    await sleep(600);

    // 2. Create all roles (one per module) — must be done first to set channel permissions
    const moduleRoles: { moduleId: string; roleId: string; roleName: string }[] = [];
    const courseSlug = course.slug?.replace(/[^a-z0-9-]/gi, '_').toLowerCase() ?? courseId.slice(0, 8);

    for (let i = 0; i < modules.length; i++) {
      const mod = modules[i];
      const roleName = `${courseSlug}_modul_${i + 1}`;
      console.log(`[discord-create] Creating role: ${roleName}`);
      const roleId = await createDiscordRole(guildId, roleName);
      if (roleId) {
        moduleRoles.push({ moduleId: mod.id, roleId, roleName });
      }
      await sleep(600);
    }

    // 3. Create Forum channels with role permissions
    // Module N's channel is visible to roles N, N+1, ..., last
    for (let i = 0; i < modules.length; i++) {
      const mod = modules[i];
      const roleInfo = moduleRoles.find(r => r.moduleId === mod.id);
      if (!roleInfo) continue;

      // Roles that should have access: from module i onward
      const allowedRoles = moduleRoles.slice(i).map(r => r.roleId);

      const channelName = `modul-${i + 1}-${mod.title.toLowerCase().replace(/[^a-z0-9]/gi, '-').replace(/-+/g, '-').slice(0, 40)}`;
      console.log(`[discord-create] Creating forum channel: ${channelName}`);
      const { channelId, lessonTagId } = await createDiscordForumChannel(guildId, channelName, categoryId, allowedRoles, course.language);
      console.log(`[discord-create] Forumkanal: channelId=${channelId} lektionTagId=${lessonTagId}`);
      await sleep(600);

      // 4. Create threads for lessons with discord_thread_enabled
      const { data: lessons, error: lessonsErr } = await serviceClient
        .from('lessons')
        .select('id, title, position, discord_thread_enabled, discord_thread_id')
        .eq('module_id', mod.id)
        .eq('discord_thread_enabled', true)
        .order('position');

      console.log(`[discord-create] Lessons with discord_thread_enabled=true for module ${mod.id}: ${lessons?.length ?? 0} (err: ${lessonsErr?.message ?? 'none'})`);

      const threads: { lessonId: string; threadId: string | null }[] = [];

      for (const lesson of lessons ?? []) {
        if (lesson.discord_thread_id) {
          threads.push({ lessonId: lesson.id, threadId: lesson.discord_thread_id });
          continue;
        }
        if (channelId) {
          console.log(`[discord-create] Creating thread: ${lesson.title}`);
          const tagIds = lessonTagId ? [lessonTagId] : undefined;
          const threadId = await createDiscordForumThread(channelId, lesson.title, course.language, tagIds);
          if (threadId) {
            await serviceClient
              .from('lessons')
              .update({ discord_thread_id: threadId })
              .eq('id', lesson.id);
            threads.push({ lessonId: lesson.id, threadId });
          }
          await sleep(600);
        }
      }

      // Save channel and role IDs to the database
      await serviceClient
        .from('modules')
        .update({
          discord_forum_channel_id: channelId,
          discord_role_id: roleInfo.roleId,
          discord_role_name: roleInfo.roleName,
        })
        .eq('id', mod.id);

      (results.modules as unknown[]).push({
        moduleId: mod.id,
        channelId,
        roleId: roleInfo.roleId,
        roleName: roleInfo.roleName,
        threads,
      });
    }

    // Save category ID and timestamp to the course
    await serviceClient
      .from('courses')
      .update({
        discord_category_id: categoryId,
        discord_structure_created_at: new Date().toISOString(),
      })
      .eq('id', courseId);

    console.log('[discord-create] Klar!', JSON.stringify(results));
    return json({ ok: true, ...results });

  } catch (e) {
    console.error('[discord-create] Unexpected error:', e);
    try { await release?.(); } catch { /* best effort */ }
    return json({ error: String(e), code: 'internal_error' }, 500);
  }
});
