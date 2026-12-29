import { route } from '@/lib/routes';
import { useQuery } from '@tanstack/react-query';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowRight } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { resolvePageHero } from '@/lib/designTokens';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { contentLang } from '@/lib/languages';

// Old sv defaults (fallback if body is missing and admin has not saved)
const DEFAULT_VISION = '';
const DEFAULT_MISSION = '';
const DEFAULT_BAKGRUND = '';
const DEFAULT_TRAINING = '';

function AboutContent() {
  const { t } = useTranslation('about');
  const { language } = useLanguage();
  const settings = useSiteSettings();

  const { data: content, isLoading: contentLoading } = useQuery({
    queryKey: ['site-content-om', language],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', 'om')
        .eq('lang', language);
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
  });

  // Fall back to sv content if English is missing
  const { data: svContent, isLoading: svLoading } = useQuery({
    queryKey: ['site-content-om', 'sv'],
    queryFn: async () => {
      const { data } = await supabase
        .from('site_content')
        .select('key, value')
        .eq('page', 'om')
        .eq('lang', 'sv');
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
    enabled: contentLang(language) === 'en',
  });

  const photoUrl = content?.photo_url || svContent?.photo_url || ''; // none ⇒ no image
  // Keep the photo's place until it is known whether there is one, so that the text does not jump.
  const photoPending = !photoUrl && (contentLoading || svLoading);
  const ogImage = photoUrl || settings.ogImageUrl || '/og-default.png';
  const badges   = (content?.badges || '').split('|').map(b => b.trim()).filter(Boolean);
  const intro    = content?.intro   || '';

  // body: WYSIWYG content. For English, fall back to Swedish if not set.
  const body = content?.body || (contentLang(language) === 'en' ? svContent?.body : null) || null;

  // Old sv fields — shown if body is missing (backwards compatibility)
  const vision       = svContent?.vision     || DEFAULT_VISION;
  const mission      = svContent?.mission    || DEFAULT_MISSION;
  const bakgrund     = svContent?.bakgrund   || DEFAULT_BAKGRUND;
  const bakgrundParas = bakgrund.split(/\n\n+/).filter(Boolean);
  const utbildningar  = (svContent?.utbildningar || DEFAULT_TRAINING).split('\n').map(u => u.trim()).filter(Boolean);

  // Page text that belongs to the installation: optional site_content keys, neutral defaults.
  const metaDescription = content?.metaDescription || intro
    || t('metaDescription', { name: settings.ownerName });
  const ctaTitle = content?.ctaTitle || t('ctaTitle');
  const ctaText  = content?.ctaText
    || t('ctaText');
  const ctaLabel = content?.ctaLabel || t('ctaLabel');
  // The hero strip carries the page's h1 when shown ⇒ the intro name becomes subordinate (h2).
  const { tokens } = useDesignTokens();
  const omHeroShown = resolvePageHero(tokens, 'om').show;

  return (
    <>
      <Helmet>
        <title>{t('title', { name: settings.ownerName })}</title>
        <meta name="description" content={metaDescription} />
        <meta property="og:title" content={t('title', { name: settings.ownerName })} />
        <meta property="og:description" content={metaDescription} />
        <meta property="og:image" content={ogImage.startsWith('/') ? `${settings.siteUrl}${ogImage}` : ogImage} />
        <link rel="canonical" href={`${settings.siteUrl}${route('about', language)}`} />
      </Helmet>

      <main className="container mx-auto px-4 py-16 max-w-3xl">

        {/* Personal intro */}
        <div className="flex flex-col sm:flex-row gap-8 items-start mb-14">
          {photoUrl && (
            <img
              src={photoUrl}
              alt={settings.ownerName}
              className="rounded-xl border border-border w-full sm:w-56 sm:h-72 object-cover shrink-0"
            />
          )}
          {photoPending && <div aria-hidden="true" className="w-full sm:w-56 sm:h-72 shrink-0" />}
          <div>
            {omHeroShown
              ? <h2 className="font-display text-3xl font-bold text-foreground mb-3">{settings.ownerName}</h2>
              : <h1 className="font-display text-4xl font-bold text-foreground mb-3">{settings.ownerName}</h1>}
            <div className="flex flex-wrap gap-2 mb-4">
              {badges.map((b) => (
                <Badge key={b} variant="secondary">{b}</Badge>
              ))}
            </div>
            <p className="text-muted-foreground">{intro}</p>
          </div>
        </div>

        {/* Content: WYSIWYG body if available, otherwise old structured fields (sv fallback) */}
        {body ? (
          <div
            lang={!content?.body && svContent?.body ? 'sv' : undefined}
            className="prose dark:prose-invert prose-lg max-w-none mb-14
              prose-headings:font-display prose-headings:text-foreground
              prose-p:text-muted-foreground prose-p:leading-relaxed
              prose-li:text-muted-foreground
              prose-a:text-accent
              prose-img:rounded-xl prose-img:border prose-img:border-border"
            dangerouslySetInnerHTML={{ __html: renderSafeHtml(body) }}
          />
        ) : (
          <>
            <section className="mb-10">
              <h2 className="font-display text-2xl font-bold text-foreground mb-4">{t('sections.vision')}</h2>
              <p className="text-muted-foreground leading-relaxed">{vision}</p>
            </section>
            <section className="mb-10">
              <h2 className="font-display text-2xl font-bold text-foreground mb-4">{t('sections.mission')}</h2>
              <p className="text-muted-foreground leading-relaxed">{mission}</p>
            </section>
            <section className="mb-10">
              <h2 className="font-display text-2xl font-bold text-foreground mb-4">{t('sections.background')}</h2>
              <div className="space-y-4 text-muted-foreground leading-relaxed">
                {bakgrundParas.map((para, i) => <p key={i}>{para}</p>)}
              </div>
            </section>
            <section className="mb-14">
              <h2 className="font-display text-2xl font-bold text-foreground mb-4">{t('sections.training')}</h2>
              <ul className="space-y-2">
                {utbildningar.map((u) => (
                  <li key={u} className="flex items-start gap-2 text-muted-foreground">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                    {u}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        {/* CTA */}
        <div className="bg-accent/5 border border-accent/20 rounded-xl p-8 text-center">
          <h3 className="font-display text-xl font-semibold text-foreground mb-2">
            {ctaTitle}
          </h3>
          <p className="text-muted-foreground mb-6">{ctaText}</p>
          <Button asChild>
            <Link to={route('contact', language)}>
              {ctaLabel}
              <ArrowRight className="w-4 h-4 ml-2" />
            </Link>
          </Button>
        </div>
      </main>

    </>
  );
}

/** The About page: block version if one is published, otherwise the built-in look. */
export default function About() {
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const { t } = useTranslation('about');

  return (
    <>
      <Helmet>
        <title>{t('title', { name: settings.ownerName })}</title>
        <link rel="canonical" href={`${settings.siteUrl}${route('about', language)}`} />
      </Helmet>

      <Navbar />

      <SystemPage
        systemKey="om"
        legacy={(
          <>
            <PageHero page="om" align="center" whenOff="hidden" defaultTitle={t('title', { name: settings.ownerName })} />
            <AboutContent />
          </>
        )}
      />

      <Footer />
    </>
  );
}
