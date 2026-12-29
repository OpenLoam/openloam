import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useModules } from '@/hooks/useModules';
import { shownQuotes } from '@/lib/blocks/emptiness';
import { isHttpUrl } from '@/lib/blocks/defs';
import { fetchReviewQuotes, stripQuoteMarks } from '@/lib/blocks/reviewQuotes';
import type { Tone } from '@/lib/blocks/sectionStyle';
import type { BlockRenderProps } from './blocks';
import { BlockPageContext } from './context';

type Quote = { text: string; name: string; role: string; image?: string; alt?: string; note?: string };
export type QuotesProps = {
  heading: string; source: 'own' | 'reviews'; layout: 'single' | 'photo' | 'cards'; limit: string;
  items: { text: string; name: string; role: string; image: string; alt: string }[];
};
const CARD_COLS = (n: number) => (n === 1 ? 'max-w-md mx-auto' : n === 2 || n === 4 ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3');

function QuoteFigure({ quote, size, mutedClass, className = '' }: { quote: Quote; size: string; mutedClass: string; className?: string }) {
  const { t } = useTranslation();
  const caption = [quote.role, quote.note].filter((v) => v?.trim());
  return (
    <figure className={className}>
      <blockquote className={`whitespace-pre-line break-words ${size}`}>
        <p>{t('quote.open')}{stripQuoteMarks(quote.text)}{t('quote.close')}</p>
      </blockquote>
      {(quote.name.trim() || caption.length > 0) && (
        <figcaption className={`mt-4 text-sm ${mutedClass}`}>
          {quote.name.trim() && <span className="block font-semibold">{quote.name}</span>}
          {caption.map((line, i) => <span key={i} className="block">{line}</span>)}
        </figcaption>
      )}
    </figure>
  );
}

function QuotesView({ heading, layout, quotes, tone }: { heading: string; layout: QuotesProps['layout']; quotes: Quote[]; tone: Tone }) {
  const { preview } = useContext(BlockPageContext);
  const { t } = useTranslation('admin');
  const muted = tone === 'dark' ? 'opacity-80' : 'text-muted-foreground';
  // Public: an empty section is hidden (BlockRenderer). In the editor: say why.
  if (!quotes.length) return preview ? <p className={`text-sm italic ${muted}`}>{t('pages.preview.emptyList')}</p> : null;
  const [first] = quotes;
  const photo = layout === 'photo' && isHttpUrl(first.image) ? first.image : null;
  return (
    <div>
      {heading.trim() && <h2 className={`font-display text-2xl md:text-3xl font-bold mb-8 ${layout === 'single' || (layout === 'photo' && !photo) ? 'text-center' : ''}`}>{heading}</h2>}
      {layout === 'cards' ? (
        <div className={`grid gap-6 text-left ${CARD_COLS(quotes.length)}`}>
          {quotes.map((q, i) => (
            <div key={i} className="border border-border bg-card p-6 text-card-foreground card-shadow" style={{ borderRadius: 'var(--radius)' }}>
              <QuoteFigure quote={q} size="leading-relaxed" mutedClass="text-muted-foreground" />
            </div>
          ))}
        </div>
      ) : photo ? (
        <div className="grid items-center gap-6 text-left sm:grid-cols-[38%_1fr] sm:gap-10">
          <img src={photo} alt={first.alt ?? ''} loading="lazy" className="aspect-[4/3] w-full object-cover sm:aspect-[4/5]" style={{ borderRadius: 'var(--radius)' }} />
          <QuoteFigure quote={first} size="font-display text-xl md:text-2xl leading-snug" mutedClass={muted} />
        </div>
      ) : (
        <QuoteFigure quote={first} size="font-display text-2xl md:text-3xl leading-snug" mutedClass={muted} className="mx-auto max-w-3xl text-center" />
      )}
    </div>
  );
}

/** Approved reviews. Never a photo, so "Quote with photo" is drawn as one large quote. */
function ReviewQuotes({ props, tone }: { props: QuotesProps; tone: Tone }) {
  const { t } = useTranslation('kurssida');
  const { isEnabled } = useModules();
  // Reviews of a module that is off are not shown, like the module's own pages.
  const about = { courses: isEnabled('courses'), services: isEnabled('services') };
  const limit = props.layout === 'cards' ? Math.min(Math.max(Number(props.limit) || 3, 1), 12) : 1;
  const { data = [], isLoading } = useQuery({ queryKey: ['block-review-quotes', about.courses, about.services], queryFn: () => fetchReviewQuotes(about), staleTime: 60_000 });
  if (isLoading) return <div className="min-h-[8rem]" aria-busy="true" />;
  const quotes = data.slice(0, limit).map((r) => ({
    text: r.text, name: r.name, role: r.role, note: r.external ? t('publishedWithPermission') : '',
  }));
  return <QuotesView heading={props.heading} layout={props.layout} quotes={quotes} tone={tone} />;
}

export function QuotesBlock({ props, tone }: BlockRenderProps<QuotesProps>) {
  const { isEnabled } = useModules();
  if (props.source === 'reviews') {
    return isEnabled('reviews')
      ? <ReviewQuotes props={props} tone={tone} />
      : <QuotesView heading={props.heading} layout={props.layout} quotes={[]} tone={tone} />;
  }
  return <QuotesView heading={props.heading} layout={props.layout} quotes={shownQuotes(props.items)} tone={tone} />;
}
