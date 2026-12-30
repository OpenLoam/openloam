import { MotionWords } from '@/components/MotionWords';
import { route } from '@/lib/routes';
import React from 'react';
import { EmbedGate } from '@/components/EmbedGate';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useRegisterTuckedHero } from '@/hooks/useTuckedHero';
import { resolvePageHero, type HeroText, type PageId } from '@/lib/designTokens';
import { sanitizeHrefOr } from '@/lib/navigation';

type PageHeroProps = {
  /** Page whose hero should be shown (not 'start': the start page has its own hero in Index). */
  page: Exclude<PageId, 'start'>;
  /** Fallback title if no edited copy exists in site_content. Omitted ⇒ only admin copy is shown. */
  defaultTitle?: string;
  /** Fallback subtitle if no edited copy exists. */
  defaultSubtitle?: string;
  /** Extra content below the title (e.g. the Courses filter row). */
  children?: React.ReactNode;
  align?: 'center' | 'left';
  /**
   * What is shown when the hero is off (`show === false`):
   * - 'title' (default): plain heading without a band (today's look).
   * - 'hidden': render nothing (for pages with their own intro, e.g. About me).
   */
  whenOff?: 'title' | 'hidden';
};

/**
 * Hero strip at the top of a page. Title/subtitle/CTA are read from `site_content`
 * (editable in admin under Page content); default props are only shown for fields that were never saved.
 * Background and `show` come from the design tokens (`resolvePageHero`).
 */
export function PageHero({ page, defaultTitle, defaultSubtitle, children, align = 'center', whenOff = 'title' }: PageHeroProps) {
  const { language } = useLanguage();
  const { tokens } = useDesignTokens();

  const { data: copy } = useQuery({
    queryKey: ['site-content-hero', page, language],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', page)
        .eq('lang', language)
        .in('key', ['heroTitle', 'heroSubtitle', 'heroCtaLabel', 'heroCtaHref']);
      const map: Record<string, string> = {};
      (data ?? []).forEach((r) => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 5 * 60 * 1000,
  });

  const hero = resolvePageHero(tokens, page);
  const centered = align === 'center';
  const innerAlign = centered ? 'text-center max-w-2xl mx-auto' : '';
  // A saved row (even an empty one) wins; the default text only if the field was never saved in admin
  const title = copy && 'heroTitle' in copy ? copy.heroTitle.trim() : defaultTitle;
  const subtitle = copy && 'heroSubtitle' in copy ? copy.heroSubtitle.trim() : defaultSubtitle;
  const ctaLabel = copy?.heroCtaLabel?.trim();

  if (!hero.show) {
    if (whenOff === 'hidden') return null;
    // Title and subtitle cleared in admin ⇒ no empty space at the top
    if (!title && !subtitle && !children) return null;
    return (
      <div className="container mx-auto px-4 py-10 md:py-14">
        <div className={innerAlign}>
          {title && <h1 className="font-display text-3xl md:text-4xl font-bold text-foreground mb-3">{title}</h1>}
          {subtitle && <p className="text-muted-foreground text-lg">{subtitle}</p>}
          {children}
        </div>
      </div>
    );
  }

  return (
    <HeroBand
      title={title}
      subtitle={subtitle}
      ctaLabel={ctaLabel}
      ctaHref={copy?.heroCtaHref}
      align={align}
      background={`var(--hero-bg-${page}, var(--hero-bg))`}
      text={{
        fg: `var(--hero-fg-${page}, var(--hero-fg))`,
        muted: `var(--hero-fg-muted-${page}, var(--hero-fg-muted))`,
        inverse: `var(--hero-fg-inverse-${page}, var(--hero-fg-inverse))`,
      }}
      tuck={tokens.header.style === 'transparent'}
    >
      {children}
    </HeroBand>
  );
}

type HeroBandProps = {
  title?: string;
  /** Second heading line, slightly lighter (the start page's "tagline 2"). */
  titleLine2?: string;
  /** Small label above the heading. */
  eyebrow?: string;
  subtitle?: string;
  ctaLabel?: string;
  ctaHref?: string;
  /** Second button (outline button). */
  cta2Label?: string;
  cta2Href?: string;
  /** Embed address (already approved by `toEmbedUrl`); shown next to the text. */
  videoSrc?: string | null;
  align?: 'center' | 'left';
  /** `large` ⇒ the start page's size (larger heading and more space). */
  size?: 'normal' | 'large';
  /** Complete CSS value, e.g. `var(--hero-bg)`. */
  background: string;
  /** Text colours as complete CSS values. Omitted ⇒ the default hero's `--hero-fg*`. */
  text?: HeroText;
  /** Pull the strip up under a transparent header. */
  tuck?: boolean;
  /** Heading level: h1 for the page's first hero, otherwise h2. */
  as?: 'h1' | 'h2';
  /** Extra space at the bottom (CSS length), for the next section's edge. */
  roomBelow?: string;
  children?: React.ReactNode;
};

function HeroLink({ label, href, className }: { label: string; href?: string; className: string }) {
  const { language } = useLanguage();
  const cta = sanitizeHrefOr(href, route('contact', language));
  const style = { borderRadius: 'var(--btn-radius)' } as React.CSSProperties;
  return cta.external
    ? <a href={cta.href} target="_blank" rel="noopener noreferrer" className={className} style={style}>{label}</a>
    : <Link to={cta.href} className={className} style={style}>{label}</Link>;
}

/**
 * The hero strip itself, without data fetching. Used by `PageHero` (copy from
 * `site_content`) and by the block pages' hero blocks (copy from the block's props).
 */
export function HeroBand({
  title, titleLine2, eyebrow, subtitle, ctaLabel, ctaHref, cta2Label, cta2Href, videoSrc,
  align = 'center', size = 'normal', background, text: heroText, tuck, as: Heading = 'h1', roomBelow, children,
}: HeroBandProps) {
  const { t } = useTranslation('common');
  const centered = align === 'center' && !videoSrc;
  const large = size === 'large';
  const innerAlign = centered ? `text-center ${large ? 'max-w-3xl' : 'max-w-2xl'} mx-auto` : '';
  // A transparent header sits on top of the hero — pull the strip up under the menu bar
  // (72px = navbar height, see Navbar.tsx h-[72px]) so no light edge appears.
  const tuckClass = tuck ? '-mt-[72px] pt-[72px]' : '';
  useRegisterTuckedHero(!!tuck);
  const btn = 'inline-flex items-center px-5 py-2.5 text-sm font-semibold transition-colors shadow-sm';
  const label = ctaLabel?.trim();
  const label2 = cta2Label?.trim();
  const titleClass = large
    ? 'font-display text-4xl md:text-5xl lg:text-6xl font-bold leading-tight mb-6'
    : 'font-display text-3xl md:text-4xl font-bold mb-3';

  const text = (
    <div className={videoSrc ? 'md:flex-1' : innerAlign}>
      {eyebrow?.trim() && (
        <div className="inline-flex items-center gap-2 bg-[color-mix(in_srgb,currentColor_15%,transparent)] backdrop-blur-sm rounded-full px-4 py-1.5 text-sm font-medium mb-6">
          {eyebrow}
        </div>
      )}
      {(title || titleLine2) && (
        <Heading className={titleClass}>
          {title && <MotionWords text={title} />}
          {titleLine2?.trim() && <>{title && <br />}<span className="text-[color:var(--hf-muted)]">{titleLine2}</span></>}
        </Heading>
      )}
      {subtitle && (
        <p className={`${large ? 'text-lg md:text-xl leading-relaxed mb-2' : 'text-lg'} text-[color:var(--hf-muted)] whitespace-pre-line ${centered ? 'mx-auto max-w-xl' : 'max-w-xl'}`}>
          {subtitle}
        </p>
      )}
      {children}
      {(label || label2) && (
        <div className={`flex flex-wrap gap-3 mt-4 ${large ? 'md:mt-6' : ''} ${centered ? 'justify-center' : ''}`}>
          {label && <HeroLink label={label} href={ctaHref} className={`${btn} bg-[color:var(--hf)] text-[color:var(--hf-inverse)] hover:opacity-90`} />}
          {label2 && <HeroLink label={label2} href={cta2Href} className={`${btn} border border-current bg-[color-mix(in_srgb,currentColor_15%,transparent)] hover:bg-[color-mix(in_srgb,currentColor_25%,transparent)]`} />}
        </div>
      )}
    </div>
  );

  return (
    <section
      className={tuckClass}
      style={{
        background,
        paddingBottom: roomBelow,
        color: 'var(--hf)',
        '--hf': heroText?.fg ?? 'var(--hero-fg)',
        '--hf-muted': heroText?.muted ?? 'var(--hero-fg-muted)',
        '--hf-inverse': heroText?.inverse ?? 'var(--hero-fg-inverse)',
      } as React.CSSProperties}
    >
      <div className={`container mx-auto px-4 ${large ? 'py-14 md:py-20' : 'py-10 md:py-14'}`}>
        {videoSrc ? (
          <div className="flex flex-col md:flex-row md:items-center gap-6 md:gap-14">
            {text}
            <div className="md:flex-1 w-full">
              <div className="relative w-full rounded-xl overflow-hidden shadow-2xl aspect-video">
                <EmbedGate src={videoSrc} title={title || t('video')} className="absolute inset-0">
                  <iframe
                    src={videoSrc}
                    className="absolute inset-0 w-full h-full"
                    allow="fullscreen; picture-in-picture"
                    allowFullScreen
                    loading="lazy"
                    referrerPolicy="strict-origin-when-cross-origin"
                    title={title || t('video')}
                  />
                </EmbedGate>
              </div>
            </div>
          </div>
        ) : text}
      </div>
    </section>
  );
}
