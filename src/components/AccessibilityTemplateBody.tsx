import { useMemo } from 'react';
import { useLanguage } from '@/hooks/useLanguage';
import { useAccessibilityContext } from '@/hooks/useAccessibilityContext';
import { buildAccessibilityHtml } from '@/lib/accessibilityStatement';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { legalLanguage } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';

/**
 * The neutral default accessibility statement (src/lib/accessibilityStatement.ts), shown until a block
 * version is published in Admin → Pages → Accessibility statement.
 */
export function AccessibilityTemplateBody({ lang: pageLang }: { lang?: AppLanguage } = {}) {
  const { language } = useLanguage();
  const lang = legalLanguage('accessibility', pageLang ?? language);
  const ctx = useAccessibilityContext(lang);
  const html = useMemo(() => buildAccessibilityHtml(ctx), [ctx]);

  return (
    <div
      lang={lang === language ? undefined : lang}
      className="prose dark:prose-invert prose-stone max-w-none text-foreground text-sm leading-relaxed"
      dangerouslySetInnerHTML={{ __html: renderSafeHtml(html) }}
    />
  );
}
