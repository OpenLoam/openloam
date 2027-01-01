import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { discordBotFetch } from '../_shared/discord.ts';
import { deleteAccount } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  // Get the Bearer token from the Authorization header
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(
      JSON.stringify({ error: 'Inte autentiserad.', code: 'unauthorized' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const jwt = authHeader.replace('Bearer ', '');

  // Verify the token and get user_id via the anon client
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });

  const { data: { user }, error: authErr } = await anonClient.auth.getUser();

  if (authErr || !user) {
    return new Response(
      JSON.stringify({ error: 'Ogiltig session. Logga in igen och försök på nytt.', code: 'session_expired' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // An account with an authenticator is not deleted with the password alone. PGRST202 = before the migration.
  const { data: access, error: accessErr } = await anonClient.rpc('my_access');
  if (accessErr ? accessErr.code !== 'PGRST202' : access?.code_needed !== false) {
    return new Response(
      JSON.stringify({ error: accessErr ? 'account_deletion_failed' : 'login_code_needed' }),
      { status: accessErr ? 500 : 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // Discord is optional: without bot token and guild id the role removal is skipped.
  let guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
  if (!guildId) {
    try {
      const { data: setting } = await adminClient.from('admin_settings').select('value').eq('key', 'discord_guild_id').maybeSingle();
      guildId = setting?.value ?? '';
    } catch (e) {
      console.error('[delete-account] could not read discord_guild_id:', e);
    }
  }
  const memberRoleId = Deno.env.get('DISCORD_MEMBER_ROLE_ID') ?? '';
  const discordConfigured = !!guildId && !!Deno.env.get('DISCORD_BOT_TOKEN');

  const result = await deleteAccount({
    discordConfigured,
    async discordUserId(uid) {
      const { data } = await adminClient.from('profiles').select('discord_user_id').eq('id', uid).maybeSingle();
      return data?.discord_user_id ?? null;
    },
    async discordRoleIds(uid) {
      const { data } = await adminClient.from('discord_user_roles').select('discord_role_id')
        .eq('user_id', uid).is('removed_at', null);
      const ids = (data ?? []).map((r: { discord_role_id: string | null }) => r.discord_role_id).filter((x): x is string => !!x);
      if (memberRoleId) ids.push(memberRoleId);
      return ids;
    },
    async removeDiscordRole(discordId, roleId) {
      const res = await discordBotFetch(`/guilds/${guildId}/members/${discordId}/roles/${roleId}`, 'DELETE');
      // 404 = the person has left the server or the role is gone: nothing left to remove.
      if (res.ok || res.status === 204 || res.status === 404) return true;
      console.error('[delete-account] removeRole', res.status, await res.text());
      return false;
    },
    async pseudonymize(uid) {
      const { error } = await adminClient.rpc('pseudonymize_account', { p_user: uid });
      if (error) throw new Error(error.message);
    },
    async removeInstructorPhotos(uid) {
      // The same folder and file names as in src/lib/instructorPages.ts. Other files the instructor has
      // uploaded are used in courses, which stay.
      const bucket = adminClient.storage.from('media');
      const folder = `instructors/${uid}/profile`;
      const { data, error } = await bucket.list(folder, { limit: 1000, search: 'photo-' });
      if (error) throw new Error(error.message);
      const files = (data ?? []).filter((f) => /^photo-[0-9]+\.[a-z]+$/.test(f.name)).map((f) => `${folder}/${f.name}`);
      if (files.length === 0) return;
      const { error: removeError } = await bucket.remove(files);
      if (removeError) throw new Error(removeError.message);
    },
    async deleteUser(uid) {
      const { error } = await adminClient.auth.admin.deleteUser(uid);
      if (error) console.error('Delete user error:', error);
      return error ? error.message : null;
    },
  }, user.id);

  if (!result.ok) {
    return new Response(
      JSON.stringify({ error: `Radering misslyckades: ${result.error}`, code: 'account_deletion_failed' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ success: true }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
