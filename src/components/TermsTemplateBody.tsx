import { useMemo } from 'react';
import { useLanguage } from '@/hooks/useLanguage';
import { useTermsContext } from '@/hooks/useTermsContext';
import { buildTermsHtml } from '@/lib/termsOfService';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { legalLanguage } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';

/**
 * The neutral default terms (src/lib/termsOfService.ts), shown until a block
 * version is published in Admin → Pages → Terms.
 */
export function TermsTemplateBody({ lang: pageLang }: { lang?: AppLanguage } = {}) {
  const { language } = useLanguage();
  const lang = legalLanguage('terms', pageLang ?? language);
  const ctx = useTermsContext(lang);
  const html = useMemo(() => buildTermsHtml(ctx), [ctx]);

  return (
    <div
      lang={lang === language ? undefined : lang}
      className="prose dark:prose-invert prose-stone max-w-none text-foreground text-sm leading-relaxed"
      dangerouslySetInnerHTML={{ __html: renderSafeHtml(html) }}
    />
  );
}
