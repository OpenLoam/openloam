// check-discord-comments – runs periodically via pg_cron, with CRON_SECRET as bearer
// (same as drip-reminder etc.; verify_jwt = false in supabase/config.toml).
// Fetches Discord channel info for all watched blog posts,
// compares with the last known message count and sends an admin notification
// if the count has increased.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { notConfigured } from '../_shared/integration.ts';

const SUPABASE_URL              = Deno.env.get('SUPABASE_URL')              ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DISCORD_BOT_TOKEN         = Deno.env.get('DISCORD_BOT_TOKEN')         ?? '';
const CRON_SECRET               = Deno.env.get('CRON_SECRET')               ?? '';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Extract the Discord channel ID from the URL:
 *  https://discord.com/channels/{guild}/{channelId}  →  channelId
 *  discord://discord.com/channels/{guild}/{channelId}  →  channelId
 */
function extractChannelId(url: string): string | null {
  const match = url.match(/channels\/\d+\/(\d+)/);
  return match?.[1] ?? null;
}

serve(async (req) => {
  // Authentication via CRON_SECRET (the function sends mail and writes with service_role)
  const authHeader = req.headers.get('Authorization') ?? '';
  const provided   = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  if (!CRON_SECRET || provided !== CRON_SECRET) {
    return json({ error: 'Ej behörig.', code: 'unauthorized' }, 401);
  }

  if (!DISCORD_BOT_TOKEN) {
    return notConfigured('discord');
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // Fetch all watched channels
  const { data: rows, error } = await supabase
    .from('discord_channel_watch')
    .select('channel_url, post_title, post_slug, last_count');

  if (error) return json({ error: error.message, code: 'internal_error' }, 500);
  if (!rows || rows.length === 0) return json({ ok: true, checked: 0 });

  const notified: string[] = [];
  const now = new Date().toISOString();

  for (const row of rows) {
    const channelId = extractChannelId(row.channel_url);
    if (!channelId) continue;

    let messageCount: number | null = null;
    try {
      const discordRes = await fetch(
        `https://discord.com/api/v10/channels/${channelId}`,
        { headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` } },
      );
      if (discordRes.ok) {
        const data = await discordRes.json();
        messageCount = data.message_count ?? null;
      } else {
        console.warn(`Discord API ${discordRes.status} for channel ${channelId}`);
      }
    } catch (e) {
      console.error('Discord fetch error:', e);
    }

    // Update last_checked regardless
    await supabase
      .from('discord_channel_watch')
      .update({ last_checked: now, ...(messageCount !== null ? { last_count: messageCount } : {}) })
      .eq('channel_url', row.channel_url);

    // New comment since the last check?
    if (messageCount !== null && messageCount > row.last_count) {
      await fetch(`${SUPABASE_URL}/functions/v1/admin-notify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, // admin-notify requires service role for this type
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: 'new_discord_comment',
          payload: {
            post_title:    row.post_title ?? 'Okänt inlägg',
            channel_url:   row.channel_url,
            message_count: String(messageCount),
          },
        }),
      }).catch(e => console.error('admin-notify (discord):', e));

      notified.push(row.post_title ?? row.channel_url);
    }
  }

  return json({ ok: true, checked: rows.length, notified });
});
