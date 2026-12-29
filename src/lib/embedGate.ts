import i18n from 'i18next';
import { EMBED_CONSENT_EVENT, allowEmbedProvider, isEmbedAllowed } from '@/lib/embedConsent';
import { embedProviderFor, embedSandboxFor, isTrustedEmbedSrc, privacyEmbedSrc } from '@/lib/videoEmbed';

/**
 * Click-to-load for embeds inside sanitized HTML.
 *
 * `renderLessonHtml(html, { gate: true })` replaces every consent-requiring iframe with a
 * placeholder built by `buildEmbedGate`. The placeholder only carries data attributes;
 * the delegated click handler in `installEmbedGateListener` rebuilds the iframe on click.
 * Nothing is trusted from the DOM: the src is checked against `EMBED_RULES`
 * (`isTrustedEmbedSrc`) again, and sandbox and `allow` are recomputed, never copied.
 * So the click can never activate anything the sanitizer would not have kept.
 */

export const EMBED_GATE_ATTR = 'data-embed-gate';
/**
 * Marks an iframe that is on the page only because of a saved "always allow" choice
 * (rendered directly, or activated with the "always" button). When that choice is
 * withdrawn, `revokeEmbeds` turns these iframes back into placeholders.
 * One-time loads ("Load content") are not marked: no saved choice is withdrawn for them.
 */
export const EMBED_CONSENT_ATTR = 'data-embed-consent';

const ALLOWED_FEATURES = ['autoplay', 'encrypted-media', 'fullscreen', 'picture-in-picture', 'clipboard-write'];

function tr(key: string, vars: Record<string, string>): string {
  return String(i18n.t(`common:embedGate.${key}`, vars));
}

/** Removes every data-embed* attribute, so only placeholders made by `buildEmbedGate` can exist. */
export function stripEmbedGateAttrs(root: ParentNode): void {
  root.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) if (a.name.startsWith('data-embed')) el.removeAttribute(a.name);
  });
}

/** Builds the placeholder that replaces an iframe (already validated by the caller) until the visitor clicks. */
export function buildEmbedGate(doc: Document, iframe: Element, src: string): HTMLElement {
  const provider = embedProviderFor(src)!;
  const title = (iframe.getAttribute('title') ?? '').slice(0, 200);
  const vars = { provider: provider.label, title: title || provider.label };

  const box = doc.createElement('div');
  box.setAttribute(EMBED_GATE_ATTR, '');
  box.setAttribute('data-embed-src', src);
  box.setAttribute('data-embed-provider', provider.id);
  box.setAttribute('data-embed-title', title);
  const allow = (iframe.getAttribute('allow') ?? '').split(';').map((x) => x.trim())
    .filter((x) => ALLOWED_FEATURES.includes(x.split(/\s+/)[0])).join('; ');
  if (allow) box.setAttribute('data-embed-allow', allow);
  const h = Number.parseInt(iframe.getAttribute('height') ?? '', 10);
  if (h > 0 && h <= 5000) box.setAttribute('data-embed-height', String(h));
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', tr('title', vars));
  box.className = 'not-prose my-4 flex w-full min-h-[200px] flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted p-4 text-center text-sm text-foreground';

  const heading = doc.createElement('p');
  heading.className = 'font-medium';
  heading.textContent = tr('title', vars);
  const text = doc.createElement('p');
  text.className = 'max-w-md text-muted-foreground';
  text.textContent = tr('text', vars);

  const load = doc.createElement('button');
  load.type = 'button';
  load.setAttribute('data-embed-action', 'load');
  load.setAttribute('aria-label', tr('openAria', vars));
  load.className = 'rounded-md bg-primary px-4 py-2 text-primary-foreground hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  load.textContent = tr('load', vars);
  const always = doc.createElement('button');
  always.type = 'button';
  always.setAttribute('data-embed-action', 'always');
  always.className = 'underline hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2';
  always.textContent = tr('always', vars);

  box.append(heading, text, load, always);
  return box;
}

/** Replaces a placeholder with its iframe, after re-checking everything against the embed rules. */
export function activateEmbedGate(box: HTMLElement, opts: { remembered?: boolean } = {}): boolean {
  const rawSrc = box.getAttribute('data-embed-src');
  if (!isTrustedEmbedSrc(rawSrc)) return false;
  // A placeholder is data attributes only, so re-apply nocookie/dnt here (a forged one must not bypass them).
  const src = privacyEmbedSrc(rawSrc!.trim());
  if (!isTrustedEmbedSrc(src)) return false;
  const iframe = box.ownerDocument.createElement('iframe');
  iframe.setAttribute('src', src);
  const title = box.getAttribute('data-embed-title');
  if (title) iframe.setAttribute('title', title);
  const sandbox = embedSandboxFor(src);
  if (sandbox) iframe.setAttribute('sandbox', sandbox);
  const allow = (box.getAttribute('data-embed-allow') ?? '').split(';').map((x) => x.trim())
    .filter((x) => ALLOWED_FEATURES.includes(x.split(/\s+/)[0])).join('; ');
  if (allow) iframe.setAttribute('allow', allow);
  iframe.setAttribute('allowfullscreen', '');
  iframe.setAttribute('loading', 'lazy');
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  const height = Number.parseInt(box.getAttribute('data-embed-height') ?? '', 10);
  iframe.style.width = '100%';
  if (height > 0 && height <= 5000) iframe.style.height = `${height}px`;
  else iframe.style.aspectRatio = '16 / 9';
  iframe.style.border = '0';
  const provider = embedProviderFor(src);
  if (opts.remembered && provider) iframe.setAttribute(EMBED_CONSENT_ATTR, provider.id);
  box.replaceWith(iframe);
  return true;
}

/**
 * Turns every iframe marked with `EMBED_CONSENT_ATTR` whose provider is no longer allowed
 * back into a placeholder. The src is checked against the embed rules again, and
 * the placeholder is built by `buildEmbedGate`, exactly as at render time.
 */
export function revokeEmbeds(root: ParentNode = document): number {
  let n = 0;
  root.querySelectorAll<HTMLIFrameElement>(`iframe[${EMBED_CONSENT_ATTR}]`).forEach((iframe) => {
    const src = iframe.getAttribute('src');
    const provider = embedProviderFor(src);
    if (provider && isEmbedAllowed(provider.id)) return;
    if (!isTrustedEmbedSrc(src) || !provider) { iframe.remove(); n++; return; }
    // Activated iframes carry their height as a style; give it back to buildEmbedGate as an attribute.
    const styleHeight = Number.parseInt(iframe.style.height, 10);
    if (!iframe.getAttribute('height') && styleHeight > 0) iframe.setAttribute('height', String(styleHeight));
    iframe.replaceWith(buildEmbedGate(iframe.ownerDocument, iframe, src!.trim()));
    n++;
  });
  return n;
}

/** One document-level click handler for all placeholders (they live inside dangerouslySetInnerHTML). */
export function installEmbedGateListener(): () => void {
  const onClick = (event: MouseEvent) => {
    const target = event.target as Element | null;
    const button = target?.closest?.('[data-embed-action]');
    const box = button?.closest?.(`[${EMBED_GATE_ATTR}]`) as HTMLElement | null;
    if (!button || !box) return;
    if (button.getAttribute('data-embed-action') === 'always') {
      const provider = box.getAttribute('data-embed-provider');
      if (provider && embedProviderFor(box.getAttribute('data-embed-src'))?.id === provider) {
        allowEmbedProvider(provider);
        // Also activate the other placeholders from the same provider on the page.
        document.querySelectorAll<HTMLElement>(`[${EMBED_GATE_ATTR}][data-embed-provider="${provider}"]`).forEach((el) => {
          if (el !== box) activateEmbedGate(el, { remembered: true });
        });
        activateEmbedGate(box, { remembered: true });
        return;
      }
    }
    activateEmbedGate(box);
  };
  // A withdrawn choice takes effect on the page straight away, not only after a reload.
  const onConsent = () => { revokeEmbeds(); };
  document.addEventListener('click', onClick);
  window.addEventListener(EMBED_CONSENT_EVENT, onConsent);
  return () => {
    document.removeEventListener('click', onClick);
    window.removeEventListener(EMBED_CONSENT_EVENT, onConsent);
  };
}
