import DOMPurify from 'dompurify';
import { embedProviderFor, embedSandboxFor, isTrustedEmbedSrc, privacyEmbedSrc } from '@/lib/videoEmbed';
import { isEmbedAllowed } from '@/lib/embedConsent';
import { currentPath } from '@/lib/routes';
import { markLazyImages, type LazyImageMode } from '@/lib/lazyImages';
import { EMBED_CONSENT_ATTR, buildEmbedGate, stripEmbedGateAttrs } from '@/lib/embedGate';

/** Fields that could ask the reader for something, such as a password. Checklists keep their checkboxes. */
const FORBID_TAGS = ['form', 'textarea', 'select', 'option', 'optgroup', 'datalist'];

/** Class names in the app's own stylesheet that lift an element out of the text. */
const OVERLAY_CLASS = /(^|:)-?!?(fixed|sticky|absolute)!?$/;

/**
 * Lesson and page HTML stays in its place on the page: it can't cover the site, for example with a login box of its own.
 * The one element that may be positioned is an iframe in a `position: relative` box, the usual way to give a film its
 * proportions (only providers in EMBED_RULES are shown).
 */
function keepInPlace(root: DocumentFragment): void {
  root.querySelectorAll('input').forEach((el) => { if (el.getAttribute('type')?.toLowerCase() !== 'checkbox') el.remove(); });
  root.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    const position = el.style.position.toLowerCase();
    if (!position || position === 'static' || position === 'relative') return;
    if (position === 'absolute' && el.tagName === 'IFRAME' && el.parentElement?.style.position === 'relative') return;
    el.style.removeProperty('position');
  });
  root.querySelectorAll('[class]').forEach((el) => {
    const names = el.getAttribute('class')!.split(/\s+/);
    const kept = names.filter((name) => !OVERLAY_CLASS.test(name));
    if (kept.length !== names.length) el.setAttribute('class', kept.join(' '));
  });
}

/**
 * The sanitising of imported HTML. The same DOMPurify defaults as AppLesson,
 * plus the RichTextEditor's raw-html block: the editor decodes `data-html` (base64 of
 * URL-encoded HTML) and renders it without sanitising of its own. The default settings
 * let `data-*` through, so the blocks must be decoded, sanitised and re-encoded
 * here, otherwise an `<img onerror>` runs in the admin's session when the lesson is opened
 * in the editor.
 */
export function cleanLessonHtml(html: string | null | undefined): string | null | undefined {
  if (!html) return html;
  const outer = DOMPurify.sanitize(html, { FORBID_TAGS });
  // <template> is inert: nothing runs or loads while we walk the tree.
  const tpl = document.createElement('template');
  tpl.innerHTML = outer;
  stripEmbedGateAttrs(tpl.content);
  tpl.content.querySelectorAll('[data-html]').forEach((el) => {
    const encoded = el.getAttribute('data-html');
    if (el.getAttribute('data-type') !== 'raw-html' || !encoded) {
      el.removeAttribute('data-html');
      return;
    }
    try {
      const inner = decodeURIComponent(atob(encoded));
      const safe = DOMPurify.sanitize(inner, { FORBID_TAGS, FORBID_ATTR: ['data-html'] });
      const block = document.createElement('template');
      block.innerHTML = safe;
      keepInPlace(block.content);
      el.setAttribute('data-html', btoa(encodeURIComponent(block.innerHTML)));
    } catch {
      el.removeAttribute('data-html');
    }
  });
  keepInPlace(tpl.content);
  return tpl.innerHTML;
}

/**
 * The sanitising when DISPLAYING lesson HTML (AppLesson, the editor's raw-html preview).
 * The same DOMPurify basis as `cleanLessonHtml`, plus:
 * - iframes are allowed only if they point to permitted https embeds (list in
 *   `src/lib/videoEmbed.ts`: video, Spotify, Cal.com, Calendly, Google Maps etc.; others are removed), with a fixed list of permitted attributes,
 * - `target="_blank"` on links is kept (with rel="noopener noreferrer"),
 * - `data-html` (the raw-html block's encoded copy) is removed: nothing in the display reads it,
 *   and the content is already shown as ordinary HTML in the block's children.
 * Empty input gives an empty string.
 *
 * `lazyImages` is off by default: the result is also saved (`rawHtmlToElement`) and
 * exported (Common Cartridge, Markdown), and must not change there.
 */
const ALLOWED_EMBED_FEATURES = ['autoplay', 'encrypted-media', 'fullscreen', 'picture-in-picture', 'clipboard-write'];

export function renderLessonHtml(html: string | null | undefined, opts: { gate?: boolean; lazyImages?: LazyImageMode } = {}): string {
  if (!html) return '';
  const outer = DOMPurify.sanitize(html, {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'scrolling', 'target'],
    FORBID_TAGS,
    FORBID_ATTR: ['data-html'],
  });
  const tpl = document.createElement('template');
  tpl.innerHTML = outer;
  keepInPlace(tpl.content);
  stripEmbedGateAttrs(tpl.content); // only placeholders made below may exist
  // target="_blank" is let through (the RichTextEditor writes it on external links) but
  // always with noopener/noreferrer; other target values are removed.
  tpl.content.querySelectorAll('[target]').forEach((el) => {
    if (el.tagName === 'A' && el.getAttribute('target') === '_blank') {
      el.setAttribute('rel', 'noopener noreferrer');
    } else {
      el.removeAttribute('target');
    }
  });
  tpl.content.querySelectorAll('iframe').forEach((el) => {
    const src = el.getAttribute('src');
    if (!isTrustedEmbedSrc(src)) el.remove();
    else {
      if (src!.trim().startsWith('//')) el.setAttribute('src', `https:${src!.trim()}`);
      // YouTube via youtube-nocookie.com, dnt=1 for Vimeo; saved URLs are rewritten here.
      const finalSrc = privacyEmbedSrc(el.getAttribute('src')!.trim());
      el.setAttribute('src', finalSrc);
      const sandbox = embedSandboxFor(finalSrc);
      if (sandbox) {
        el.setAttribute('sandbox', sandbox);
        // Third-party embeds may only ask for a short list of features (never camera, microphone, location, payment).
        const allowed = (el.getAttribute('allow') ?? '')
          .split(';').map((x) => x.trim()).filter((x) => ALLOWED_EMBED_FEATURES.includes(x.split(/\s+/)[0]));
        if (allowed.length) el.setAttribute('allow', allowed.join('; '));
        else el.removeAttribute('allow');
      } else el.removeAttribute('sandbox');
      // Public views: click-to-load instead of loading the provider straight away.
      const provider = opts.gate ? embedProviderFor(finalSrc) : null;
      if (provider?.needsConsent && !isEmbedAllowed(provider.id)) {
        el.replaceWith(buildEmbedGate(document, el, finalSrc));
      } else if (provider?.needsConsent) {
        // Shown only because of a saved choice: mark it so a withdrawal can put the placeholder back.
        el.setAttribute(EMBED_CONSENT_ATTR, provider.id);
      }
    }
  });
  // An <img> without an alt attribute fails WCAG 1.1.1 (axe image-alt); stored HTML may lack it.
  // An empty alt marks it decorative, so authors who add alt text keep it.
  tpl.content.querySelectorAll('img:not([alt])').forEach((el) => el.setAttribute('alt', ''));
  // Shown to visitors: saved links with an old address lead straight to the new one.
  if (opts.gate) tpl.content.querySelectorAll('a[href^="/"]').forEach((el) => el.setAttribute('href', currentPath(el.getAttribute('href')!)));
  if (opts.lazyImages) markLazyImages(tpl.content, opts.lazyImages);
  return tpl.innerHTML;
}

/**
 * General name for the same display sanitising: use it for all HTML from the database
 * that is rendered with `dangerouslySetInnerHTML` (blog, services, about page, campaigns,
 * events etc.). Iframes that require consent become click-to-load surfaces and
 * images after the first one load when needed. For display only.
 * Do not build sanitising of your own per page; `lintDangerousHtml.test.ts`
 * warns about unsanitised uses.
 */
export function renderSafeHtml(html: string | null | undefined, lazyImages: LazyImageMode = 'after-first'): string {
  return renderLessonHtml(html, { gate: true, lazyImages });
}

/**
 * The element saved for a raw-html block. `data-html` carries the original (what the
 * editor reads back); the children are the SANITISED copy that is displayed. Unsanitised
 * innerHTML must never be set here: an <img onerror> loads even in a
 * detached element, and getHTML() runs on opening and on every change.
 */
export function rawHtmlToElement(html: string): HTMLElement {
  const div = document.createElement('div');
  div.setAttribute('data-type', 'raw-html');
  try {
    div.setAttribute('data-html', btoa(encodeURIComponent(html)));
  } catch {
    /* ignore */
  }
  div.innerHTML = renderLessonHtml(html);
  return div;
}
