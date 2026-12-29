import type { VercelRequest, VercelResponse } from './_http.js';
import { authenticate } from './_auth.js';
import { sendNotConfigured } from './_integration.js';

const BOT_TOKEN   = process.env.DISCORD_BOT_TOKEN ?? '';
const GUILD_ID    = process.env.DISCORD_GUILD_ID ?? '';
const VOICE_CH_ID = process.env.DISCORD_VOICE_CHANNEL_ID ?? '';
const DISCORD     = 'https://discord.com/api/v10';
const SNOWFLAKE   = /^\d{17,20}$/;

type ScheduledEvent = { id: string; name: string; scheduled_start_time: string; status: number };

/**
 * Creates OR updates a Discord Scheduled Event for a meetup.
 * Order: (1) known id from the meetup ⇒ PATCH, (2) existing scheduled event with
 * the same name and start time ⇒ PATCH (catches double saves), (3) otherwise POST.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const auth = await authenticate(req);
  if (!auth) return res.status(401).json({ error: 'Unauthorized' });
  if (!auth.isAdmin) return res.status(403).json({ error: 'Forbidden' });

  const { title, description, start_iso, duration_minutes, discord_event_id, channel_id } = req.body as {
    title: string;
    description?: string;
    start_iso: string;          // ISO 8601, e.g. "2026-04-04T18:00:00+02:00"
    duration_minutes?: number;
    discord_event_id?: string;  // previously created event for the meetup
    channel_id?: string;        // voice channel from the meetup's link, otherwise DISCORD_VOICE_CHANNEL_ID
  };

  if (!title || !start_iso) return res.status(400).json({ error: 'title och start_iso krävs' });
  const channelId = channel_id && SNOWFLAKE.test(channel_id) ? channel_id : VOICE_CH_ID;
  if (!BOT_TOKEN || !GUILD_ID || !channelId) {
    return sendNotConfigured(res, 'discord');
  }

  const start = new Date(start_iso);
  if (Number.isNaN(start.getTime())) return res.status(400).json({ error: 'Ogiltig start_iso' });
  const startTime = start.toISOString();
  const endTime   = new Date(start.getTime() + (duration_minutes || 60) * 60_000).toISOString();

  const body = {
    name: title,
    description: description ?? '',
    scheduled_start_time: startTime,
    scheduled_end_time: endTime,
    privacy_level: 2,         // GUILD_ONLY
    entity_type: 2,           // VOICE
    channel_id: channelId,
  };
  const headers = { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json' };
  const base = `${DISCORD}/guilds/${GUILD_ID}/scheduled-events`;

  let existingId = discord_event_id && SNOWFLAKE.test(discord_event_id) ? discord_event_id : null;

  if (!existingId) {
    const list = await fetch(base, { headers });
    if (list.ok) {
      const events = await list.json() as ScheduledEvent[];
      const match = events.find(e =>
        e.status === 1 // SCHEDULED
        && e.name === title
        && new Date(e.scheduled_start_time).getTime() === start.getTime());
      if (match) existingId = match.id;
    }
  }

  if (existingId) {
    const r = await fetch(`${base}/${existingId}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
    if (r.ok) {
      const event = await r.json() as { id: string };
      return res.json({ ok: true, discord_event_id: event.id, url: `https://discord.com/events/${GUILD_ID}/${event.id}`, updated: true });
    }
    // 404 = removed in Discord ⇒ create a new one. Other errors (e.g. ongoing event) are reported.
    if (r.status !== 404) {
      const err = await r.json().catch(() => ({}));
      return res.status(r.status).json({ error: err });
    }
  }

  const r = await fetch(base, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    return res.status(r.status).json({ error: err });
  }

  const event = await r.json() as { id: string };
  return res.json({ ok: true, discord_event_id: event.id, url: `https://discord.com/events/${GUILD_ID}/${event.id}`, updated: false });
}
