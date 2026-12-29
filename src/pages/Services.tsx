import { route } from '@/lib/routes';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { ArrowRight, Loader2, Clock, Users } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { useModules } from '@/hooks/useModules';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { localized, withTranslations, type Translations } from '@/lib/contentTranslations';
import { useTextLang } from '@/hooks/useTextLang';

type ServiceCategory = {
  id: string;
  name: string;
  name_en: string | null;
  translations?: Translations;
  description: string | null;
  sort_order: number;
};

type Service = {
  id: string;
  title: string;
  title_en: string | null;
  slug: string;
  description: string | null;
  description_en: string | null;
  translations?: Translations;
  category_id: string | null;
  price_cents: number | null;
  currency: string;
  duration_minutes: number | null;
  max_participants: number | null;
  cover_image_url: string | null;
};

function ServiceList() {
  const { language } = useLanguage();
  const textLang = useTextLang();
  const { t } = useTranslation('tjanster');
  const { formatPrice } = useCurrencyPrefs();
  const { paymentsAllowed } = useModules();

  const { data: categories = [], isLoading: catsLoading } = useQuery({
    queryKey: ['public-service-categories'],
    queryFn: async () => {
      const { data, error } = await withTranslations((column) => supabase
        .from('service_categories')
        .select(`id, name, name_en, description, sort_order${column}`)
        .order('sort_order'));
      if (error) throw error;
      return data as ServiceCategory[];
    },
  });

  const { data: services = [], isLoading: servicesLoading } = useQuery({
    queryKey: ['public-services'],
    queryFn: async () => {
      const { data, error } = await withTranslations((column) => supabase
        .from('services')
        .select(`id, title, title_en, slug, description, description_en, category_id, price_cents, currency, duration_minutes, max_participants, cover_image_url${column}`)
        .eq('is_published', true)
        .order('sort_order'));
      if (error) throw error;
      return data as Service[];
    },
  });

  const isLoading = catsLoading || servicesLoading;

  // Group services: categories in sort_order order + "Other" last
  const grouped = [
    ...categories.map((cat) => ({
      id: cat.id,
      title: localized(cat, 'name', language),
      lang: textLang.ofText(cat, 'name'),
      description: cat.description ?? '',
      items: services.filter((s) => s.category_id === cat.id),
    })),
    {
      id: '__uncategorized__',
      title: t('other'),
      lang: undefined,
      description: '',
      items: services.filter((s) => s.category_id === null),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <div className="container mx-auto px-4 section-y max-w-5xl">
        {isLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : grouped.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <p className="text-lg mb-2">{t('comingSoon')}</p>
            <p className="text-sm">
              {t('contactDirectly')}{' '}
              <a href={`mailto:${siteConfig.contactEmail}`} className="underline hover:text-foreground">
                {siteConfig.contactEmail}
              </a>
            </p>
          </div>
        ) : (
          <div className="space-y-16">
            {grouped.map((section) => (
              <section key={section.id}>
                <div className="mb-8 text-center">
                  <h2 lang={section.lang} className="font-display text-2xl font-bold text-foreground mb-2">{section.title}</h2>
                  {section.description && (
                    <p className="text-muted-foreground">{section.description}</p>
                  )}
                </div>
                <div className="flex flex-wrap justify-center gap-6">
                  {section.items.map((service) => (
                    <div
                      key={service.id}
                      className="bg-card border border-border rounded-xl overflow-hidden card-shadow flex flex-col w-full sm:w-[calc(50%-12px)] lg:w-[calc(33.333%-16px)]"
                    >
                      {service.cover_image_url && (
                        <img
                          loading="lazy"
                          src={service.cover_image_url}
                          alt={localized(service, 'title', language)}
                          lang={textLang.ofText(service, 'title')}
                          className="w-full h-44 object-cover"
                        />
                      )}
                      <div className="p-5 flex flex-col flex-1">
                        <h3 lang={textLang.ofText(service, 'title')} className="font-display font-semibold text-lg text-foreground mb-2">
                          {localized(service, 'title', language)}
                        </h3>
                        {(service.description || service.description_en) && (
                          <p lang={textLang.ofText(service, 'description')} className="text-muted-foreground text-sm mb-4 flex-1">
                            {localized(service, 'description', language)}
                          </p>
                        )}
                        <div className="flex items-center gap-4 text-xs text-muted-foreground mb-4">
                          {service.duration_minutes && (
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {t('durationMinutes', { count: service.duration_minutes })}
                            </span>
                          )}
                          {service.max_participants && (
                            <span className="flex items-center gap-1">
                              <Users className="w-3.5 h-3.5" />
                              {t('maxParticipants', { count: service.max_participants })}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between mt-auto">
                          {service.price_cents != null && paymentsAllowed ? (
                            <span className="font-semibold text-foreground">
                              {formatPrice(service.price_cents, service.currency, language)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-sm">{t('priceOnRequest')}</span>
                          )}
                          <Button asChild size="sm">
                            <Link to={route('services', language, service.slug)}>
                              {t('readMore')}
                              <ArrowRight className="w-3.5 h-3.5 ml-1" />
                            </Link>
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The Services page: block version if one is published, otherwise the built-in look. */
export default function Services() {
  const { t } = useTranslation('tjanster');
  const { language } = useLanguage();
  const settings = useSiteSettings();

  return (
    <>
      <Helmet>
        <title>{`${t('title')} — ${siteConfig.owner.name}`}</title>
        <meta name="description" content={t('metaDescription', { owner: siteConfig.owner.name })} />
        <link rel="canonical" href={`${settings.siteUrl}${route('services', language)}`} />
      </Helmet>

      <Navbar />

      <SystemPage
        systemKey="tjanster"
        native={<ServiceList />}
        legacy={(
          <>
            <PageHero page="tjanster" align="center" defaultTitle={t('title')} defaultSubtitle={t('subtitle')} />
            <main><ServiceList /></main>
          </>
        )}
      />

      <Footer />
    </>
  );
}
