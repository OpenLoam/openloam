import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Mail, Phone, ExternalLink, CalendarDays } from 'lucide-react';
import { Facebook, Instagram, Linkedin } from '@/components/icons/brandIcons';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useLanguage } from '@/hooks/useLanguage';
import { usePageContent } from '@/hooks/usePageContent';
import { route } from '@/lib/routes';

function ContactOptions() {
  // `?om=<title>` from the Contact button ⇒ prefilled subject in the email link.
  const [searchParams] = useSearchParams();
  const { t: tCommon } = useTranslation('common');
  const about = (searchParams.get('om') ?? '').trim().slice(0, 150);
  const mailSubject = about ? `?subject=${encodeURIComponent(`${tCommon('contactSubjectPrefix')}: ${about}`)}` : '';
  const settings = useSiteSettings();
  const { t } = useTranslation('contact');
  const { language } = useLanguage();
  const { data: content } = usePageContent('kontakt', language);

  return (
    <>
      <div className="container mx-auto px-4 py-16 max-w-2xl">
        <div className="space-y-4">

          {/* Book online */}
          {settings.bookingUrl && (
          <div className="bg-card border border-border rounded-xl p-6">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                <CalendarDays className="w-5 h-5 text-accent" />
              </div>
              <div className="flex-1">
                <h2 className="font-semibold text-foreground mb-1">{t('bookTitle')}</h2>
                <p className="text-muted-foreground text-sm mb-4">
                  {t('bookText')}
                </p>
                <Button asChild>
                  <a
                    href={settings.bookingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('bookButton')}
                    <ExternalLink className="w-4 h-4 ml-2" />
                  </a>
                </Button>
              </div>
            </div>
          </div>
          )}

          {/* Email and phone */}
          <div className="bg-card border border-border rounded-xl p-6">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5 text-accent" />
              </div>
              <div>
                <h2 className="font-semibold text-foreground mb-1">{t('emailTitle')}</h2>
                <p className="text-muted-foreground text-sm mb-3">
                  {content?.emailIntro || t('emailText')}
                </p>
                <div className="space-y-2 text-sm">
                  <a
                    href={`mailto:${settings.contactEmail}${mailSubject}`}
                    className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Mail className="w-4 h-4" />
                    {settings.contactEmail}
                  </a>
                  {settings.ownerPhone && (
                  <a
                    href={`tel:${settings.ownerPhone}`}
                    className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Phone className="w-4 h-4" />
                    {settings.ownerPhone}
                  </a>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Social media */}
          {(settings.social.instagram || settings.social.facebook || settings.social.linkedin) && (
          <div className="bg-card border border-border rounded-xl p-6">
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-lg bg-accent/10 flex items-center justify-center shrink-0">
                <Instagram className="w-5 h-5 text-accent" />
              </div>
              <div>
                <h2 className="font-semibold text-foreground mb-1">{t('socialTitle')}</h2>
                <p className="text-muted-foreground text-sm mb-3">
                  {t('socialText')}
                </p>
                <div className="space-y-2 text-sm">
                  {settings.social.instagram && (
                  <a
                    href={settings.social.instagram}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Instagram className="w-4 h-4" />
                    {settings.social.instagram.replace('https://www.instagram.com/', '').replace(/\/$/, '')}
                  </a>
                  )}
                  {settings.social.facebook && (
                  <a
                    href={settings.social.facebook}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Facebook className="w-4 h-4" />
                    {settings.social.facebook.replace('https://www.facebook.com/', '').replace(/\/$/, '')}
                  </a>
                  )}
                  {settings.social.linkedin && (
                  <a
                    href={settings.social.linkedin}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Linkedin className="w-4 h-4" />
                    {`LinkedIn — ${settings.ownerName}`}
                  </a>
                  )}
                </div>
              </div>
            </div>
          </div>
          )}

        </div>
      </div>
    </>
  );
}

/** Block version if one is published, otherwise the built-in look. */
export default function Contact() {
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const { t } = useTranslation('contact');
  const { data: content } = usePageContent('kontakt', language);

  return (
    <>
      <Helmet>
        <title>{t('pageTitle', { name: settings.ownerName })}</title>
        <meta
          name="description"
          content={content?.metaDescription || t('metaDescription', { name: settings.ownerName })}
        />
        <meta property="og:title" content={t('pageTitle', { name: settings.ownerName })} />
        <meta property="og:description" content={t('ogDescription', { name: settings.ownerName })} />
        <link rel="canonical" href={`${settings.siteUrl}${route('contact', language)}`} />
      </Helmet>

      <Navbar />

      <SystemPage
        systemKey="kontakt"
        native={<ContactOptions />}
        legacy={(
          <>
            <PageHero
              page="kontakt"
              align="center"
              defaultTitle={t('title')}
              defaultSubtitle={t('subtitle')}
            />
            <main><ContactOptions /></main>
          </>
        )}
      />

      <Footer />
    </>
  );
}
