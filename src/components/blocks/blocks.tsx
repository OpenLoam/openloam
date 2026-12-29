import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import React, { useMemo } from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HeroBand } from '@/components/PageHero';
import { sanitizeHrefOr } from '@/lib/navigation';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { toEmbedUrl } from '@/lib/videoEmbed';
import { heroBlockBackground, heroBlockText } from '@/lib/designTokens';
import { shownFeatures, shownQuestions } from '@/lib/blocks/emptiness';
import { resolveFeatureIcon } from '@/lib/featureIcons';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import type { Tone } from '@/lib/blocks/sectionStyle';

/**
 * The blocks' public components. The same component is used on the public
 * page and in the editor preview. Colours and spacing come from the theme's
 * CSS variables; `tone` says whether the section's background is dark (light text).
 */
export type BlockRenderProps<P> = {
  props: P;
  tone: Tone;
  /** First block on the page (hero becomes h1 and is pulled up under a transparent header). */
  isFirst: boolean;
  /** The header style is transparent. */
  headerTransparent: boolean;
  /** Blocks with `sectionStyle: false`: CSS length the next section's edge covers; add it below the content. */
  roomBelow?: string;
};

const muted = (tone: Tone) => (tone === 'dark' ? 'opacity-80' : 'text-muted-foreground');

export function SafeHtml({ html, tone, className = '', atTop = false }: {
  html: string; tone: Tone; className?: string;
  /** The text is at the top of the page: its first image loads at once. */
  atTop?: boolean;
}) {
  // Same display sanitising as blog/lessons: trusted video players (Bunny, YouTube, Vimeo) and
  // target="_blank" with noopener are allowed, everything else in iframes/scripts is removed.
  const clean = useMemo(() => renderSafeHtml(html, atTop ? 'after-first' : 'all'), [html, atTop]);
  if (!clean) return null;
  return (
    <div
      className={`prose max-w-none [&_iframe]:aspect-video [&_iframe]:h-auto [&_iframe]:w-full [&_iframe]:rounded-lg ${tone === 'dark' ? 'prose-invert' : 'prose-stone text-foreground dark:prose-invert'} ${className}`}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}

export function ActionLink({ label, href, tone, className = '' }: { label: string; href: string; tone: Tone; className?: string }) {
  const { language } = useLanguage();
  const cta = sanitizeHrefOr(href, route('contact', language));
  const cls = `inline-flex items-center px-5 py-2.5 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90 ${
    tone === 'dark' ? 'bg-background text-foreground dark:bg-foreground dark:text-background' : 'bg-primary text-primary-foreground'
  } ${className}`;
  const style: React.CSSProperties = { borderRadius: 'var(--btn-radius)' };
  return cta.external
    ? <a href={cta.href} target="_blank" rel="noopener noreferrer" className={cls} style={style}>{label}</a>
    : <Link to={cta.href} className={cls} style={style}>{label}</Link>;
}

/* ─── Hero ─── */
export type HeroProps = {
  eyebrow: string; title: string; titleLine2: string; subtitle: string;
  ctaLabel: string; ctaHref: string; cta2Label: string; cta2Href: string;
  videoUrl: string; align: 'center' | 'left'; size: 'normal' | 'large';
  background: string; image: string; overlay: string;
};
export function HeroBlock({ props, isFirst, headerTransparent, roomBelow }: BlockRenderProps<HeroProps>) {
  const { tokens } = useDesignTokens();
  const background = useMemo(
    () => heroBlockBackground(tokens, { background: props.background, image: props.image, overlay: props.overlay }),
    [tokens, props.background, props.image, props.overlay],
  );
  const text = useMemo(() => heroBlockText(tokens, { background: props.background }), [tokens, props.background]);
  return (
    <HeroBand
      text={text}
      eyebrow={props.eyebrow}
      title={props.title}
      titleLine2={props.titleLine2}
      subtitle={props.subtitle}
      ctaLabel={props.ctaLabel}
      ctaHref={props.ctaHref}
      cta2Label={props.cta2Label}
      cta2Href={props.cta2Href}
      videoSrc={props.videoUrl ? toEmbedUrl(props.videoUrl) : null}
      align={props.align}
      size={props.size}
      background={background}
      tuck={isFirst && headerTransparent}
      as={isFirst ? 'h1' : 'h2'}
      roomBelow={roomBelow}
    />
  );
}

/* ─── Items ─── */
export type FeaturesProps = {
  heading: string; intro: string;
  items: { icon: string; title: string; text: string }[];
  columns: 'auto' | '1' | '2' | '3' | '4'; style: 'cards' | 'plain';
};
const FEATURE_COLS: Record<string, string> = {
  '1': 'max-w-md', '2': 'md:grid-cols-2 max-w-3xl', '3': 'md:grid-cols-3', '4': 'sm:grid-cols-2 lg:grid-cols-4',
};
export function FeaturesBlock({ props, tone }: BlockRenderProps<FeaturesProps>) {
  const items = shownFeatures(props.items);
  if (!items.length && !props.heading && !props.intro) return null;
  // auto: as many columns as items, at most three (as the start page did before).
  const cols = props.columns === 'auto' ? String(Math.min(Math.max(items.length, 1), 3)) : props.columns;
  const cards = props.style === 'cards';
  return (
    <div>
      {(props.heading || props.intro) && (
        <div className="mb-10">
          {props.heading && <h2 className="font-display text-3xl md:text-4xl font-semibold mb-4">{props.heading}</h2>}
          {props.intro && <p className={`text-lg max-w-xl whitespace-pre-line [.text-center_&]:mx-auto ${muted(tone)}`}>{props.intro}</p>}
        </div>
      )}
      {items.length > 0 && (
        <div className={`grid gap-6 mx-auto text-left ${FEATURE_COLS[cols] ?? ''}`}>
          {items.map((item, i) => {
            const Icon = resolveFeatureIcon(item.icon, i % 3);
            return (
              <div
                key={i}
                className={cards ? 'bg-card text-card-foreground rounded-xl p-6 card-shadow border border-border' : 'flex gap-4'}
                style={cards ? { borderRadius: 'var(--radius)' } : undefined}
              >
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${cards ? 'mb-4' : ''} ${tone === 'dark' && !cards ? 'bg-white/15' : 'bg-accent/10'}`}>
                  <Icon className={`w-5 h-5 ${tone === 'dark' && !cards ? '' : 'text-accent'}`} aria-hidden="true" />
                </div>
                <div>
                  {item.title && <h3 className="font-semibold mb-2">{item.title}</h3>}
                  {item.text && <p className={`text-sm leading-relaxed whitespace-pre-line ${cards ? 'text-muted-foreground' : muted(tone)}`}>{item.text}</p>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Text ─── */
export type TextProps = { html: string };
export function TextBlock({ props, tone, isFirst }: BlockRenderProps<TextProps>) {
  return <SafeHtml html={props.html} tone={tone} atTop={isFirst} />;
}

/* ─── Image with text ─── */
export type ImageTextProps = {
  image: string; alt: string; heading: string; html: string;
  imagePosition: 'left' | 'right'; imageRatio: 'auto' | 'square' | 'landscape' | 'portrait';
};
const RATIO_CLASS: Record<ImageTextProps['imageRatio'], string> = {
  // Space until the image has loaded; then its own proportions apply.
  auto: '[aspect-ratio:auto_3/2]',
  square: 'aspect-square object-cover',
  landscape: 'aspect-video object-cover',
  portrait: 'aspect-[3/4] object-cover',
};
export function ImageTextBlock({ props, tone, isFirst }: BlockRenderProps<ImageTextProps>) {
  // Below md the image is always stacked first; left/right apply from md.
  return (
    <div className="grid gap-8 md:grid-cols-2 md:items-center text-left">
      {props.image && (
        <img
          // The first block on a page is visible at once.
          loading={isFirst ? 'eager' : 'lazy'}
          src={props.image}
          alt={props.alt}
          className={`w-full ${RATIO_CLASS[props.imageRatio]} ${props.imagePosition === 'right' ? 'md:order-last' : ''}`}
          style={{ borderRadius: 'var(--radius)' }}
        />
      )}
      <div className={props.image ? '' : 'md:col-span-2'}>
        {props.heading && <h2 className="font-display text-2xl md:text-3xl font-bold mb-4">{props.heading}</h2>}
        <SafeHtml html={props.html} tone={tone} />
      </div>
    </div>
  );
}

/* ─── Button / CTA ─── */
export type CtaProps = { heading: string; text: string; buttonLabel: string; buttonHref: string; style: 'button' | 'banner' };
export function CtaBlock({ props, tone }: BlockRenderProps<CtaProps>) {
  const button = props.buttonLabel.trim()
    ? <ActionLink label={props.buttonLabel} href={props.buttonHref} tone={props.style === 'banner' ? 'dark' : tone} />
    : null;
  if (props.style === 'banner') {
    return (
      <div className="bg-primary text-primary-foreground dark:bg-deep dark:text-white p-8 md:p-10 flex flex-col md:flex-row md:items-center gap-6 text-left" style={{ borderRadius: 'var(--radius)' }}>
        <div className="flex-1">
          {props.heading && <h2 className="font-display text-2xl font-bold mb-2">{props.heading}</h2>}
          {props.text && <p className="opacity-90 whitespace-pre-line">{props.text}</p>}
        </div>
        {button}
      </div>
    );
  }
  return (
    <div>
      {props.heading && <h2 className="font-display text-2xl md:text-3xl font-bold mb-3">{props.heading}</h2>}
      {props.text && <p className={`mb-5 whitespace-pre-line ${muted(tone)}`}>{props.text}</p>}
      {button}
    </div>
  );
}

/* ─── FAQ ─── */
export type FaqProps = { heading: string; items: { question: string; answer: string }[]; style: 'accordion' | 'list' };
export function FaqBlock({ props, tone }: BlockRenderProps<FaqProps>) {
  const items = shownQuestions(props.items);
  if (!items.length && !props.heading) return null;
  return (
    <div>
      {props.heading && <h2 className="font-display text-2xl md:text-3xl font-bold mb-6">{props.heading}</h2>}
      {props.style === 'accordion' ? (
        // <details> is keyboard- and screen-reader-friendly without JavaScript.
        <div className={`divide-y border-y text-left ${tone === 'dark' ? 'divide-white/20 border-white/20' : 'divide-border border-border'}`}>
          {items.map((item, i) => (
            <details key={i} className="group py-4">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-4 font-semibold">
                {item.question}
                <span aria-hidden="true" className="transition-transform group-open:rotate-45 text-xl leading-none">+</span>
              </summary>
              <p className={`mt-3 whitespace-pre-line ${muted(tone)}`}>{item.answer}</p>
            </details>
          ))}
        </div>
      ) : (
        <dl className="space-y-6 text-left">
          {items.map((item, i) => (
            <div key={i}>
              <dt className="font-semibold mb-1">{item.question}</dt>
              <dd className={`whitespace-pre-line ${muted(tone)}`}>{item.answer}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/* ─── Video ─── */
export type VideoProps = { url: string; title: string; caption: string };
export function VideoBlock({ props, tone }: BlockRenderProps<VideoProps>) {
  const { t } = useTranslation('common');
  const src = toEmbedUrl(props.url);
  if (!src) return null;
  return (
    <figure>
      <div className="aspect-video w-full overflow-hidden bg-black" style={{ borderRadius: 'var(--radius)' }}>
        <EmbedGate src={src} title={props.title || t('video')}>
          <iframe
            src={src}
            title={props.title || t('video')}
            className="w-full h-full"
            loading="lazy"
            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </EmbedGate>
      </div>
      {props.caption && <figcaption className={`mt-2 text-sm ${muted(tone)}`}>{props.caption}</figcaption>}
    </figure>
  );
}
