import type { VercelRequest, VercelResponse } from './_http.js';
import { authenticate } from './_auth.js';
import { sendNotConfigured } from './_integration.js';

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN!;
const DISCORD = 'https://discord.com/api/v10';

interface NotifyPayload {
  discord_user_ids: string[];
  title: string;
  body: string;
  url?: string;
  discord_thread_url?: string;
  image_url?: string;
  type?: 'blog' | 'newsletter'; // controls link order and labels
  /** The words on the links, in the language of the text. English when left out. */
  labels?: Partial<Record<keyof typeof LABELS, string>>;
}

const LABELS = { post: 'Read the post', comment: 'Comment on Discord', discuss: 'Read and discuss on Discord', site: 'Go to the site' };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function openDMChannel(userId: string): Promise<string | null> {
  const res = await fetch(`${DISCORD}/users/@me/channels`, {
    method: 'POST',
    headers: { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient_id: userId }),
  });
  if (!res.ok) return null;
  const data = await res.json() as { id: string };
  return data.id;
}

async function sendEmbed(channelId: string, payload: NotifyPayload): Promise<boolean> {
  const MAX = 4000;
  let description = payload.body.length > MAX
    ? payload.body.slice(0, MAX) + '…'
    : payload.body;

  // Build the link row under the description; order and labels depend on type
  const linkParts: string[] = [];
  // Brackets would end the link early.
  const label = (key: keyof typeof LABELS) => (typeof payload.labels?.[key] === 'string' && payload.labels[key]!.replace(/[[\]()]/g, '').trim().slice(0, 80)) || LABELS[key];
  if (payload.type === 'blog') {
    // Blog post: site first, Discord forum as follow-up
    if (payload.url) {
      linkParts.push(`[${label('post')}](${payload.url})`);
    }
    if (payload.discord_thread_url) {
      linkParts.push(`[${label('comment')}](${payload.discord_thread_url})`);
    }
  } else {
    // Newsletter (default): Discord forum first, site as follow-up
    if (payload.discord_thread_url) {
      linkParts.push(`[${label('discuss')}](${payload.discord_thread_url})`);
    }
    if (payload.url) {
      linkParts.push(`[${label('site')}](${payload.url})`);
    }
  }
  if (linkParts.length > 0) {
    description += '\n\n' + linkParts.join('  ·  ');
  }

  const embed: Record<string, unknown> = {
    title: payload.title,
    description,
    color: 0x3d664b,
    footer: { text: process.env.VITE_SITE_DOMAIN ?? 'example.com' },
  };

  if (payload.image_url) {
    embed.thumbnail = { url: payload.image_url };
  }

  const res = await fetch(`${DISCORD}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ embeds: [embed] }),
  });
  return res.ok;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const auth = await authenticate(req);
  if (!auth) return res.status(401).json({ error: 'Unauthorized' });
  if (!auth.isAdmin) return res.status(403).json({ error: 'Forbidden' });
  if (!BOT_TOKEN) return sendNotConfigured(res, 'discord');

  const payload = req.body as NotifyPayload;
  if (!payload?.discord_user_ids?.length || !payload?.title || !payload?.body) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  let sent = 0;
  let failed = 0;

  for (const userId of payload.discord_user_ids) {
    try {
      const channelId = await openDMChannel(userId);
      if (!channelId) { failed++; continue; }
      const ok = await sendEmbed(channelId, payload);
      if (ok) sent++; else failed++;
    } catch {
      failed++;
    }
    // Discord rate limit: ~50 req/s; short pause between users
    await sleep(60);
  }

  res.status(200).json({ sent, failed });
}
