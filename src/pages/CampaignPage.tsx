import { route } from '@/lib/routes';
import { useMemo } from 'react';
import { Helmet } from 'react-helmet-async';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { useSiteName } from '@/hooks/useSiteName';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useCampaign, useCampaignPages, type Campaign, type CampaignPageRow } from '@/hooks/useCampaign';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { campaignPath } from '@/lib/blocks/paths';
import { shownLanguage } from '@/lib/shownLanguage';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import {
  CampaignHero, CampaignCountdown, CampaignCoupon, CampaignVideo, CampaignBody, CampaignOffers, CampaignFreebie,
} from '@/components/campaign/CampaignSections';
import { CampaignContext, localizedCampaign } from '@/components/campaign/campaignContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, Eye, ArrowLeft } from 'lucide-react';
import { PageTitle } from '@/components/PageTitle';

/**
 * The campaign page, `/kampanj/:slug` and `/campaign/:slug`.
 *
 * If the campaign has a block version in the visitor's language it is rendered, otherwise
 * the regular layout. Publicly the page only gets published block versions, and
 * RLS only lets them through while the campaign is active. In the preview
 * (`?preview=1`, admin) a draft is also shown, with a marker.
 */
export default function CampaignPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const isPreview = searchParams.get('preview') === '1';
  const { language } = useLanguage();
  const { enabled: languages } = useLanguages();
  const { t } = useTranslation('kampanj');
  const settings = useSiteSettings();
  const { siteName } = useSiteName();

  const { data: campaign, isLoading, error } = useCampaign(slug ? { slug } : null, isPreview);
  const { data: pages, isLoading: pagesLoading } = useCampaignPages(campaign?.id);

  const page = useMemo<CampaignPageRow | null>(() => {
    const row = pages?.find((p) => p.lang === language) ?? null;
    if (!row) return null;
    // Admin gets drafts via RLS; they are only shown in the preview.
    return row.status === 'published' || isPreview ? row : null;
  }, [pages, language, isPreview]);

  if (isLoading || (campaign && pagesLoading)) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('common:loading')} />
        <Navbar />
        <main className="flex justify-center items-center min-h-[50vh]">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </main>
        <Footer />
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('public.notFoundTitle')} />
        <Navbar />
        <main className="container mx-auto px-4 py-20 text-center">
          <h1 className="text-2xl font-bold text-foreground mb-4">{t('public.notFoundTitle')}</h1>
          <p className="text-muted-foreground mb-6">{t('public.notFoundText')}</p>
          <Link to={route('home', language)}>
            <Button variant="outline">{t('public.goHome')}</Button>
          </Link>
        </main>
        <Footer />
      </div>
    );
  }

  const { title, description } = localizedCampaign(campaign, language);
  const seoTitle = page?.seo_title?.trim() || title;
  const seoDescription = page?.seo_description?.trim() || description;
  const ogImage = page?.og_image_url || campaign.cover_image_url;
  // A block version is always in the visitor's language; the regular layout may fall back to another one.
  const canonicalLanguage = page ? page.lang : shownLanguage(campaign, language, languages);

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${seoTitle} — ${siteName}`}</title>
        {seoDescription && <meta name="description" content={seoDescription} />}
        <link rel="canonical" href={`${settings.siteUrl}${campaignPath(campaign.slug, canonicalLanguage)}`} />
        {ogImage && <meta property="og:image" content={ogImage} />}
        <meta property="og:title" content={seoTitle} />
        {seoDescription && <meta property="og:description" content={seoDescription} />}
        {isPreview && <meta name="robots" content="noindex" />}
      </Helmet>

      <Navbar />

      {isPreview && (
        <div className="sticky top-0 z-50 bg-amber-400 text-amber-950 px-4 py-2 flex items-center justify-between text-sm font-medium shadow-md">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4" />
            <span>{t('public.previewBanner')}</span>
            <Badge className="bg-amber-600 text-white border-0 text-xs">{campaign.status}</Badge>
          </div>
          <a href="/admin" className="flex items-center gap-1 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" /> {t('public.backToAdmin')}
          </a>
        </div>
      )}

      {page ? <CampaignBlocks campaign={campaign} page={page} /> : <CampaignLegacy campaign={campaign} />}

      <Footer />
    </div>
  );
}

/** The block version. The campaign blocks read the campaign from `CampaignContext`. */
function CampaignBlocks({ campaign, page }: { campaign: Campaign; page: CampaignPageRow }) {
  const { t } = useTranslation('kampanj');
  const blocks = useMemo(() => {
    const { doc, warnings } = parseBlocksDoc(page.blocks);
    if (warnings.length) console.warn(`Kampanjsidan "${campaign.slug}":`, warnings);
    return doc.blocks;
  }, [page, campaign.slug]);
  const firstIsHero = blocks[0]?.type === 'hero' || blocks[0]?.type === 'campaignHero';

  return (
    <CampaignContext.Provider value={campaign}>
      {page.status !== 'published' && (
        <div role="status" className="bg-accent text-accent-foreground text-center text-sm py-2 px-4">
          {t('public.pageDraft')}
        </div>
      )}
      <main>
        {/* The page must have an h1 even when it does not start with a hero. */}
        {!firstIsHero && <h1 className="sr-only">{page.title}</h1>}
        <BlockRenderer blocks={blocks} />
      </main>
    </CampaignContext.Provider>
  );
}

/** The regular layout (campaigns without a block version), the original one. */
function CampaignLegacy({ campaign }: { campaign: Campaign }) {
  return (
    <main>
      <CampaignHero campaign={campaign} />
      <div className="container mx-auto px-4 py-12 max-w-4xl space-y-16">
        <CampaignCountdown campaign={campaign} />
        <CampaignCoupon campaign={campaign} />
        <CampaignVideo campaign={campaign} />
        <CampaignBody campaign={campaign} />
        <CampaignOffers campaign={campaign} />
        <CampaignFreebie campaign={campaign} />
      </div>
    </main>
  );
}
