import { CircleHelp, LifeBuoy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { siteConfig } from '@/config/site';
import { useLanguage } from '@/hooks/useLanguage';
import { buildSupportMailto, helpUrl } from '@/lib/helpLinks';

/**
 * "?" linking to the help page for the active admin tab and a "Contact support" link.
 * Both are optional: without `VITE_HELP_BASE_URL` / `VITE_SUPPORT_EMAIL` nothing is rendered.
 */
export function AdminHelp({ tab }: { tab: string }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();

  const help = helpUrl(tab, language);
  const mailto = buildSupportMailto({
    email: siteConfig.supportEmail,
    siteUrl: siteConfig.url,
    tab,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    language,
    labels: {
      subject: t('help.mailSubject'),
      intro: t('help.mailIntro'),
      site: t('help.mailSite'),
      tab: t('help.mailTab'),
      browser: t('help.mailBrowser'),
      language: t('help.mailLanguage'),
    },
  });
  if (!help && !mailto) return null;

  return (
    <div className="flex items-center justify-end gap-3 pt-2 text-sm text-muted-foreground">
      {mailto && (
        <a href={mailto} className="inline-flex items-center gap-1.5 hover:text-foreground">
          <LifeBuoy className="w-4 h-4" aria-hidden="true" />
          {t('help.contactSupport')}
        </a>
      )}
      {help && (
        <a
          href={help}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('help.open', { tab: t(`tabs.${tab}`) })}
          title={t('help.open', { tab: t(`tabs.${tab}`) })}
          className="inline-flex items-center hover:text-foreground"
        >
          <CircleHelp className="w-5 h-5" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
