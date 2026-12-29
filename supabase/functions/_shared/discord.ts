import { adminMailLang, EMAIL_TEXT, fill } from './emailI18n.ts';

/** The texts of a course's channels follow the course's language, notices to the admin `adminMailLang()`. */
const textsIn = (language: string) => (Object.hasOwn(EMAIL_TEXT, language) ? EMAIL_TEXT[language] : EMAIL_TEXT.en).discord;

// Discord permission flags
const PERM_VIEW_CHANNEL = '1024';
// VIEW_CHANNEL + SEND_MESSAGES + MANAGE_THREADS + CREATE_PUBLIC_THREADS + SEND_MESSAGES_IN_THREADS
const PERM_BOT_CHANNEL = String(1024 + 2048 + 17179869184 + 34359738368 + 274877906944);

/** Makes an authenticated bot API call to Discord. Returns Response. */
export async function discordBotFetch(
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const token = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
  return fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      Authorization: `Bot ${token}`,
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
}

/** Fetches the ID of the bot's managed role in the guild (created automatically by Discord when the bot is added). */
async function getBotRoleId(guildId: string): Promise<string | null> {
  const meRes = await discordBotFetch('/users/@me');
  if (!meRes.ok) { console.error('[discord] getBotRoleId /users/@me', meRes.status); return null; }
  const me = await meRes.json();
  const botUserId: string = me.id;

  const rolesRes = await discordBotFetch(`/guilds/${guildId}/roles`);
  if (!rolesRes.ok) { console.error('[discord] getBotRoleId /guilds/roles', rolesRes.status); return null; }
  const roles: { id: string; managed: boolean; tags?: { bot_id?: string } }[] = await rolesRes.json();
  const botRole = roles.find(r => r.managed && r.tags?.bot_id === botUserId);
  return botRole?.id ?? null;
}

/** Create a Discord channel category. Returns the category ID or null on error. */
export async function createDiscordCategory(
  guildId: string,
  name: string,
): Promise<string | null> {
  const res = await discordBotFetch(`/guilds/${guildId}/channels`, 'POST', {
    name,
    type: 4, // GUILD_CATEGORY
  });
  if (!res.ok) { console.error('[discord] createCategory', res.status, await res.text()); return null; }
  const data = await res.json();
  return data.id ?? null;
}

/** Create a Discord Forum channel under a category with role-based permissions.
 *  allowedRoleIds: roles that MAY see the channel.
 *  guildId is used for the @everyone denial. */
// Default configuration for all forum channels.
// emoji_id must be null (not omitted) for unicode emojis in the Discord API.
const LESSON_EMOJI = '📖';
const forumConfig = (language: string) => {
  const t = textsIn(language);
  return {
    topic: t.forumTopic,
    available_tags: [
      { name: t.tagLesson, emoji_name: LESSON_EMOJI, emoji_id: null, moderated: true }, // moderated=true: only the bot sets it
      { name: t.tagQuestion, emoji_name: '🙋', emoji_id: null, moderated: false },
      { name: t.tagInsight, emoji_name: '💡', emoji_id: null, moderated: false },
      { name: t.tagHelp, emoji_name: '🤝', emoji_id: null, moderated: false },
    ],
    default_reaction_emoji: { emoji_name: '👍', emoji_id: null },
  };
};

interface ForumTag { id: string; name: string; moderated?: boolean; emoji_name?: string | null }
/** The tag of the lesson threads. Its name depends on the language, so it is known by its emoji. */
const lessonTagOf = (tags: ForumTag[] | undefined) => tags?.find((t) => t.moderated && t.emoji_name === LESSON_EMOJI) ?? tags?.find((t) => t.moderated);

/** Returns { channelId, lessonTagId } — lessonTagId is needed to tag lesson threads. */
export async function createDiscordForumChannel(
  guildId: string,
  name: string,
  parentId: string,
  allowedRoleIds: string[],
  language: string,
): Promise<{ channelId: string | null; lessonTagId: string | null }> {
  const botRoleId = await getBotRoleId(guildId);
  const permissionOverwrites = [
    { id: guildId, type: 0, allow: '0', deny: PERM_VIEW_CHANNEL }, // @everyone: deny
    ...allowedRoleIds.map(id => ({ id, type: 0, allow: PERM_VIEW_CHANNEL, deny: '0' })),
    // Give the bot VIEW_CHANNEL via its managed role — other permissions are handled at guild level
    ...(botRoleId ? [{ id: botRoleId, type: 0, allow: PERM_VIEW_CHANNEL, deny: '0' }] : []),
  ];
  const res = await discordBotFetch(`/guilds/${guildId}/channels`, 'POST', {
    name,
    type: 15, // GUILD_FORUM
    parent_id: parentId,
    permission_overwrites: permissionOverwrites,
    default_auto_archive_duration: 10080, // 7 days
    ...forumConfig(language),
  });
  if (!res.ok) {
    console.error('[discord] createForumChannel', res.status, await res.text());
    return { channelId: null, lessonTagId: null };
  }
  const data = await res.json();
  return { channelId: data.id ?? null, lessonTagId: lessonTagOf(data.available_tags)?.id ?? null };
}

/**
 * Update the forum configuration on an existing channel (guidelines, reaction, and the tags if it has none).
 * Tags that are there are kept as they are, whatever their language: a renamed or replaced tag disappears from the
 * threads that have it. Returns lessonTagId if there is one.
 */
export async function updateDiscordForumConfig(channelId: string, language: string): Promise<{ ok: boolean; lessonTagId: string | null }> {
  const failed = async (what: string, res: Response) => {
    console.error(`[discord] ${what}`, res.status, await res.text());
    return { ok: false, lessonTagId: null };
  };
  const now = await discordBotFetch(`/channels/${channelId}`);
  if (!now.ok) return failed('readForumConfig', now);
  const existing = ((await now.json()).available_tags ?? []) as ForumTag[];
  const { available_tags, ...config } = forumConfig(language);
  const hasLessonTag = !!lessonTagOf(existing);
  const tags = existing.length === 0 ? available_tags : hasLessonTag ? null : [available_tags[0], ...existing].slice(0, 20);
  const res = await discordBotFetch(`/channels/${channelId}`, 'PATCH', { ...config, ...(tags ? { available_tags: tags } : {}) });
  if (!res.ok) return failed('updateForumConfig', res);
  const data = await res.json();
  return { ok: true, lessonTagId: lessonTagOf(data.available_tags ?? existing)?.id ?? null };
}

/** Add a role permission (VIEW_CHANNEL) to an existing channel. */
export async function addRolePermissionToChannel(
  channelId: string,
  roleId: string,
): Promise<boolean> {
  const res = await discordBotFetch(
    `/channels/${channelId}/permissions/${roleId}`,
    'PUT',
    { type: 0, allow: PERM_VIEW_CHANNEL, deny: '0' },
  );
  if (!res.ok) { console.error('[discord] addRolePermission', res.status, await res.text()); return false; }
  return true;
}

/** Create a Discord role in a guild. Returns the role ID or null on error. */
export async function createDiscordRole(
  guildId: string,
  name: string,
): Promise<string | null> {
  const res = await discordBotFetch(`/guilds/${guildId}/roles`, 'POST', {
    name,
    permissions: '0',
    mentionable: false,
    hoist: false,
  });
  if (!res.ok) { console.error('[discord] createRole', res.status, await res.text()); return null; }
  const data = await res.json();
  return data.id ?? null;
}

/** Create a thread in a Discord Forum channel. Returns the thread ID or null on error. */
export async function createDiscordForumThread(
  channelId: string,
  name: string,
  language: string,
  appliedTagIds?: string[],
): Promise<string | null> {
  const body: Record<string, unknown> = {
    name: name.slice(0, 100), // Discord max thread name length
    auto_archive_duration: 10080,
    message: {
      content: fill(textsIn(language).threadWelcome, { name }),
    },
  };
  if (appliedTagIds?.length) body.applied_tags = appliedTagIds;
  const res = await discordBotFetch(`/channels/${channelId}/threads`, 'POST', body);
  if (!res.ok) {
    const errText = await res.text();
    console.error(`[discord] createForumThread "${name}" status=${res.status}:`, errText);
    return null;
  }
  const data = await res.json();
  return data.id ?? null;
}

/** Assign a role to a guild member. */
export async function assignGuildRole(
  guildId: string,
  discordUserId: string,
  roleId: string,
): Promise<boolean> {
  const res = await discordBotFetch(
    `/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`,
    'PUT',
  );
  if (!res.ok && res.status !== 204) {
    console.error('[discord] assignGuildRole', res.status, await res.text());
    return false;
  }
  return true;
}

/** Remove a role from a guild member. */
export async function removeGuildRole(
  guildId: string,
  discordUserId: string,
  roleId: string,
): Promise<boolean> {
  const res = await discordBotFetch(
    `/guilds/${guildId}/members/${discordUserId}/roles/${roleId}`,
    'DELETE',
  );
  if (!res.ok && res.status !== 204) {
    console.error('[discord] removeGuildRole', res.status, await res.text());
    return false;
  }
  return true;
}

/** Short wait to avoid Discord rate limits between API calls. */
export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Send an embed message to a Discord channel via bot token.
 * Returns true on success, false on error (logs but never throws).
 */
export async function sendDiscordChannelEmbed(
  channelId: string,
  embed: { title: string; description: string; color?: number },
): Promise<boolean> {
  const token = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
  if (!token || !channelId) {
    console.warn('[discord] DISCORD_BOT_TOKEN or channelId is missing');
    return false;
  }

  try {
    const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        embeds: [{
          ...embed,
          color: embed.color ?? 0x3d664b,
          timestamp: new Date().toISOString(),
        }],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error(`[discord] ${res.status}:`, errText);
      return false;
    }
    return true;
  } catch (e) {
    console.error('[discord] fetch error:', e);
    return false;
  }
}

/**
 * Format a user reference for a Discord embed.
 * If discord_user_id exists → mention (<@id>), otherwise name (email).
 */
export function discordUserRef(p: {
  discord_user_id?: string;
  user_name?: string;
  name?: string;
  user_email?: string;
  email?: string;
}): string {
  if (p.discord_user_id) return `<@${p.discord_user_id}>`;
  const name = p.user_name || p.name || '';
  const email = p.user_email || p.email || '';
  if (name && email) return `**${name}** (${email})`;
  return name || email || textsIn(adminMailLang()).unknown;
}

/**
 * Build a Discord embed for an admin notification based on type and payload.
 */
export function buildAdminDiscordEmbed(
  type: string,
  p: Record<string, string>,
): { title: string; description: string; color: number } {
  const t = textsIn(adminMailLang());
  const user = discordUserRef(p);
  const green = 0x3d664b;
  const amount = p.amount_cents && p.currency
    ? ` (${(parseInt(p.amount_cents) / 100).toFixed(0)} ${p.currency.toUpperCase()})`
    : '';
  const embed = (title: string, text: string, values: Record<string, string>) =>
    ({ title, description: fill(text, { user, ...values }), color: green });

  switch (type) {
    case 'new_user':
      return embed(`👤 ${t.newUser}`, t.newUserText, {});
    case 'new_enrollment':
      return embed(`🎉 ${t.newEnrollment}`, t.bought, { title: p.course_name ?? p.course_id ?? t.course, amount });
    case 'new_review': {
      const rating = parseInt(p.rating ?? '0');
      return embed(`💬 ${t.newReview}`, t.newReviewText, { title: p.course_name ?? p.course_id ?? t.course, stars: rating > 0 ? ' ' + '⭐'.repeat(rating) : '' });
    }
    case 'new_reflection':
      return embed(`📝 ${t.newReflection}`, t.newReflectionText, { title: p.lesson_title ?? t.lesson });
    case 'new_booking':
      return embed(`📋 ${t.newBooking}`, t.newBookingText, { title: p.service_name ?? t.service });
    case 'new_event_signup':
      return embed(`📅 ${t.newEvent}`, t.newEventText, { title: p.event_title ?? t.event, date: p.event_date ? ` (${p.event_date})` : '' });
    case 'new_discord_comment':
      return embed(`💬 ${t.newComments}`, t.newCommentsText, {
        title: p.post_title ?? t.post, count: p.message_count ?? '?', link: p.channel_url ? ` — [${t.open}](${p.channel_url})` : '',
      });
    case 'new_service_purchase':
      return embed(`🛒 ${t.newPurchase}`, t.bought, { title: p.service_name ?? t.service, amount });

    default:
      return {
        title: `🔔 ${type}`,
        description: JSON.stringify(p).slice(0, 200),
        color: green,
      };
  }
}
