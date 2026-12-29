import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { fetchSentEmailFull } from './sentEmails';
import { LanguageButtons } from '@/components/admin/ContentLanguageTabs';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage, cleanTranslations } from '@/lib/contentTranslations';
import type { AppLanguage } from '@/lib/languages';

/** Shows a sent email. The html is fetched only when the dialog opens and is sanitised before it is rendered. */
export function EmailPreviewDialog({ emailId, onClose }: { emailId: string | null; onClose: () => void }) {
  const { t } = useTranslation('admin');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sent-emails', 'full', emailId],
    queryFn: () => fetchSentEmailFull(emailId as string),
    enabled: !!emailId,
    staleTime: 5 * 60 * 1000,
  });

  const { enabled } = useLanguages();
  const base = baseLanguage(enabled);
  const [picked, setPicked] = useState<AppLanguage | null>(null);
  /** The versions that were sent. The first is what everybody without one of their own got (English before it, if there is one). */
  const versions: { lang: AppLanguage; subject: string; html: string }[] = data ? [
    // With an English version beside it, the first text is Swedish, also if the site no longer offers Swedish.
    { lang: data.html_en?.trim() ? 'sv' : base, subject: data.subject, html: data.html },
    ...(data.html_en?.trim() ? [{ lang: 'en', subject: data.subject_en?.trim() || data.subject, html: data.html_en }] : []),
    ...Object.entries(cleanTranslations(data.translations)).map(([lang, v]) => ({ lang, subject: v.subject || data.subject, html: v.html ?? '' })),
  ] : [];
  const shown = versions.find((v) => v.lang === picked) ?? versions[0];

  return (
    <Dialog open={!!emailId} onOpenChange={(open) => { if (!open) { setPicked(null); onClose(); } }}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{shown?.subject ?? t('email.previewTitle')}</DialogTitle>
        </DialogHeader>
        {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
        {isError && <p className="text-sm text-destructive">{t('email.previewError')}</p>}
        {versions.length > 1 && (
          <LanguageButtons languages={versions.map((v) => v.lang)} value={shown.lang} onChange={setPicked} label={t('email.previewVersion')} />
        )}
        {shown && (
          <div
            className="prose prose-sm max-w-none text-foreground"
            dangerouslySetInnerHTML={{ __html: renderSafeHtml(shown.html) }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
