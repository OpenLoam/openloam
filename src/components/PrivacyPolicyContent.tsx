import { useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { useSystemPage } from '@/hooks/useSystemPage';
import { usePrivacyContext } from '@/hooks/usePrivacyContext';
import { BlockRenderer } from '@/components/blocks/BlockRenderer';
import { parseBlocksDoc } from '@/lib/blocks/parse';
import { buildPrivacyHtml } from '@/lib/privacyPolicy';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { legalLanguage } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';

/**
 * The neutral default template (src/lib/privacyPolicy.ts), which applies until a
 * block version is published in Admin → Pages → Privacy policy.
 */
export function PrivacyTemplateBody({ lang: pageLang }: { lang?: AppLanguage } = {}) {
  const { language } = useLanguage();
  const lang = legalLanguage('integritet', pageLang ?? language);
  const ctx = usePrivacyContext(lang);
  const html = useMemo(() => buildPrivacyHtml(ctx), [ctx]);

  return (
    <div
      lang={lang === language ? undefined : lang}
      className="prose dark:prose-invert prose-stone max-w-none text-foreground text-sm leading-relaxed"
      dangerouslySetInnerHTML={{ __html: renderSafeHtml(html) }}
    />
  );
}

/**
 * The privacy policy content without page chrome (no header, no <main>,
 * no Helmet), for showing inside another view, e.g. the dialog at
 * signup. Same source as /integritet: published block version in the
 * visitor's language, otherwise the default template.
 */
export function PrivacyPolicyContent() {
  const { page, isLoading } = useSystemPage('integritet');

  const blocks = useMemo(() => {
    if (!page) return [];
    return parseBlocksDoc(page.blocks).doc.blocks;
  }, [page]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-12" aria-busy="true">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!page) return <PrivacyTemplateBody />;
  // preview: no header to pull a hero up under.
  return <BlockRenderer blocks={blocks} preview />;
}
