import type { VercelRequest, VercelResponse } from './_http.js';
import { createClient } from '@supabase/supabase-js';
import { sendNotConfigured } from './_integration.js';
import { isSiteLocked } from './_siteLock.js';

/** Threads looked up in one call. The blog's page asks for all its posts at once. */
const MAX_URLS = 100;

// Extracts the thread/channel ID from a Discord URL.
// Format: https://discord.com/channels/{guild_id}/{channel_id}
function extractChannelId(url: string): string | null {
  const match = url.match(/^https:\/\/(?:www\.)?discord\.com\/channels\/\d+\/(\d+)/);
  return match?.[1] ?? null;
}

/**
 * Message counts for the Discord threads of published blog posts. Anyone can call it, so it only answers for links
 * that visitors can see: they are looked up as an anonymous visitor (RLS), and other links get `null`.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    return sendNotConfigured(res, 'discord');
  }

  // Accept comma-separated Discord URLs: ?urls=url1,url2
  const raw = Array.isArray(req.query.urls) ? req.query.urls[0] : req.query.urls ?? '';
  const urls = [...new Set(raw.split(',').map((url) => url.trim()).filter(Boolean))].slice(0, MAX_URLS);

  if (urls.length === 0) {
    return res.status(400).json({ error: 'No URLs provided' });
  }

  const supabase = createClient(process.env.VITE_SUPABASE_URL ?? '', process.env.VITE_SUPABASE_ANON_KEY ?? '');
  if (await isSiteLocked(supabase)) return res.status(503).json({ error: 'locked' });
  const { data, error } = await supabase.from('blog_posts').select('discord_url')
    .eq('is_published', true).in('discord_url', urls);
  if (error) {
    console.error('[discord-count] could not read the blog posts:', error.message);
    return res.status(502).json({ error: 'lookup_failed' });
  }
  const linked = new Set((data ?? []).map((post: { discord_url: string | null }) => post.discord_url));

  const results = await Promise.all(
    urls.map(async (url) => {
      const channelId = linked.has(url) ? extractChannelId(url) : null;
      if (!channelId) return { url, count: null };

      try {
        const r = await fetch(`https://discord.com/api/v10/channels/${channelId}`, {
          headers: { Authorization: `Bot ${token}` },
        });
        if (!r.ok) return { url, count: null };
        const channel = await r.json() as { message_count?: number };
        // For forum threads, message_count excludes the opening post — use as-is
        return { url, count: channel.message_count ?? null };
      } catch {
        return { url, count: null };
      }
    }),
  );

  // Return as { [url]: count }
  const counts: Record<string, number | null> = {};
  for (const r of results) counts[r.url] = r.count;

  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
  return res.status(200).json(counts);
}
