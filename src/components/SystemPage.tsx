import React, { useMemo } from 'react';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { useSystemPage } from '@/hooks/useSystemPage';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import type { SystemPageKey } from '@/lib/blocks/systemPages';

/**
 * The content of a system page (everything between header and footer). If the page has a
 * block version in the visitor's language it is rendered, with the page's own content
 * (`native`) where the "Page's own content" block sits. Otherwise `legacy` is rendered
 * — the built-in look — so nothing changes until a block version is published.
 *
 * `legacy` and `native` should be their own components, so that their data fetching
 * only runs when they are shown.
 */
export function SystemPage({ systemKey, legacy, native }: {
  systemKey: SystemPageKey;
  legacy: React.ReactNode;
  native?: React.ReactNode;
}) {
  const { page, isLoading } = useSystemPage(systemKey);
  const { t } = useTranslation('common');

  const blocks = useMemo(() => {
    if (!page) return [];
    const { doc, warnings } = parseBlocksDoc(page.blocks);
    if (warnings.length) console.warn(`Systemsidan "${systemKey}":`, warnings);
    return doc.blocks;
  }, [page, systemKey]);

  if (isLoading) return <main className="min-h-[60vh]" aria-busy="true" />;
  if (!page) return <>{legacy}</>;

  const seoTitle = page.seo_title?.trim();
  const description = page.seo_description?.trim();
  const firstIsHero = blocks[0]?.type === 'hero';

  return (
    <>
      {/* The page's own SEO fields win over the page component's defaults. */}
      {(seoTitle || description || page.og_image_url || page.status !== 'published') && (
        <Helmet>
          {seoTitle && <title>{seoTitle}</title>}
          {seoTitle && <meta property="og:title" content={seoTitle} />}
          {description && <meta name="description" content={description} />}
          {description && <meta property="og:description" content={description} />}
          {page.og_image_url && <meta property="og:image" content={page.og_image_url} />}
          {page.status !== 'published' && <meta name="robots" content="noindex" />}
        </Helmet>
      )}
      {page.status !== 'published' && (
        <div role="status" className="bg-accent text-accent-foreground text-center text-sm py-2 px-4">
          {t('draftBanner')}
        </div>
      )}
      <main>
        {/* The page must have an h1 even when it does not start with a hero. */}
        {!firstIsHero && <h1 className="sr-only">{page.title}</h1>}
        <BlockRenderer blocks={blocks} nativeContent={native} />
      </main>
    </>
  );
}
