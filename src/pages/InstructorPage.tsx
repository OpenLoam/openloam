import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { InstructorProfileView } from '@/components/instructors/InstructorProfileView';
import { Navbar } from '@/components/Navbar';
import { PageLoading } from '@/components/PageLoading';
import { PoweredBy } from '@/components/PoweredBy';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { fetchInstructorPage, INSTRUCTOR_PAGES_KEY, instructorPhotoUrl, instructorText } from '@/lib/instructorPages';
import { route } from '@/lib/routes';
import { useAddressLanguage } from '@/hooks/useAddressLanguage';
import NotFound from './NotFound';

/** An instructor's public page. One that is not turned on gives the same 404 as one that does not exist. */
export default function InstructorPage() {
  const { slug = '' } = useParams();
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const settings = useSiteSettings();
  const addressLanguage = useAddressLanguage();
  const { data: page, isPending, isError } = useQuery({
    queryKey: [...INSTRUCTOR_PAGES_KEY, slug],
    queryFn: () => fetchInstructorPage(slug),
  });

  if (isPending) return <PageLoading />;
  if (!isError && !page) return <NotFound />;

  const photoUrl = instructorPhotoUrl(page?.photo_path ?? null);
  const title = `${page?.display_name ?? t('instructors.title')} | ${settings.ownerName}`;
  const shown = page && instructorText(page, language);
  const text = shown?.text.replace(/\s+/g, ' ') ?? '';
  const description = text.length > 160 ? `${text.slice(0, 157)}...` : text;
  // Each language with a text of its own has its own address; the others belong to the first text's.
  const url = page && shown && `${settings.siteUrl}${route('instructors', addressLanguage(shown.lang), page.slug)}`;

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{title}</title>
        {description && <meta name="description" content={description} />}
        {url && <link rel="canonical" href={url} />}
        <meta property="og:type" content="profile" />
        <meta property="og:title" content={title} />
        {description && <meta property="og:description" content={description} />}
        {url && <meta property="og:url" content={url} />}
        {photoUrl && <meta property="og:image" content={photoUrl} />}
      </Helmet>
      <Navbar />
      <main className="container mx-auto px-4 py-8 md:py-12">
        {page ? (
          <>
            <Link to={route('instructors', language)} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-8 transition-colors">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              {t('instructors.all')}
            </Link>
            <InstructorProfileView profile={page} photoUrl={photoUrl} courseIds={page.course_ids} />
          </>
        ) : (
          <p className="text-center py-16 text-destructive">{t('instructors.loadError')}</p>
        )}
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
