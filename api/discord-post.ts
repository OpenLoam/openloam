import type { VercelRequest, VercelResponse } from './_http.js';
import { authenticate } from './_auth.js';
import { sendNotConfigured } from './_integration.js';
import { createClient } from '@supabase/supabase-js';
import { loadSiteLanguages, postPath } from './_blogPath.js';

const DISCORD_API = 'https://discord.com/api/v10';

/** Converts TipTap/HTML to Discord Markdown */
function htmlToMarkdown(html: string): string {
  return html
    // Headings
    .replace(/<h1[^>]*>(.*?)<\/h1>/gis, '\n# $1\n')
    .replace(/<h2[^>]*>(.*?)<\/h2>/gis, '\n## $1\n')
    .replace(/<h3[^>]*>(.*?)<\/h3>/gis, '\n### $1\n')
    // Bold and italic
    .replace(/<strong[^>]*>(.*?)<\/strong>/gis, '**$1**')
    .replace(/<b[^>]*>(.*?)<\/b>/gis, '**$1**')
    .replace(/<em[^>]*>(.*?)<\/em>/gis, '*$1*')
    .replace(/<i[^>]*>(.*?)<\/i>/gis, '*$1*')
    .replace(/<s[^>]*>(.*?)<\/s>/gis, '~~$1~~')
    // Links
    .replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gis, '[$2]($1)')
    // Blockquote
    .replace(/<blockquote[^>]*>(.*?)<\/blockquote>/gis, (_, inner) =>
      inner.replace(/<[^>]+>/g, '').split('\n').map((l: string) => `> ${l.trim()}`).join('\n')
    )
    // Code blocks
    .replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gis, '\n```\n$1\n```\n')
    .replace(/<code[^>]*>(.*?)<\/code>/gis, '`$1`')
    // Lists
    .replace(/<li[^>]*>(.*?)<\/li>/gis, '\n- $1')
    .replace(/<\/ul>|<\/ol>/gi, '\n')
    .replace(/<ul[^>]*>|<ol[^>]*>/gi, '')
    // Line breaks and paragraphs
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<p[^>]*>/gi, '')
    // Remove remaining tags
    .replace(/<[^>]+>/g, '')
    // Clean up HTML entities
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    // Clean up excessive blank lines
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface BlogPostBody {
  mode: 'blog';
  title: string;
  excerpt?: string;
  slug: string;
  /** The post's language, which its address follows. */
  lang?: string;
  cover_image_url?: string;
  /** The name of the thread, in the post's language. Left out ⇒ English. */
  thread_name?: string;
}

interface NewsletterBody {
  mode: 'newsletter';
  title: string;
  html?: string;   // HTML from TipTap (converted to Markdown)
  content?: string; // plain text fallback
  url?: string;    // optional link back to site
}

type RequestBody = BlogPostBody | NewsletterBody;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const auth = await authenticate(req);
  if (!auth) return res.status(401).json({ error: 'Unauthorized' });
  if (!auth.isAdmin) return res.status(403).json({ error: 'Forbidden' });

  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  const channelId = process.env.DISCORD_FORUM_CHANNEL_ID;

  if (!token || !guildId || !channelId) {
    return sendNotConfigured(res, 'discord');
  }

  const body = req.body as RequestBody;

  if (!body.title) {
    return res.status(400).json({ error: 'title is required' });
  }

  let messageContent: string;

  if (!body.mode || body.mode === 'blog') {
    // Blog post: embed with title, excerpt and cover image
    const { slug, lang, excerpt, cover_image_url, thread_name } = body as BlogPostBody;
    if (!slug) return res.status(400).json({ error: 'slug is required for blog mode' });
    const languages = await loadSiteLanguages(createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!));
    const postUrl = `${process.env.VITE_SITE_URL ?? 'https://example.com'}${postPath({ slug, lang }, languages)}`;

    const embed: Record<string, unknown> = {
      title: body.title,
      description: excerpt ?? '',
      url: postUrl,
      color: 0x3d664b,
      footer: { text: process.env.VITE_SITE_DOMAIN ?? 'example.com' },
    };
    if (cover_image_url) {
      embed.image = { url: cover_image_url };
    }

    const discordRes = await fetch(`${DISCORD_API}/channels/${channelId}/threads`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: (thread_name?.trim() || `New blog post: ${body.title}`).slice(0, 100), // Discord's limit
        message: {
          embeds: [embed],
        },
      }),
    });

    if (!discordRes.ok) {
      const err = await discordRes.text();
      return res.status(502).json({ error: 'Discord API error', details: err });
    }

    const thread = await discordRes.json() as { id: string };
    const discordUrl = `https://discord.com/channels/${guildId}/${thread.id}`;
    return res.status(200).json({ url: discordUrl });
  } else {
    // Newsletter: content directly in the forum post
    const { html, content, url } = body as NewsletterBody;
    if (!html && !content) return res.status(400).json({ error: 'html or content is required for newsletter mode' });

    // Convert HTML → Discord Markdown for readability
    const markdown = html ? htmlToMarkdown(html) : content!;

    const MAX = 1900;
    const parts: string[] = [];
    let remaining = markdown;
    while (remaining.length > 0) {
      parts.push(remaining.slice(0, MAX));
      remaining = remaining.slice(MAX);
    }
    messageContent = parts[0];
    if (url) messageContent += `\n\n🔗 <${url}>`;

    // Extra parts are sent as follow-up messages (see below)
    const discordRes = await fetch(`${DISCORD_API}/channels/${channelId}/threads`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: body.title, message: { content: messageContent } }),
    });

    if (!discordRes.ok) {
      const err = await discordRes.text();
      return res.status(502).json({ error: 'Discord API error', details: err });
    }

    const thread = await discordRes.json() as { id: string };

    // If the content is longer than 1900 characters: continue in follow-up messages
    for (let i = 1; i < parts.length; i++) {
      await fetch(`${DISCORD_API}/channels/${thread.id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: parts[i] }),
      });
    }

    const discordUrl = `https://discord.com/channels/${guildId}/${thread.id}`;
    return res.status(200).json({ url: discordUrl });
  }

}
