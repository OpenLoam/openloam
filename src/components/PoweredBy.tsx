import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { siteConfig } from '@/config/site';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';

// Attribution per the AGPL plan: a discreet text link in the footer, plus a link to
// the license page (copyright, license, no warranty). "OpenLoam" is a name and
// is not translated.
export function PoweredBy({ className = '' }: { className?: string }) {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  if (!siteConfig.showPoweredBy) return null;
  const linkClass = 'underline underline-offset-2 hover:text-foreground transition-colors';
  return (
    <p className={`text-xs text-muted-foreground ${className}`.trim()}>
      {t('poweredBy')} OpenLoam ·{' '}
      <a href={siteConfig.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {t('sourceCode')}
      </a>{' '}
      ·{' '}
      <Link to={route('license', language)} className={linkClass}>
        {t('licenseLink')}
      </Link>
    </p>
  );
}
