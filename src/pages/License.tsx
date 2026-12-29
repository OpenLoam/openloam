import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { Navbar } from '@/components/Navbar';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { siteConfig } from '@/config/site';
import { route } from '@/lib/routes';

const LICENSE_TEXT_URL = 'https://www.gnu.org/licenses/agpl-3.0.html';

/**
 * The license page (AGPL §0 "Appropriate Legal Notices"): copyright, license,
 * warranty disclaimer and links to source code and license text. Reached via
 * "License" in PoweredBy and must work even when the site is locked. A higher
 * tier that hides the footer keeps the notice here.
 */
export default function License() {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const linkClass = 'underline underline-offset-2 break-all hover:text-foreground transition-colors';

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${t('license.title')} — ${settings.ownerName}`}</title>
        <link rel="canonical" href={`${settings.siteUrl}${route('license', language)}`} />
      </Helmet>
      <Navbar />
      <main className="container mx-auto px-4 py-12 max-w-reading">
        <h1 className="font-heading text-3xl text-foreground mb-6">{t('license.title')}</h1>
        <div className="space-y-4 text-sm leading-relaxed text-foreground">
          <p>{t('license.intro')}</p>
          <p className="font-medium">{t('license.copyright')}</p>
          <p>{t('license.terms')}</p>
          <p>{t('license.warranty')}</p>
          <ul className="space-y-1">
            <li>
              {t('license.sourceLabel')}{' '}
              <a href={siteConfig.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                {siteConfig.sourceUrl}
              </a>
            </li>
            <li>
              {t('license.licenseTextLabel')}{' '}
              <a href={LICENSE_TEXT_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
                GNU AGPL-3.0
              </a>
            </li>
          </ul>
          <p className="text-muted-foreground">{t('license.content')}</p>
        </div>
        <div className="mt-10 pt-6 border-t border-border">
          <Link to={route('home', language)} className="text-sm text-accent hover:underline">
            ← {t('license.back')}
          </Link>
        </div>
      </main>
    </div>
  );
}
