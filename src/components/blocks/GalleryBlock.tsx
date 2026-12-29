import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { bannerLayers } from '@/lib/blocks/banner';
import { shownImages } from '@/lib/blocks/emptiness';
import { mosaicCells, type MosaicCell } from '@/lib/blocks/mosaic';
import { sanitizeHref } from '@/lib/navigation';
import type { BlockRenderProps } from './blocks';
import { BlockPageContext } from './context';

type GalleryImage = { image: string; alt: string; overlayText: string; href: string };
export type GalleryProps = { heading: string; images: GalleryImage[]; layout: 'grid' | 'mosaic' | 'row' };

const GRID_COLS = (n: number) => (n === 1 ? '' : n === 2 || n === 4 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3');

const MOSAIC_WIDE: Record<MosaicCell['wide'], string> = {
  2: 'sm:col-span-2 sm:aspect-[4/3]', 3: 'sm:col-span-3 sm:aspect-[2/1]', 4: 'sm:col-span-4', 6: 'sm:col-span-6 sm:aspect-[2/1]',
};
function mosaicClass(cell: MosaicCell, index: number, count: number): string {
  const small = index === 0 ? 'col-span-6 aspect-[4/3]' : cell.small === 6 ? 'col-span-6 aspect-[2/1]' : 'col-span-3 aspect-square';
  if (!cell.tall) return `${small} ${MOSAIC_WIDE[cell.wide]}`;
  // The large image gets its height from the two beside it; with only one beside it, it is the other way round.
  const leads = index === 0 && count === 2;
  return `${small} sm:row-span-2 ${cell.wide === 4 ? 'sm:col-span-4' : 'sm:col-span-2'} ${leads ? '' : 'sm:aspect-auto sm:h-full'}`;
}

/** A text that only repeats the alt text is read once. */
const altBesideText = (img: GalleryImage) => (img.alt.trim().toLowerCase() === img.overlayText.trim().toLowerCase() ? '' : img.alt);

/** On top of the image, where the outline around it can be hard to see. White and black: one of them shows on any picture. */
const FOCUS_ON_IMAGE = "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:after:shadow-[inset_0_0_0_3px_#fff,inset_0_0_0_6px_#000]";

/** The enlarged view of the images without a link: Esc closes, the arrow keys change image, and the focus returns to the image that was clicked. */
function Lightbox({ images, start, onClose, returnFocus }: {
  images: GalleryImage[]; start: number; onClose: () => void; returnFocus: () => void;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(start);
  const many = images.length > 1;
  const step = (by: number) => setIndex((i) => (i + by + images.length) % images.length);
  const position = t('gallery.position', { n: index + 1, total: images.length });
  const current = images[index];
  const text = current.overlayText.trim();
  const control = 'inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-black/90" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-[60] flex flex-col gap-3 p-3 text-white outline-none sm:p-6"
          onCloseAutoFocus={(e) => { e.preventDefault(); returnFocus(); }}
          onKeyDown={(e) => {
            if (!many || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            step(e.key === 'ArrowLeft' ? -1 : 1);
          }}
        >
          <DialogPrimitive.Title className="sr-only">{t('gallery.title')}</DialogPrimitive.Title>
          <div className="flex justify-end">
            <DialogPrimitive.Close className={control} aria-label={t('close')}><X className="h-5 w-5" aria-hidden="true" /></DialogPrimitive.Close>
          </div>
          {/* A click beside the image closes, as on any dark backdrop. */}
          <div className="flex min-h-0 flex-1 items-center justify-center" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <img src={current.image} alt={text ? altBesideText(current) : current.alt} className="max-h-full max-w-full object-contain" />
          </div>
          {/* With several images the live region below reads the text, so it is not read here too. */}
          {text && <p aria-hidden={many || undefined} className="mx-auto max-w-prose shrink-0 break-words text-center">{text}</p>}
          {many && (
            <div className="flex items-center justify-center gap-4">
              <button type="button" className={control} onClick={() => step(-1)} aria-label={t('gallery.previous')}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
              <span aria-hidden="true" className="min-w-[4rem] text-center text-sm tabular-nums">{index + 1} / {images.length}</span>
              <button type="button" className={control} onClick={() => step(1)} aria-label={t('gallery.next')}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
              <span className="sr-only" aria-live="polite">{`${position}: ${[text ? altBesideText(current) : current.alt, text].filter(Boolean).join('. ')}`}</span>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** One image after another, scrolled sideways: by hand, with the arrow keys or with the buttons. */
function ScrollRow({ count, children }: { /** Measured again when it changes. */ count: number; children: React.ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ before: false, after: false });

  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const next = { before: el.scrollLeft > 2, after: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
    setMore((m) => (m.before === next.before && m.after === next.after ? m : next));
  };
  useEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined' || !ref.current) return;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [count]);

  // aria-disabled, not disabled: a disabled button would lose the keyboard focus at the end of the row.
  const scroll = (direction: 1 | -1) => (direction === 1 ? more.after : more.before) && ref.current?.scrollBy({ left: direction * ref.current.clientWidth * 0.75 });
  const button = 'inline-flex h-11 w-11 items-center justify-center rounded-full border border-current aria-disabled:cursor-default aria-disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current';
  return (
    <div>
      <div
        ref={ref}
        role="group"
        aria-label={t('gallery.row')}
        tabIndex={0}
        onScroll={measure}
        className="-mx-1 flex snap-x scroll-px-1 gap-3 overflow-x-auto p-1 pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-current motion-safe:scroll-smooth"
      >
        {children}
      </div>
      {(more.before || more.after) && (
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className={button} aria-disabled={!more.before} onClick={() => scroll(-1)} aria-label={t('gallery.scrollBack')}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
          <button type="button" className={button} aria-disabled={!more.after} onClick={() => scroll(1)} aria-label={t('gallery.scrollOn')}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
        </div>
      )}
    </div>
  );
}

export function GalleryBlock({ props }: BlockRenderProps<GalleryProps>) {
  const { preview } = useContext(BlockPageContext);
  const { t } = useTranslation();
  const { t: tAdmin } = useTranslation('admin');
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const { tokens } = useDesignTokens();
  const layer = useMemo(() => bannerLayers(tokens.hero.overlayColor ?? tokens.colors.primary).even, [tokens.hero.overlayColor, tokens.colors.primary]);

  const images = shownImages(props.images);
  if (!images.length) return preview ? <p className="text-sm italic opacity-80">{tAdmin('pages.preview.emptyList')}</p> : null;

  // Next and previous go between the images that can be enlarged; the linked ones are left out.
  const enlargeable = images.filter((img) => !sanitizeHref(img.href));
  const cells = props.layout === 'mosaic' ? mosaicCells(images.length) : [];
  const shape = (i: number) => (props.layout === 'mosaic' ? mosaicClass(cells[i], i, images.length)
    : props.layout === 'row' ? 'aspect-[4/3] w-[78%] shrink-0 snap-start sm:w-[44%]'
    : 'aspect-[4/3]');
  const thumbs = images.map((img, i) => {
    const text = img.overlayText.trim();
    // An address that is not allowed is no link: the image is enlarged like the others.
    const link = sanitizeHref(img.href);
    // A link is named by the text alone, otherwise by the alt text.
    const alt = !text ? img.alt : link ? '' : altBesideText(img);
    const picture = (
      <>
        {/* Only the picture fades on hover: the text keeps its contrast. */}
        <img src={img.image} alt={alt} loading="lazy" className="absolute inset-0 h-full w-full object-cover group-hover:opacity-90" />
        {text && (
          <span className="absolute inset-x-0 bottom-0 max-h-full overflow-hidden break-words p-1.5 text-left text-sm font-semibold leading-tight text-white md:p-3 md:text-base md:leading-snug" style={{ background: layer }}>
            {text}
          </span>
        )}
      </>
    );
    const cls = `relative block overflow-hidden ${shape(i)}`;
    const style = { borderRadius: 'var(--radius)' };
    // In the editor's preview the images are not buttons: enlarging one would cover the editor.
    if (preview) return <div key={i} className={cls} style={style}>{picture}</div>;
    const focus = `group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current ${link || text ? FOCUS_ON_IMAGE : ''}`;
    if (link) {
      return link.external
        ? <a key={i} href={link.href} target="_blank" rel="noopener noreferrer" className={`${cls} ${focus}`} style={style}>{picture}</a>
        : <Link key={i} to={link.href} className={`${cls} ${focus}`} style={style}>{picture}</Link>;
    }
    return (
      <button
        key={i} type="button" style={style} aria-haspopup="dialog"
        className={`${cls} ${focus} cursor-zoom-in`}
        onClick={(e) => { opener.current = e.currentTarget; setOpen(enlargeable.indexOf(img)); }}
      >
        {picture}
        <span className="sr-only">{t('gallery.enlarge')}</span>
      </button>
    );
  });

  return (
    <div>
      {props.heading.trim() && <h2 className="font-display text-2xl md:text-3xl font-bold mb-6">{props.heading}</h2>}
      {props.layout === 'row' ? <ScrollRow count={images.length}>{thumbs}</ScrollRow> : (
        <div className={`grid gap-2 sm:gap-3 ${props.layout === 'mosaic' ? 'grid-cols-6' : GRID_COLS(images.length)}`}>{thumbs}</div>
      )}
      {open !== null && (
        <Lightbox images={enlargeable} start={open} onClose={() => setOpen(null)} returnFocus={() => opener.current?.focus()} />
      )}
    </div>
  );
}
