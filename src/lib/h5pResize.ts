import { isH5pEmbedSrc, isH5pOrigin } from '@/lib/videoEmbed';

/**
 * Automatic height for H5P embeds without an external script.
 *
 * `h5p-resizer.js` from h5p.com is removed by the sanitising and must not run (third-party
 * scripts would run with logged-in users' session). Here we instead listen
 * ourselves for `message` events.
 *
 * THE PROTOCOL IS NOT VERIFIED against h5p.com. It is based on the open `h5p-resizer.js`
 * as it is known:
 *   iframe -> parent  { context: 'h5p', action: 'hello' }
 *   parent -> iframe  { context: 'h5p', action: 'hello' }
 *   iframe -> parent  { context: 'h5p', action: 'prepareResize', scrollHeight, clientHeight }
 *   parent -> iframe  { context: 'h5p', action: 'resizePrepared' }
 *   iframe -> parent  { context: 'h5p', action: 'resize', scrollHeight }
 *
 * Security: a message is considered only if `event.origin` matches the H5P rule in
 * `EMBED_RULES` AND `event.source` is the `contentWindow` of an iframe in the document whose
 * src also matches the rule. The only things read from the data are `context`, `action` and a
 * validated height value. Replies to the iframe are fixed objects, sent to `event.source`
 * with `event.origin` as targetOrigin, never data from the page or the message.
 */

/** The highest height we accept; larger values are ignored (not clamped: an unreasonable value is probably wrong or hostile). */
export const MAX_EMBED_HEIGHT = 5000;

export function parseEmbedHeight(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const h = Math.ceil(value);
  return h > 0 && h <= MAX_EMBED_HEIGHT ? h : null;
}

function findH5pIframe(source: MessageEventSource | null): HTMLIFrameElement | null {
  if (!source) return null;
  for (const el of Array.from(document.querySelectorAll('iframe'))) {
    if (el.contentWindow === source && isH5pEmbedSrc(el.getAttribute('src'))) return el;
  }
  return null;
}

export function handleH5pMessage(event: MessageEvent): void {
  if (!isH5pOrigin(event.origin)) return;
  const data: unknown = event.data;
  if (typeof data !== 'object' || data === null) return;
  const { context, action, scrollHeight } = data as Record<string, unknown>;
  if (context !== 'h5p' || typeof action !== 'string') return;
  const iframe = findH5pIframe(event.source);
  if (!iframe) return;

  const reply = (replyAction: 'hello' | 'resizePrepared') => {
    (event.source as Window).postMessage({ context: 'h5p', action: replyAction }, event.origin);
  };

  if (action === 'hello') {
    reply('hello');
  } else if (action === 'prepareResize') {
    const h = parseEmbedHeight(scrollHeight);
    if (h !== null) iframe.style.height = `${h}px`;
    reply('resizePrepared');
  } else if (action === 'resize') {
    const h = parseEmbedHeight(scrollHeight);
    if (h !== null) iframe.style.height = `${h}px`;
  }
}

/** Attaches the listener; returns a function that removes it. */
export function installH5pResizeListener(): () => void {
  window.addEventListener('message', handleH5pMessage);
  return () => window.removeEventListener('message', handleH5pMessage);
}
