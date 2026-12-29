import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanLessonHtml, renderLessonHtml, renderSafeHtml } from '@/lib/courseExport/sanitize';
import { EMBED_CONSENT_EVENT, allowEmbedProvider, clearEmbedConsent, getEmbedConsent, isEmbedAllowed, parseEmbedConsent } from '@/lib/embedConsent';
import { activateEmbedGate, installEmbedGateListener } from '@/lib/embedGate';

const YT = 'https://www.youtube.com/embed/dQw4w9WgXcQ';
const NOCOOKIE = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
const BUNNY = 'https://iframe.mediadelivery.net/embed/123/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const MAP = 'https://www.google.com/maps/embed?pb=abc';

function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host;
}

beforeEach(() => localStorage.clear());
afterEach(() => { document.body.innerHTML = ''; });

describe('embedConsent', () => {
  it('the parser tolerates a broken value and unknown provider names', () => {
    expect(parseEmbedConsent('inte json')).toEqual({ all: false, providers: [] });
    expect(parseEmbedConsent(null)).toEqual({ all: false, providers: [] });
    expect(parseEmbedConsent('{"providers":["youtube",5,"<x>"],"all":"ja"}')).toEqual({ all: false, providers: ['youtube'] });
  });

  it('saves the choice per provider and can revoke it', () => {
    let events = 0;
    window.addEventListener(EMBED_CONSENT_EVENT, () => { events += 1; });
    expect(isEmbedAllowed('youtube')).toBe(false);
    allowEmbedProvider('youtube');
    expect(isEmbedAllowed('youtube')).toBe(true);
    expect(isEmbedAllowed('vimeo')).toBe(false);
    clearEmbedConsent();
    expect(getEmbedConsent()).toEqual({ all: false, providers: [] });
    expect(events).toBe(2);
  });
});

describe('renderLessonHtml with gate (click to load)', () => {
  it('replaces iframes that require consent with a surface without an iframe', () => {
    const out = renderSafeHtml(`<p>a</p><iframe src="${YT}" title="Film"></iframe>`);
    expect(out).not.toContain('<iframe');
    expect(out).toContain('data-embed-gate');
    expect(out).toContain(`data-embed-src="${NOCOOKIE}"`);
    expect(out).toContain('<button');
  });

  it('loads Bunny directly and leaves other iframes untouched without a gate', () => {
    expect(renderSafeHtml(`<iframe src="${BUNNY}"></iframe>`)).toContain('<iframe');
    expect(renderLessonHtml(`<iframe src="${MAP}"></iframe>`)).toContain('<iframe');
  });

  it('shows the iframe directly when the provider is already allowed', () => {
    allowEmbedProvider('googlemaps');
    expect(renderSafeHtml(`<iframe src="${MAP}"></iframe>`)).toContain('<iframe');
    expect(renderSafeHtml(`<iframe src="${YT}"></iframe>`)).not.toContain('<iframe');
  });

  it('never lets disallowed iframes through, not even as a surface', () => {
    const out = renderSafeHtml('<iframe src="https://evil.example/x"></iframe><iframe src="javascript:alert(1)"></iframe>');
    expect(out).not.toContain('iframe');
    expect(out).not.toContain('data-embed-gate');
  });
});

describe('activateEmbedGate', () => {
  it('builds an iframe with sandbox for maps and without sandbox for video', () => {
    const host = mount(renderSafeHtml(`<iframe src="${MAP}" allow="camera; fullscreen"></iframe><iframe src="${YT}"></iframe>`));
    const [map, yt] = Array.from(host.querySelectorAll<HTMLElement>('[data-embed-gate]'));
    expect(activateEmbedGate(map)).toBe(true);
    expect(activateEmbedGate(yt)).toBe(true);
    const [a, b] = Array.from(host.querySelectorAll('iframe'));
    expect(a.getAttribute('src')).toBe(MAP);
    expect(a.getAttribute('sandbox')).toContain('allow-scripts');
    expect(a.getAttribute('allow')).toBe('fullscreen');
    expect(b.getAttribute('src')).toBe(NOCOOKIE);
    expect(b.hasAttribute('sandbox')).toBe(false);
  });

  it('activates nothing that does not pass the allowlist (tampered surface)', () => {
    const host = mount('<div data-embed-gate data-embed-src="https://evil.example/x"></div><div data-embed-gate data-embed-src="javascript:alert(1)"></div>');
    host.querySelectorAll<HTMLElement>('[data-embed-gate]').forEach((el) => expect(activateEmbedGate(el)).toBe(false));
    expect(host.querySelector('iframe')).toBeNull();
  });
});

describe('installEmbedGateListener', () => {
  it('Ladda innehållet activates a surface; Tillåt alltid saves the choice and activates the others from the same provider', () => {
    const off = installEmbedGateListener();
    const host = mount(renderSafeHtml(`<iframe src="${YT}"></iframe><iframe src="${YT}"></iframe><iframe src="${MAP}"></iframe>`));
    const gates = () => Array.from(host.querySelectorAll<HTMLElement>('[data-embed-gate]'));
    expect(gates()).toHaveLength(3);

    gates()[0].querySelector<HTMLButtonElement>('[data-embed-action="load"]')!.click();
    expect(host.querySelectorAll('iframe')).toHaveLength(1);
    expect(isEmbedAllowed('youtube')).toBe(false);

    gates()[0].querySelector<HTMLButtonElement>('[data-embed-action="always"]')!.click();
    expect(isEmbedAllowed('youtube')).toBe(true);
    expect(host.querySelectorAll('iframe')).toHaveLength(2);
    expect(gates()).toHaveLength(1); // the map still waits
    off();
  });
});

describe('forged surface', () => {
  const forged = '<div data-embed-gate data-embed-src="https://www.youtube.com/embed/abc" data-embed-provider="youtube"><button data-embed-action="load">x</button></div>';

  it('data-embed attributes in entered HTML are removed on display and saving', () => {
    expect(renderLessonHtml(forged)).not.toContain('data-embed');
    expect(renderSafeHtml(forged)).not.toContain('data-embed');
    expect(cleanLessonHtml(forged)).not.toContain('data-embed');
  });

  it('activation always rewrites to nocookie/dnt', () => {
    const host = mount('<div data-embed-gate data-embed-src="https://www.youtube.com/embed/abc"></div><div data-embed-gate data-embed-src="https://player.vimeo.com/video/1"></div>');
    host.querySelectorAll<HTMLElement>('[data-embed-gate]').forEach((el) => activateEmbedGate(el));
    const [a, b] = Array.from(host.querySelectorAll('iframe'));
    expect(a.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/abc');
    expect(b.getAttribute('src')).toBe('https://player.vimeo.com/video/1?dnt=1');
  });
});

describe('withdrawing the saved choice', () => {
  it('turns iframes activated with "always allow" back into placeholders on the same page', () => {
    const off = installEmbedGateListener();
    const host = mount(renderLessonHtml(`<iframe src="${YT}" height="300"></iframe><iframe src="${MAP}"></iframe><iframe src="${YT}"></iframe>`, { gate: true }));
    const always = host.querySelector<HTMLButtonElement>('[data-embed-action="always"]')!;
    always.click();
    expect(host.querySelectorAll('iframe[src^="https://www.youtube-nocookie.com"]').length).toBe(2);
    clearEmbedConsent();
    expect(host.querySelectorAll('iframe[src^="https://www.youtube-nocookie.com"]').length).toBe(0);
    const boxes = host.querySelectorAll('[data-embed-gate][data-embed-provider="youtube"]');
    expect(boxes.length).toBe(2);
    expect(boxes[0].getAttribute('data-embed-src')).toBe(NOCOOKIE);
    expect(boxes[0].getAttribute('data-embed-height')).toBe('300');
    off();
  });

  it('also reverts iframes rendered directly because the choice was saved', () => {
    const off = installEmbedGateListener();
    allowEmbedProvider('youtube');
    const host = mount(renderSafeHtml(`<iframe src="${YT}"></iframe>`));
    expect(host.querySelector('iframe')?.getAttribute('data-embed-consent')).toBe('youtube');
    clearEmbedConsent();
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelector('[data-embed-gate]')).not.toBeNull();
    off();
  });

  it('keeps one-time loads and Bunny (no consent needed) on the page', () => {
    const off = installEmbedGateListener();
    const host = mount(renderSafeHtml(`<iframe src="${YT}"></iframe><iframe src="${BUNNY}"></iframe>`));
    host.querySelector<HTMLButtonElement>('[data-embed-action="load"]')!.click();
    allowEmbedProvider('vimeo');
    clearEmbedConsent();
    expect(host.querySelectorAll('iframe').length).toBe(2);
    expect(host.querySelector('[data-embed-gate]')).toBeNull();
    off();
  });

  it('a stored data-embed-consent attribute is stripped and cannot be forged', () => {
    const html = renderSafeHtml(`<iframe src="${BUNNY}" data-embed-consent="youtube"></iframe>`);
    expect(html).not.toContain('data-embed-consent');
  });
});
