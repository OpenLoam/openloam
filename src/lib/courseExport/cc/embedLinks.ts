import { safeHttpUrl } from './xml';

/** Watchable link for a permitted embed (YouTube, Vimeo, Bunny); otherwise the embed URL itself. Null if it is not http(s). */
export function watchUrlForEmbed(src: string | null | undefined): string | null {
  const safe = safeHttpUrl(src);
  if (!safe) return null;
  const u = new URL(safe);
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = u.pathname.match(/^\/embed\/([A-Za-z0-9_-]{11})\/?$/)?.[1];
    if (id) return `https://www.youtube.com/watch?v=${id}`;
  }
  if (host === 'player.vimeo.com') {
    const id = u.pathname.match(/^\/video\/(\d+)\/?$/)?.[1];
    if (id) return `https://vimeo.com/${id}`;
  }
  if (host === 'iframe.mediadelivery.net' || host === 'player.mediadelivery.net') {
    const m = u.pathname.match(/^\/embed\/(\d+)\/([0-9a-f-]{36})\/?$/i);
    if (m) return `https://iframe.mediadelivery.net/play/${m[1]}/${m[2]}`;
  }
  return safe;
}

const VIDEO_HOSTS = /(^|\.)(youtube(-nocookie)?\.com|vimeo\.com|mediadelivery\.net|bunnycdn\.com)$/;

export function isVideoEmbed(src: string | null | undefined): boolean {
  const safe = safeHttpUrl(src);
  return !!safe && VIDEO_HOSTS.test(new URL(safe).hostname);
}

/**
 * Adds an ordinary link directly after each iframe in (already sanitised) HTML, so that
 * LMSs that remove iframes still show a link. The link is built with the DOM API (nothing is escaped by hand).
 */
export function addLinksAfterIframes(html: string, labels: { video: string; embed: string }): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('iframe').forEach((frame) => {
    const src = frame.getAttribute('src');
    const href = watchUrlForEmbed(src);
    if (!href) return;
    const p = document.createElement('p');
    const a = document.createElement('a');
    a.setAttribute('href', href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.textContent = isVideoEmbed(src) ? labels.video : labels.embed;
    p.appendChild(a);
    frame.after(p);
  });
  return tpl.innerHTML;
}
