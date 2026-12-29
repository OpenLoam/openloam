import type { VercelRequest, VercelResponse } from './_http.js';
import { sendNotConfigured } from './_integration.js';

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN!;
const DISCORD = 'https://discord.com/api/v10';

interface DMPayload {
  discord_user_id: string;
  title: string;
  body: string;
  url?: string;
  image_url?: string;
  category?: string;
}

async function openDMChannel(userId: string): Promise<string> {
  const res = await fetch(`${DISCORD}/users/@me/channels`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${BOT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ recipient_id: userId }),
  });
  if (!res.ok) throw new Error(`Could not open DM channel: ${res.status}`);
  const data = await res.json() as { id: string };
  return data.id;
}

async function sendEmbed(channelId: string, payload: DMPayload): Promise<void> {
  // Discord embed: description max 4096 chars, truncate with link if needed
  const MAX = 4000;
  let description = payload.body;
  const truncated = description.length > MAX;
  if (truncated) {
    description = description.slice(0, MAX) + '…';
  }

  const embed: Record<string, unknown> = {
    title: payload.title,
    description,
    color: 0x3d664b, // primary green
  };

  if (payload.url) {
    embed.url = payload.url;
    if (truncated) {
      embed.description = description + `\n\n[Read all →](${payload.url})`;
    } else {
      embed.fields = [{ name: '\u200b', value: `[Read more →](${payload.url})`, inline: false }];
    }
  }

  if (payload.image_url) {
    embed.thumbnail = { url: payload.image_url };
  }

  embed.footer = { text: process.env.VITE_SITE_DOMAIN ?? 'example.com' };

  const res = await fetch(`${DISCORD}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${BOT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ embeds: [embed] }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Could not send message: ${res.status} ${err}`);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Only allow internal calls (same Vercel deployment).
  // Missing INTERNAL_API_SECRET ⇒ 503 (calls without the header used to get through,
  // since undefined === undefined). Wrong or missing header ⇒ 401.
  const expected = process.env.INTERNAL_API_SECRET;
  if (!expected) return sendNotConfigured(res, 'discord');
  const secret = req.headers['x-internal-secret'];
  if (secret !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!BOT_TOKEN) return sendNotConfigured(res, 'discord');

  const payload = req.body as DMPayload;
  if (!payload?.discord_user_id || !payload?.title || !payload?.body) {
    return res.status(400).json({ error: 'Missing required fields: discord_user_id, title, body' });
  }

  try {
    const channelId = await openDMChannel(payload.discord_user_id);
    await sendEmbed(channelId, payload);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[discord-dm]', err);
    res.status(500).json({ error: String(err) });
  }
}
