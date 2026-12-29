import TurndownService from 'turndown';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { ALLOWED_EXTENSIONS, extensionOf, mediaRegex, sha256Hex } from '@/lib/courseExport/assets';
import { renderLessonHtml } from '@/lib/courseExport/sanitize';
import { LIMITS } from '@/lib/courseExport/zip';
import { isTrustedEmbedSrc } from '@/lib/videoEmbed';
import { postStatus, type BlogPostExport } from './types';

/**
 * Markdown export of the blog: `posts/<slug>.md` with front matter,
 * `assets/<sha256>.<ext>` with images from the media bucket and a `README.md`.
 * The format is read by Hugo, Jekyll, Astro etc.
 */

/** Front matter value: JSON strings are valid YAML scalars and escape everything. */
function yamlString(value: string): string {
  return JSON.stringify(value);
}

function frontMatter(post: BlogPostExport, cover: string | null, now: Date): string {
  const status = postStatus(post, now);
  const date = status === 'future' ? post.scheduledPublishAt : (post.publishedAt ?? post.createdAt);
  const lines = ['---', `title: ${yamlString(post.title)}`];
  if (date) lines.push(`date: ${yamlString(new Date(date).toISOString())}`);
  lines.push(`slug: ${yamlString(post.slug)}`);
  lines.push(`lang: ${yamlString(post.lang)}`);
  lines.push(`draft: ${status !== 'publish'}`);
  if (status === 'future') lines.push('scheduled: true');
  if (post.excerpt?.trim()) lines.push(`description: ${yamlString(post.excerpt.trim())}`);
  if (cover) lines.push(`cover: ${yamlString(cover)}`);
  if (post.videoUrl) lines.push(`video: ${yamlString(post.videoUrl)}`);
  if (post.byline) lines.push(`author: ${yamlString(post.byline)}`);
  lines.push(post.tags.length ? 'tags:' : 'tags: []');
  for (const t of post.tags) lines.push(`  - ${yamlString(t.name)}`);
  lines.push('---');
  return lines.join('\n');
}

export function createTurndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  });
  // Embeds become a link (permitted sources only), other frames disappear.
  td.addRule('iframe', {
    filter: 'iframe',
    replacement: (_content, node) => {
      const src = (node as HTMLElement).getAttribute('src');
      return isTrustedEmbedSrc(src) ? `\n\n<${src}>\n\n` : '';
    },
  });
  td.remove(['script', 'style']);
  return td;
}

/** A post as Markdown. `urlMap` replaces media URLs (e.g. with `../assets/…`). */
export function postToMarkdown(
  post: BlogPostExport,
  opts: { mediaPrefix: string; urlMap?: Map<string, string>; now?: Date; turndown?: TurndownService },
): string {
  const map = (u: string) => opts.urlMap?.get(u) ?? u;
  const html = renderLessonHtml(post.body).replace(mediaRegex(opts.mediaPrefix), (hit) => map(hit));
  const cover = post.coverImageUrl ? map(post.coverImageUrl) : null;
  const body = (opts.turndown ?? createTurndown()).turndown(html);
  return `${frontMatter(post, cover, opts.now ?? new Date())}\n\n${body.trim()}\n`;
}

/** Safe file name from a slug (slugs are already a–z0–9-, but the export does not trust that). */
export function markdownFileName(slug: string, used: Set<string>): string {
  const base = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'post';
  let name = base;
  for (let i = 2; used.has(name); i++) name = `${base}-${i}`;
  used.add(name);
  return `posts/${name}.md`;
}

export function collectPostMediaUrls(posts: BlogPostExport[], mediaPrefix: string): string[] {
  const found = new Set<string>();
  const re = mediaRegex(mediaPrefix);
  for (const p of posts) {
    if (p.coverImageUrl?.startsWith(mediaPrefix)) found.add(p.coverImageUrl);
    for (const hit of p.body.match(re) ?? []) found.add(hit);
  }
  return [...found];
}

export type MarkdownReadmeLabels = {
  title: string;
  intro: string;
  notIncludedHeading: string;
  notIncluded: string[];
  keptAsLinksHeading: string;
};

export function buildReadme(labels: MarkdownReadmeLabels, keptAsLinks: string[]): string {
  const lines = [`# ${labels.title}`, '', labels.intro, '', `## ${labels.notIncludedHeading}`, ''];
  for (const item of labels.notIncluded) lines.push(`- ${item}`);
  if (keptAsLinks.length > 0) {
    lines.push('', `## ${labels.keptAsLinksHeading}`, '');
    for (const u of keptAsLinks) lines.push(`- <${u}>`);
  }
  return lines.join('\n') + '\n';
}

export type MarkdownExportResult = { zip: Uint8Array; assetCount: number; keptAsLinks: string[] };

/**
 * Packs the Markdown zip. Only the media bucket's objects are fetched (`isMedia`), with a
 * permitted file type and the same size limits as the course export; anything else remains as a link.
 */
export async function buildMarkdownZip(
  posts: BlogPostExport[],
  opts: {
    mediaPrefix: string;
    isMedia: (url: string) => boolean;
    readme: MarkdownReadmeLabels;
    fetchFn?: typeof fetch;
    mapLimit: <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) => Promise<R[]>;
    onProgress?: (done: number, total: number) => void;
    now?: Date;
  },
): Promise<MarkdownExportResult> {
  const fetchFn = opts.fetchFn ?? fetch;
  const urls = collectPostMediaUrls(posts, opts.mediaPrefix);
  const files: Zippable = {};
  const urlMap = new Map<string, string>();
  const keptAsLinks: string[] = [];
  let totalBytes = 0;
  let done = 0;
  opts.onProgress?.(done, urls.length);

  await opts.mapLimit(urls, 4, async (url) => {
    try {
      const ext = extensionOf(url);
      if (!(ext in ALLOWED_EXTENSIONS)) throw new Error('file type');
      if (!opts.isMedia(url)) throw new Error('not a media URL');
      const res = await fetchFn(url, { redirect: 'error', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength > LIMITS.maxFileBytes) throw new Error('too large');
      totalBytes += data.byteLength;
      if (totalBytes > LIMITS.maxTotalUnpackedBytes) throw new Error('export too large');
      const path = `assets/${await sha256Hex(data)}.${ext}`;
      files[path] = [data, { level: 0 }];
      urlMap.set(url, `../${path}`);
    } catch {
      keptAsLinks.push(url);
    } finally {
      opts.onProgress?.(++done, urls.length);
    }
  });

  const td = createTurndown();
  const used = new Set<string>();
  for (const post of posts) {
    // All paths (including the cover in front matter) are relative to the .md file in posts/.
    const md = postToMarkdown(post, { mediaPrefix: opts.mediaPrefix, urlMap, now: opts.now, turndown: td });
    files[markdownFileName(post.slug, used)] = [strToU8(md), { level: 6 }];
  }
  files['README.md'] = [strToU8(buildReadme(opts.readme, keptAsLinks.sort())), { level: 6 }];
  return { zip: zipSync(files), assetCount: urls.length - keptAsLinks.length, keptAsLinks };
}
