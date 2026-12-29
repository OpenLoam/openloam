/**
 * discord-link
 * Links a Discord account to the logged-in user via Discord OAuth2
 * (scope "identify"), so that discord_user_id is always proven to be owned by
 * the user. The client must not write discord_user_id itself (column privilege
 * revoked in migration 20261002120000).
 *
 *   POST { action: 'start' }   (JWT) → { url } to Discord's authorization page
 *   GET  ?code&state                 → Discord's callback; saves nothing, but redirects to
 *                                      /app/profil?discord=confirm#<signed proof>
 *   POST { action: 'confirm', proof } (JWT) → saves the id, if the caller started the flow
 *   POST { action: 'unlink' }  (JWT) → removes the Discord roles and clears discord_user_id
 *
 * --no-verify-jwt: Discord's redirect has no JWT. POST actions verify
 * themselves via auth.getUser(); the callback is verified via HMAC-signed state.
 *
 * Secrets: DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET.
 * Redirect URI in the Discord Developer Portal: <SUPABASE_URL>/functions/v1/discord-link
 */
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSiteConfig } from '../_shared/config.ts';
import { notConfigured } from '../_shared/integration.ts';
import { discordBotFetch } from '../_shared/discord.ts';
import { removeRoleTolerant } from '../_shared/discordRoles.ts';
import { signState } from '../_shared/signedState.ts';
import { confirmLink, signProof, stateUser, unlinkDiscord } from './link.ts';

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL')              ?? '';
const SUPABASE_ANON_KEY         = Deno.env.get('SUPABASE_ANON_KEY')         ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DISCORD_CLIENT_ID         = Deno.env.get('DISCORD_CLIENT_ID')         ?? '';
const DISCORD_CLIENT_SECRET     = Deno.env.get('DISCORD_CLIENT_SECRET')     ?? '';

const REDIRECT_URI  = `${SUPABASE_URL}/functions/v1/discord-link`;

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

// ── Handlers ────────────────────────────────────────────────────────────────

async function handleCallback(url: URL): Promise<Response> {
  const cfg = await getSiteConfig();
  const back = (result: string) =>
    new Response(null, { status: 302, headers: { Location: `${cfg.siteUrl}/app/profil?discord=${result}` } });

  if (url.searchParams.get('error')) return back('cancelled');

  const code  = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return back('error');

  const userId = await stateUser(DISCORD_CLIENT_SECRET, state);
  if (!userId) return back('expired');

  // Exchange code for an access token and fetch the Discord user
  const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     DISCORD_CLIENT_ID,
      client_secret: DISCORD_CLIENT_SECRET,
      grant_type:    'authorization_code',
      code,
      redirect_uri:  REDIRECT_URI,
    }),
  });
  if (!tokenRes.ok) {
    console.error('Discord token exchange failed:', tokenRes.status, await tokenRes.text());
    return back('error');
  }
  const { access_token } = await tokenRes.json();

  const meRes = await fetch('https://discord.com/api/v10/users/@me', {
    headers: { Authorization: `Bearer ${access_token}` },
  });
  if (!meRes.ok) return back('error');
  const me = await meRes.json();
  const discordId = String(me.id ?? '');
  if (!/^\d{17,20}$/.test(discordId)) return back('error');

  // In the fragment, so that the proof reaches neither server logs nor other sites.
  const proof = await signProof(DISCORD_CLIENT_SECRET, userId, discordId);
  return new Response(null, { status: 302, headers: { Location: `${cfg.siteUrl}/app/profil?discord=confirm#${proof}` } });
}

const service = () => createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

/** Throws on a database error; undefined when there is no profile. */
async function linkedId(svc: ReturnType<typeof service>, userId: string): Promise<string | null | undefined> {
  const { data, error } = await svc.from('profiles').select('discord_user_id').eq('id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? data.discord_user_id : undefined;
}

async function handlePost(req: Request): Promise<Response> {
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user }, error: authErr } = await userClient.auth.getUser();
  if (authErr || !user) return json({ error: 'Unauthorized' }, 401);

  const { action, proof } = await req.json().catch(() => ({}));

  if (action === 'start') {
    const params = new URLSearchParams({
      client_id:     DISCORD_CLIENT_ID,
      response_type: 'code',
      scope:         'identify',
      redirect_uri:  REDIRECT_URI,
      state:         await signState(DISCORD_CLIENT_SECRET, user.id),
      prompt:        'consent',
    });
    return json({ url: `https://discord.com/oauth2/authorize?${params}` });
  }

  if (action === 'confirm') {
    const svc = service();
    const result = await confirmLink({
      linkedId: (uid) => linkedId(svc, uid),
      async isTaken(discordId, uid) {
        const { data } = await svc.from('profiles').select('id').eq('discord_user_id', discordId).neq('id', uid).maybeSingle();
        return !!data;
      },
      async save(uid, discordId) {
        const { error } = await svc.from('profiles').update({ discord_user_id: discordId }).eq('id', uid);
        if (error) console.error('profiles update failed:', error);
        return !error ? 'ok' : error.code === '23505' ? 'taken' : 'error';
      },
    }, DISCORD_CLIENT_SECRET, user.id, proof);
    return json({ result });
  }

  if (action === 'unlink') {
    const svc = service();
    let guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
    if (!guildId) {
      const { data } = await svc.from('admin_settings').select('value').eq('key', 'discord_guild_id').maybeSingle();
      guildId = data?.value ?? '';
    }
    const configured = !!guildId && !!Deno.env.get('DISCORD_BOT_TOKEN');
    const done = await unlinkDiscord({
      linkedId: (uid) => linkedId(svc, uid),
      async activeRoles(uid) {
        const { data, error } = await svc.from('discord_user_roles').select('id, discord_role_id').eq('user_id', uid).is('removed_at', null);
        if (error) throw new Error(error.message);
        return data ?? [];
      },
      async markRoleRemoved(rowId) {
        const { error } = await svc.from('discord_user_roles').update({ removed_at: new Date().toISOString() }).eq('id', rowId);
        if (error) throw new Error(error.message);
      },
      async clear(uid) {
        const { error } = await svc.from('profiles').update({ discord_user_id: null }).eq('id', uid);
        if (error) throw new Error(error.message);
      },
    }, configured ? (d, r) => removeRoleTolerant(discordBotFetch, guildId, d, r) : null, Deno.env.get('DISCORD_MEMBER_ROLE_ID') ?? '', user.id);
    return done ? json({ ok: true }) : json({ error: 'Discord svarade inte. Försök igen.', code: 'discord_unavailable' }, 502);
  }

  return json({ error: 'Okänd action', code: 'unknown_action' }, 400);
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    console.error('DISCORD_CLIENT_ID/DISCORD_CLIENT_SECRET missing');
    return notConfigured('discord', corsHeaders);
  }

  try {
    if (req.method === 'GET')  return await handleCallback(new URL(req.url));
    if (req.method === 'POST') return await handlePost(req);
    return json({ error: 'Method not allowed' }, 405);
  } catch (err) {
    console.error('discord-link error:', err);
    return json({ error: 'Internt fel', code: 'internal_error' }, 500);
  }
});
