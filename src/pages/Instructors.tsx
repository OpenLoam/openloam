import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { InstructorPhoto } from '@/components/instructors/InstructorPhoto';
import { Navbar } from '@/components/Navbar';
import { PageLoading } from '@/components/PageLoading';
import { PoweredBy } from '@/components/PoweredBy';
import { SystemPage } from '@/components/SystemPage';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useSystemPage } from '@/hooks/useSystemPage';
import { fetchInstructorPages, INSTRUCTOR_PAGES_KEY, instructorPhotoUrl, instructorText, type InstructorCard } from '@/lib/instructorPages';
import { route } from '@/lib/routes';
import NotFound from './NotFound';

function InstructorList({ pages, isError }: { pages: InstructorCard[]; isError: boolean }) {
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  if (isError) return <p className="text-destructive">{t('instructors.loadError')}</p>;
  return (
    <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {pages.map((page) => ({ page, ...instructorText(page, language) })).map(({ page, text, lang }) => (
        <li key={page.slug}>
          <Link to={route('instructors', language, page.slug)}
            className="group h-full flex items-start gap-4 bg-card rounded-xl border border-border p-5 card-shadow hover:card-shadow-hover transition-all duration-200">
            <InstructorPhoto src={instructorPhotoUrl(page.photo_path)} className="w-16 h-16" />
            <div className="min-w-0">
              <h2 className="font-display font-semibold text-lg text-foreground group-hover:text-accent transition-colors break-words">{page.display_name}</h2>
              <p lang={lang !== language ? lang : undefined} className="mt-1 text-sm text-muted-foreground line-clamp-3 leading-relaxed">{text}</p>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The instructors who have turned on their page: a block version if one is published, otherwise the built-in
 * look. A 404 while there are none, as if the page did not exist. Only an admin with a block version sees it then.
 */
export default function Instructors() {
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const { isAdmin } = useAuth();
  const settings = useSiteSettings();
  const { page: blockVersion, isLoading: blocksLoading } = useSystemPage('instructors');
  const { data: pages = [], isPending, isError } = useQuery({ queryKey: INSTRUCTOR_PAGES_KEY, queryFn: fetchInstructorPages });

  if (isPending) return <PageLoading />;
  const empty = !isError && pages.length === 0;
  if (empty && blocksLoading) return <PageLoading />;
  if (empty && !(isAdmin && blockVersion)) return <NotFound />;

  const title = `${t('instructors.title')} | ${settings.ownerName}`;
  const url = `${settings.siteUrl}${route('instructors', language)}`;
  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{title}</title>
        <meta name="description" content={t('instructors.subtitle')} />
        <link rel="canonical" href={url} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={t('instructors.subtitle')} />
        <meta property="og:url" content={url} />
      </Helmet>
      <Navbar />
      {empty && (
        <div role="status" className="bg-accent text-accent-foreground text-center text-sm py-2 px-4">{t('instructors.adminEmpty')}</div>
      )}
      <SystemPage
        systemKey="instructors"
        native={<div className="container mx-auto px-4 py-10"><InstructorList pages={pages} isError={isError} /></div>}
        legacy={(
          <main className="container mx-auto px-4 py-8 md:py-12">
            <h1 className="font-display text-3xl md:text-4xl font-bold text-foreground leading-tight">{t('instructors.title')}</h1>
            <p className="mt-2 mb-10 text-lg text-muted-foreground">{t('instructors.subtitle')}</p>
            <InstructorList pages={pages} isError={isError} />
          </main>
        )}
      />
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
