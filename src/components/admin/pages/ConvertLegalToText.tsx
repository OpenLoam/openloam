import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { usePrivacyContext } from '@/hooks/usePrivacyContext';
import { useTermsContext } from '@/hooks/useTermsContext';
import { useAccessibilityContext } from '@/hooks/useAccessibilityContext';
import { buildPrivacyHtml } from '@/lib/privacyPolicy';
import { buildTermsHtml } from '@/lib/termsOfService';
import { buildAccessibilityHtml } from '@/lib/accessibilityStatement';
import type { LegalTextProps } from '@/components/blocks/LegalTextBlock';
import { legalLanguage } from '@/i18n/legalTexts';
import type { AppLanguage } from '@/lib/languages';

type Props = { document: LegalTextProps['document']; lang: AppLanguage; onConvert: (html: string) => void };

/**
 * "Convert to text" for the legal template block: replaces it with a text block holding today's
 * template text, so admin can edit the wording. The text no longer follows the settings after
 * that, which the confirmation says. Only the chosen document's settings are read.
 */
export function ConvertLegalToText({ document, lang, onConvert }: Props) {
  if (document === 'terms') return <TermsConvert lang={lang} onConvert={onConvert} />;
  if (document === 'accessibility') return <AccessibilityConvert lang={lang} onConvert={onConvert} />;
  return <PrivacyConvert lang={lang} onConvert={onConvert} />;
}

type Inner = Omit<Props, 'document'>;

function PrivacyConvert({ lang, onConvert }: Inner) {
  const ctx = usePrivacyContext(legalLanguage('integritet', lang));
  const html = useMemo(() => buildPrivacyHtml(ctx), [ctx]);
  return <ConvertButton html={html} onConvert={onConvert} />;
}

function TermsConvert({ lang, onConvert }: Inner) {
  const ctx = useTermsContext(legalLanguage('terms', lang));
  const html = useMemo(() => buildTermsHtml(ctx), [ctx]);
  return <ConvertButton html={html} onConvert={onConvert} />;
}

function AccessibilityConvert({ lang, onConvert }: Inner) {
  const ctx = useAccessibilityContext(legalLanguage('accessibility', lang));
  const html = useMemo(() => buildAccessibilityHtml(ctx), [ctx]);
  return <ConvertButton html={html} onConvert={onConvert} />;
}

function ConvertButton({ html, onConvert }: { html: string; onConvert: (html: string) => void }) {
  const { t } = useTranslation('admin');
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <FileText className="w-4 h-4 mr-1.5" aria-hidden="true" />
          {t('pages.legalConvert.button')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('pages.legalConvert.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('pages.legalConvert.description')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('pages.legalConvert.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => onConvert(html)}>{t('pages.legalConvert.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
