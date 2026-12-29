import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanLessonHtml, rawHtmlToElement, renderLessonHtml, renderSafeHtml } from '@/lib/courseExport/sanitize';
import { installPrintImageLoader } from '@/lib/lazyImages';

/** What the RichTextEditor saves for an image: a width in the style, no width/height attributes. */
const editorImg = (n: string) =>
  `<img src="https://x.se/${n}.png" alt="${n}" data-width="100%" style="width:100%;max-width:100%;display:block;">`;
const text = `<p>a</p>${editorImg('one')}<p>b</p>${editorImg('two')}<p>c</p>${editorImg('three')}`;

function loadingOf(html: string): (string | null)[] {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return Array.from(tpl.content.querySelectorAll('img')).map((i) => i.getAttribute('loading'));
}

describe('images in displayed text', () => {
  it('loads the first image at once and the others when needed', () => {
    expect(loadingOf(renderSafeHtml(text))).toEqual([null, 'lazy', 'lazy']);
  });

  it('loads every image when needed in a text further down the page', () => {
    expect(loadingOf(renderSafeHtml(text, 'all'))).toEqual(['lazy', 'lazy', 'lazy']);
  });

  it('accepts a width attribute, and keeps width and height', () => {
    const out = renderSafeHtml('<img src="https://x.se/a.png" alt="" width="600" height="400"><img src="https://x.se/b.png" alt="" width="300">', 'all');
    expect(loadingOf(out)).toEqual(['lazy', 'lazy']);
    expect(out).toContain('width="600" height="400"');
  });

  it('leaves images without a width alone: no space can be reserved for them', () => {
    const out = renderSafeHtml('<img src="https://x.se/a.png" alt=""><img src="https://x.se/b.png" alt="" style="max-width:100%"><img src="https://x.se/c.png" alt="" style="width:auto">', 'all');
    expect(loadingOf(out)).toEqual([null, null, null]);
  });

  it("keeps the author's own loading value", () => {
    expect(loadingOf(renderSafeHtml('<img src="https://x.se/a.png" alt="" width="10" loading="eager">', 'all'))).toEqual(['eager']);
  });

  it('changes nothing but the loading attribute', () => {
    expect(renderSafeHtml(text, 'all').split(' loading="lazy"').join('')).toBe(renderLessonHtml(text, { gate: true }));
  });
});

describe('saved and exported HTML is unchanged', () => {
  it('renderLessonHtml (Common Cartridge and Markdown export) adds nothing', () => {
    expect(renderLessonHtml(text)).not.toContain('loading');
  });

  it('cleanLessonHtml (saving, import) adds nothing', () => {
    expect(cleanLessonHtml(text)).not.toContain('loading');
  });

  it('the raw-html block that the editor saves adds nothing', () => {
    const el = rawHtmlToElement(text);
    expect(el.outerHTML).not.toContain('loading');
    expect(decodeURIComponent(atob(el.getAttribute('data-html')!))).toBe(text);
  });
});

describe('printing', () => {
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

  it('loads all waiting images on beforeprint, until the listener is removed', () => {
    const remove = installPrintImageLoader();
    document.body.innerHTML = renderSafeHtml(text, 'all');
    window.dispatchEvent(new Event('beforeprint'));
    expect(loadingOf(document.body.innerHTML)).toEqual(['eager', 'eager', 'eager']);

    remove();
    document.body.innerHTML = renderSafeHtml(text, 'all');
    window.dispatchEvent(new Event('beforeprint'));
    expect(loadingOf(document.body.innerHTML)).toEqual(['lazy', 'lazy', 'lazy']);
  });

  const press = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { key: 'p', cancelable: true, ...init });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it('holds the print shortcut back until the images have loaded or failed', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    const remove = installPrintImageLoader();
    document.body.innerHTML = renderSafeHtml(text, 'all');

    expect(press({ ctrlKey: true })).toBe(true);
    const [a, b, c] = Array.from(document.images);
    a.dispatchEvent(new Event('load'));
    b.dispatchEvent(new Event('error'));
    await Promise.resolve();
    expect(print).not.toHaveBeenCalled();
    c.dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(print).toHaveBeenCalledTimes(1));

    // Nothing is waiting any more: the browser handles the shortcut itself.
    expect(press({ ctrlKey: true })).toBe(false);
    remove();
  });

  it('ignores a keydown without a key (autofill)', () => {
    const errors = vi.fn();
    window.addEventListener('error', errors);
    const remove = installPrintImageLoader();
    window.dispatchEvent(new Event('keydown'));
    remove();
    window.removeEventListener('error', errors);
    expect(errors).not.toHaveBeenCalled();
  });

  it('an SVG is lazy only with both width and height', () => {
    const html = '<img src="https://x.test/a.svg" width="20"><img src="https://x.test/a.svg" width="20" height="20">';
    expect(loadingOf(renderSafeHtml(html, 'all'))).toEqual([null, 'lazy']);
  });

  it('leaves other shortcuts alone, also Ctrl+P on a Mac', () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false);
    const remove = installPrintImageLoader();
    document.body.innerHTML = renderSafeHtml(text, 'all');
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ metaKey: true, shiftKey: true })).toBe(false);
    platform.mockReturnValue('Win32');
    expect(press({ metaKey: true })).toBe(false);
    expect(press({})).toBe(false);
    remove();
  });
});
