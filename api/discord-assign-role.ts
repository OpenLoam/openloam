import type { VercelRequest, VercelResponse } from './_http.js';
import { authenticate } from './_auth.js';
import { sendNotConfigured } from './_integration.js';

const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN ?? '';
const GUILD_ID  = process.env.DISCORD_GUILD_ID ?? '';
const ROLE_ID   = process.env.DISCORD_MEMBER_ROLE_ID ?? '';
const DISCORD   = 'https://discord.com/api/v10';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { discord_user_id, action } = req.body as {
    discord_user_id: string;
    action: 'add' | 'remove';
  };

  if (!discord_user_id) return res.status(400).json({ error: 'discord_user_id krävs' });
  if (!BOT_TOKEN || !GUILD_ID || !ROLE_ID) {
    return sendNotConfigured(res, 'discord');
  }

  // The user may only touch the role on their OWN linked Discord account.
  // The caller is verified via JWT; discord_user_id must match the id currently
  // on the caller's own profile. The frontend calls 'remove' before the
  // profile is cleared and 'add' after it has been saved, so the profile's
  // discord_user_id always proves ownership in both cases.
  const auth = await authenticate(req);
  if (!auth) return res.status(401).json({ error: 'Unauthorized' });
  if (!auth.discordUserId || discord_user_id !== auth.discordUserId) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const method = action === 'remove' ? 'DELETE' : 'PUT';
  const r = await fetch(
    `${DISCORD}/guilds/${GUILD_ID}/members/${discord_user_id}/roles/${ROLE_ID}`,
    { method, headers: { Authorization: `Bot ${BOT_TOKEN}` } },
  );

  // 204 = success (no content), otherwise an error
  if (!r.ok && r.status !== 204) {
    const err = await r.json().catch(() => ({}));
    return res.status(r.status).json({ error: err });
  }

  return res.json({ ok: true, action });
}
