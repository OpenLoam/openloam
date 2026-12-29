import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Monitor, Smartphone, Tablet } from 'lucide-react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { AppLanguage } from '@/lib/languages';

/** Widths in px. Desktop is at least this (Tailwind's `lg`), wider when there is room. */
const WIDTHS = { desktop: 1024, tablet: 768, mobile: 375 } as const;
type Device = keyof typeof WIDTHS;
const DEVICES = [['desktop', Monitor], ['tablet', Tablet], ['mobile', Smartphone]] as const;

const EMPTY_PAGE = '<!doctype html><html><head></head><body></body></html>';

/**
 * Keeps the frame's styles equal to the app's: style tags and stylesheets (theme, fonts, Tailwind)
 * and the variables on <html>. `onReady` runs when the first stylesheets have loaded.
 */
function mirrorStyles(source: Document, target: Document, onReady: () => void): () => void {
  const clones = new Map<Element, Element>();
  const pending: Promise<void>[] = [];
  const syncHead = () => {
    const sources = [...source.head.querySelectorAll('style, link[rel="stylesheet"]')];
    for (const [from, clone] of clones) if (!sources.includes(from)) { clone.remove(); clones.delete(from); }
    sources.forEach((from, i) => {
      let clone = clones.get(from);
      if (!clone) {
        clone = from.cloneNode(true) as Element;
        clones.set(from, clone);
        if (from.tagName === 'LINK') {
          const link = clone;
          pending.push(new Promise((done) => { link.addEventListener('load', () => done()); link.addEventListener('error', () => done()); }));
        }
      } else if (from.tagName === 'STYLE' && clone.textContent !== from.textContent) {
        clone.textContent = from.textContent;
      }
      // The order decides which rule wins.
      if (target.head.children[i] !== clone) target.head.insertBefore(clone, target.head.children[i] ?? null);
    });
  };
  const syncRoot = () => {
    target.documentElement.style.cssText = source.documentElement.style.cssText;
    target.documentElement.className = source.documentElement.className;
  };
  syncHead();
  syncRoot();
  let active = true;
  if (pending.length) void Promise.all(pending).then(() => { if (active) onReady(); });
  else onReady();
  const head = new MutationObserver(syncHead);
  head.observe(source.head, { childList: true, subtree: true, characterData: true });
  const root = new MutationObserver(syncRoot);
  root.observe(source.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  return () => { active = false; head.disconnect(); root.disconnect(); };
}

/**
 * The preview of a page in an iframe of its own, so that media queries follow the chosen width.
 * The content is a React portal: same components, contexts and cache as outside, and no page or
 * script is loaded in the frame. Links and forms do nothing.
 */
export function PreviewFrame({ lang, surface, onKeyDown, ignorePointer = false, children }: {
  lang: AppLanguage;
  surface?: string;
  /** Key presses in the frame never reach the editor's window. */
  onKeyDown: (e: KeyboardEvent) => void;
  /** While something is dragged in the editor: a frame under the pointer would swallow its events. */
  ignorePointer?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation('admin');
  const [device, setDevice] = useState<Device>('desktop');
  const [frame, setFrame] = useState<Document | null>(null);
  const [ready, setReady] = useState(false);
  const [room, setRoom] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!frame) return;
    setReady(false);
    const stop = mirrorStyles(document, frame, () => setReady(true));
    const block = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    // Only the default action is stopped, so that buttons and accordions work as before.
    const blockLink = (e: Event) => { if ((e.target as Element).closest?.('a, area')) e.preventDefault(); };
    frame.addEventListener('click', blockLink, true);
    frame.addEventListener('submit', block, true);
    // A file dropped on a frame would otherwise open in it.
    frame.addEventListener('dragover', block, true);
    frame.addEventListener('drop', block, true);
    return () => {
      stop();
      frame.removeEventListener('click', blockLink, true);
      frame.removeEventListener('submit', block, true);
      frame.removeEventListener('dragover', block, true);
      frame.removeEventListener('drop', block, true);
    };
  }, [frame]);

  useEffect(() => {
    if (!frame) return;
    frame.documentElement.lang = lang;
    if (surface === 'dark') frame.documentElement.setAttribute('data-surface', 'dark');
    else frame.documentElement.removeAttribute('data-surface');
  }, [frame, lang, surface]);

  useEffect(() => {
    if (!frame) return;
    frame.addEventListener('keydown', onKeyDown);
    return () => frame.removeEventListener('keydown', onKeyDown);
  }, [frame, onKeyDown]);

  const width = device === 'desktop' ? Math.max(WIDTHS.desktop, room) : WIDTHS[device];
  // Too wide for the column: shown smaller, but still laid out at its full width.
  const scale = room ? Math.min(1, room / width) : 1;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('common.preview')}</p>
        <ToggleGroup
          type="single" variant="outline" size="sm" value={device} aria-label={t('pages.editor.previewWidth')}
          onValueChange={(v) => { if (v) setDevice(v as Device); }}
        >
          {DEVICES.map(([id, Icon]) => (
            <ToggleGroupItem key={id} value={id} className="gap-1.5">
              <Icon className="h-4 w-4" aria-hidden="true" /> {t(`pages.editor.devices.${id}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="h-[80vh] overflow-hidden rounded-xl border border-border bg-muted">
        <div ref={box} className="h-full w-full">
          <div className="mx-auto h-full overflow-hidden" style={{ width: width * scale }}>
            <iframe
              title={t('pages.editor.previewFrame')}
              srcDoc={EMPTY_PAGE}
              onLoad={(e) => setFrame(e.currentTarget.contentDocument)}
              className="block max-w-none origin-top-left border-0 bg-background"
              style={{ width, height: `${100 / scale}%`, transform: scale < 1 ? `scale(${scale})` : undefined, pointerEvents: ignorePointer ? 'none' : undefined }}
            />
          </div>
        </div>
      </div>
      {frame && ready && createPortal(children, frame.body)}
    </div>
  );
}
