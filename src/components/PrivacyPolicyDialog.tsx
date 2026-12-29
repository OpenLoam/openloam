import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { PrivacyPolicyContent } from '@/components/PrivacyPolicyContent';
import { useLanguage } from '@/hooks/useLanguage';
import { privacyTitle } from '@/lib/privacyPolicy';
import { route } from '@/lib/routes';
import { legalLanguage } from '@/i18n/legalTexts';

/**
 * Link that opens the privacy policy in a dialog, so it can be read
 * before accepting it (e.g. at signup) without leaving the
 * form. May sit inside a <label>: the click does not tick the box.
 */
export function PrivacyPolicyDialogLink({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation('signup');
  const { language } = useLanguage();
  const lang = legalLanguage('integritet', language);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // Inside a <label> the click would otherwise also tick the box.
          e.preventDefault();
          setOpen(true);
        }}
        className="text-accent font-medium underline underline-offset-2 hover:no-underline"
        aria-haspopup="dialog"
      >
        {children}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
            <DialogTitle>{privacyTitle(lang)}</DialogTitle>
            <DialogDescription className="sr-only">{t('privacyDialogDesc')}</DialogDescription>
          </DialogHeader>
          <div className="overflow-y-auto px-6 py-4">
            {open && <PrivacyPolicyContent />}
          </div>
          <DialogFooter className="px-6 py-4 border-t border-border sm:justify-between gap-2">
            <a
              href={route('privacy', language)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground self-center"
            >
              {t('privacyOpenNewTab')}
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
            <Button type="button" onClick={() => setOpen(false)}>{t('privacyDialogClose')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
