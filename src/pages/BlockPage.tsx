import { useMemo } from 'react';
import { Helmet } from 'react-helmet-async';
import { Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { useAddressLanguage } from '@/hooks/useAddressLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { blockPagePath } from '@/lib/blocks/paths';
import { pageVersion } from '@/lib/languages';
import { isSystemPageKey, systemPagePath } from '@/lib/blocks/systemPages';
import { campaignPath } from '@/lib/blocks/campaignPages';
import NotFound from './NotFound';
import { PageTitle } from '@/components/PageTitle';

/**
 * Public block page, `/<language>/page/:slug`. Shows the page in the chosen
 * language and falls back to another one (`pageVersion`). RLS only lets published
 * pages through; admin also sees drafts (with a marker), which
 * works as a preview.
 */
export default function BlockPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const addressLanguage = useAddressLanguage();
  const { t } = useTranslation('common');

  const { data: page, isLoading } = useQuery({
    queryKey: ['block-page', slug, language],
    enabled: !!slug,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pages')
        // '*' so that the page also works before the system_key migration has run.
        .select('*')
        .eq('slug', slug);
      if (error) throw error;
      const rows = data ?? [];
      return pageVersion(rows, language) ?? null;
    },
    staleTime: 60 * 1000,
  });

  // A campaign page is reached at the campaign's address; fetch the campaign's slug.
  const campaignId = (page as { campaign_id?: string | null } | null)?.campaign_id ?? null;
  const { data: campaignSlug, isLoading: campaignLoading } = useQuery({
    queryKey: ['block-page-campaign', campaignId],
    enabled: !!campaignId,
    queryFn: async () => {
      const { data } = await supabase.from('campaigns').select('slug').eq('id', campaignId!).maybeSingle();
      return (data?.slug as string | undefined) ?? null;
    },
  });

  const blocks = useMemo(() => {
    if (!page) return [];
    const { doc, warnings } = parseBlocksDoc(page.blocks);
    if (warnings.length) console.warn(`Blocksidan "${page.slug}":`, warnings);
    return doc.blocks;
  }, [page]);

  if (isLoading || (campaignId && campaignLoading)) return <><PageTitle title={t('common:loading')} /><Navbar /><main className="min-h-[60vh]" aria-busy="true" /></>;
  if (!page) return <NotFound />;
  if (campaignId) {
    return campaignSlug ? <Navigate to={campaignPath(campaignSlug, addressLanguage(page.lang))} replace /> : <NotFound />;
  }
  // A system page is reached at its usual address (/sv, /sv/services, …).
  if (isSystemPageKey(page.system_key)) return <Navigate to={systemPagePath(page.system_key, addressLanguage(page.lang))} replace />;

  const title = page.seo_title?.trim() || page.title;
  const description = page.seo_description?.trim() || undefined;
  const canonical = `${settings.siteUrl}${blockPagePath(page.slug, addressLanguage(page.lang))}`;
  const ogImage = page.og_image_url || settings.ogImageUrl || `${settings.siteUrl}/og-default.png`;
  const firstIsHero = blocks[0]?.type === 'hero';

  return (
    <>
      <Helmet>
        <title>{`${title} — ${settings.ownerName}`}</title>
        {description && <meta name="description" content={description} />}
        <link rel="canonical" href={canonical} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={title} />
        {description && <meta property="og:description" content={description} />}
        <meta property="og:image" content={ogImage} />
        {page.status !== 'published' && <meta name="robots" content="noindex" />}
      </Helmet>

      <Navbar />

      {page.status !== 'published' && (
        <div role="status" className="bg-accent text-accent-foreground text-center text-sm py-2 px-4">
          {t('pageDraftBanner')}
        </div>
      )}

      <main>
        {/* The page must have an h1 even when it does not start with a hero. */}
        {!firstIsHero && <h1 className="sr-only">{page.title}</h1>}
        <BlockRenderer blocks={blocks} />
      </main>

      <Footer />
    </>
  );
}
