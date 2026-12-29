import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { PoweredBy } from '@/components/PoweredBy';
import { useLanguage } from '@/hooks/useLanguage';
import { Navbar } from '@/components/Navbar';
import { SystemPage } from '@/components/SystemPage';
import { route } from '@/lib/routes';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { termsTitle } from '@/lib/termsOfService';
import { TermsTemplateBody } from '@/components/TermsTemplateBody';
import { legalLanguage } from '@/i18n/legalTexts';

/** The default template as a full page, until a block version is published in Admin → Pages. */
function TermsTemplate() {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const lang = legalLanguage('terms', language);

  return (
    <main className="container mx-auto px-4 py-12 max-w-reading">
      {/* The template heading is an <h2> (the same HTML becomes a text block in the page builder); hidden h1 as in SystemPage. */}
      <h1 className="sr-only">{termsTitle(lang)}</h1>
      <TermsTemplateBody />
      <div className="mt-10 pt-6 border-t border-border">
        <Link to={route('home', language)} className="text-sm text-accent hover:underline">
          ← {t('backToHome')}
        </Link>
      </div>
    </main>
  );
}

/** Block version if one is published, otherwise the default template. */
export default function Terms() {
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const lang = legalLanguage('terms', language);

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${termsTitle(lang)} — ${settings.ownerName}`}</title>
        <link rel="canonical" href={`${settings.siteUrl}${route('terms', language)}`} />
      </Helmet>
      <Navbar />
      <SystemPage systemKey="villkor" legacy={<TermsTemplate />} />
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
