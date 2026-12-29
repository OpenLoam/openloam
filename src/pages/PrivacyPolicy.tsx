import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { PoweredBy } from '@/components/PoweredBy';
import { useLanguage } from '@/hooks/useLanguage';
import { Navbar } from '@/components/Navbar';
import { SystemPage } from '@/components/SystemPage';
import { route } from '@/lib/routes';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { privacyTitle } from '@/lib/privacyPolicy';
import { PrivacyTemplateBody } from '@/components/PrivacyPolicyContent';
import { legalLanguage } from '@/i18n/legalTexts';

/** The default template as a full page, until a block version is published in Admin → Pages. */
function PrivacyTemplate() {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const lang = legalLanguage('integritet', language);

  return (
    <main className="container mx-auto px-4 py-12 max-w-reading">
      {/* The template's heading is <h2> (the same HTML becomes a text block in the page builder); hidden h1 as in SystemPage. */}
      <h1 className="sr-only">{privacyTitle(lang)}</h1>
      <PrivacyTemplateBody />
      <div className="mt-10 pt-6 border-t border-border">
        <Link to={route('home', language)} className="text-sm text-accent hover:underline">
          ← {t('backToHome')}
        </Link>
      </div>
    </main>
  );
}

/** Block version if one is published, otherwise the default template. */
export default function PrivacyPolicy() {
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const lang = legalLanguage('integritet', language);

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${privacyTitle(lang)} — ${settings.ownerName}`}</title>
        <link rel="canonical" href={`${settings.siteUrl}${route('privacy', language)}`} />
      </Helmet>
      <Navbar />
      <SystemPage systemKey="integritet" legacy={<PrivacyTemplate />} />
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
