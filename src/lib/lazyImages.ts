/**
 * Images that load only when they are needed. Used on HTML that is about to be
 * DISPLAYED, never on HTML that is saved or exported.
 */

/**
 * `after-first`: the first image may be visible at once and loads directly.
 * `all`: the text is known to sit further down the page.
 */
export type LazyImageMode = 'after-first' | 'all';

/**
 * Can the browser reserve space before the image has loaded? A width is enough: the height
 * comes from the `height` attribute or from the preliminary aspect ratio in index.css. An SVG
 * gets no such ratio, so it needs both attributes.
 */
function hasKnownWidth(img: HTMLImageElement): boolean {
  if (/\.svg$/i.test(img.getAttribute('src') ?? '')) return img.hasAttribute('width') && img.hasAttribute('height');
  const styleWidth = img.style.width;
  return img.hasAttribute('width') || (styleWidth !== '' && styleWidth !== 'auto');
}

/**
 * Marks the images in `root` with `loading="lazy"`. An image without any width keeps loading
 * at once: it has no space reserved, so loading it late would move the text while it is read.
 * A `loading` value the author has written is left alone.
 */
export function markLazyImages(root: ParentNode, mode: LazyImageMode): void {
  root.querySelectorAll('img').forEach((img, index) => {
    if (mode === 'after-first' && index === 0) return;
    if (img.hasAttribute('loading') || !hasKnownWidth(img)) return;
    img.setAttribute('loading', 'lazy');
  });
}

const waitingImages = () => Array.from(document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]'));

/** The longest the print dialog waits for images on a slow connection. */
const PRINT_WAIT_MS = 5000;

/** Loads every image that is still waiting. Settles when all have loaded or failed, or after the time limit. */
export function loadAllImages(): Promise<void> {
  const loads = waitingImages().map((img) => {
    img.setAttribute('loading', 'eager');
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      img.addEventListener('load', () => resolve(), { once: true });
      img.addEventListener('error', () => resolve(), { once: true });
    });
  });
  const limit = new Promise<void>((resolve) => { setTimeout(resolve, PRINT_WAIT_MS); });
  return Promise.race([Promise.all(loads).then(() => undefined), limit]);
}

/** Cmd+P on Apple devices, Ctrl+P elsewhere (Ctrl+P moves the text cursor on a Mac). */
function isPrintShortcut(e: KeyboardEvent): boolean {
  // Autofill in some browsers sends a keydown without `key`
  if (e.key?.toLowerCase() !== 'p' || e.shiftKey || e.altKey) return false;
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  return apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/**
 * Attaches the print listeners; returns a function that removes them. The browser does not
 * wait for images that start loading in `beforeprint`, so the keyboard shortcut is held back
 * until they are there. `beforeprint` covers the browser menu as well as it can.
 */
export function installPrintImageLoader(): () => void {
  let preparing = false;
  const onBeforePrint = () => { void loadAllImages(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || !isPrintShortcut(e)) return;
    if (!preparing && !waitingImages().some((img) => !img.complete)) return;
    e.preventDefault();
    if (preparing) return;
    preparing = true;
    void loadAllImages().then(() => {
      preparing = false;
      window.print();
    });
  };
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('keydown', onKeyDown);
  return () => {
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('keydown', onKeyDown);
  };
}
