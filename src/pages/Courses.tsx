import { useState } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { Navbar } from '@/components/Navbar';
import { PageHero } from '@/components/PageHero';
import { SystemPage } from '@/components/SystemPage';
import { Input } from '@/components/ui/input';
import { Search, BookOpen, Clock, ArrowRight, Loader2 } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { LayoutDashboard } from 'lucide-react';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { route } from '@/lib/routes';
import { CourseCard } from '@/components/CourseCard';
import { fetchCatalogCohorts, fetchCourses, fetchCoursesInOtherLanguages, type Course } from '@/lib/courses';
import { CATALOG_GROUPS, groupCourses, localIsoDate, type CatalogGroup } from '@/lib/courseCatalog';

const GROUP_TITLE_KEY: Record<CatalogGroup, string> = {
  current: 'groupCurrent',
  selfPaced: 'groupSelfPaced',
  finished: 'groupFinished',
};

function CourseList() {
  const [search, setSearch] = useState('');
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const { user } = useAuth();

  const { data: courses = [], isLoading, error } = useQuery({
    queryKey: ['courses', language],
    queryFn: () => fetchCourses(language),
    // As in the course block: one minute is enough and saves egress on repeat visits.
    staleTime: 60_000,
  });
  // Courses in other languages are shown under their own heading with a language label. Errors here
  // only hide that section; the main list is not affected.
  const { data: otherCourses = [], isLoading: otherLoading } = useQuery({
    queryKey: ['courses', language, 'other'],
    queryFn: () => fetchCoursesInOtherLanguages(language),
    staleTime: 60_000,
  });

  // The cohorts' mode splits the catalogue into ongoing/upcoming, self-paced and finished.
  // An error here gives an ungrouped list, as before.
  const courseIds = courses.map(c => c.id);
  const { data: cohorts = [] } = useQuery({
    queryKey: ['courses', language, 'cohorts', courseIds],
    queryFn: () => fetchCatalogCohorts(courseIds),
    enabled: courseIds.length > 0,
    staleTime: 60_000,
  });

  const matches = (c: Course) =>
    c.title.toLowerCase().includes(search.toLowerCase()) ||
    (c.description ?? '').toLowerCase().includes(search.toLowerCase());
  const filtered = courses.filter(matches);
  const grouped = groupCourses(filtered, cohorts, localIsoDate());
  const nonEmptyGroups = CATALOG_GROUPS.filter(g => grouped[g].length > 0);
  const otherFiltered = otherCourses.filter(matches);
  const loading = isLoading || otherLoading;
  const none = courses.length === 0 && otherCourses.length === 0;

  return (
    <>
      <div className="bg-card border-b border-border">
        <div className="container mx-auto px-4 py-5">
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <div className="relative max-w-md w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                aria-label={t('searchPlaceholder')}
                placeholder={t('searchPlaceholder')}
                className="pl-10"
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            {user && (
              <Link
                to="/app"
                className="flex items-center gap-1.5 text-sm text-accent font-medium hover:underline whitespace-nowrap"
              >
                <LayoutDashboard className="w-4 h-4" />
                {t('myCourses')}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="container mx-auto px-4 py-10">
        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="text-center py-16 text-destructive">{t('fetchError')}</div>
        ) : none ? (
          <div className="text-center py-16 text-muted-foreground">
            <BookOpen className="w-12 h-12 mx-auto mb-4 opacity-30" />
            <p className="text-lg">{t('noCoursesForLanguage')}</p>
          </div>
        ) : filtered.length === 0 && otherFiltered.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <BookOpen className="w-12 h-12 mx-auto mb-4 opacity-30" />
            <p className="text-lg">{t('noCoursesFound')}</p>
            <button onClick={() => setSearch('')} className="text-accent text-sm mt-2 hover:underline">
              {t('clearSearch')}
            </button>
          </div>
        ) : (
          <>
            {filtered.length > 0 && nonEmptyGroups.length > 1 ? (
              // Several modes: one heading per group. With only one mode the list is shown as before.
              <div className="space-y-12">
                {nonEmptyGroups.map(group => (
                  <section key={group} data-motion-still aria-labelledby={`courses-group-${group}`}>
                    <h2 id={`courses-group-${group}`} className="font-display font-semibold text-foreground text-xl mb-6">
                      {t(GROUP_TITLE_KEY[group])}
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {grouped[group].map(course => (
                        <CourseCard key={course.id} course={course} language={language} headingAs="h3" />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : filtered.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filtered.map(course => (
                  <CourseCard key={course.id} course={course} language={language} />
                ))}
              </div>
            ) : !search && (
              <p className="text-center text-muted-foreground">{t('noCoursesForLanguage')}</p>
            )}
            {otherFiltered.length > 0 && (
              <section data-motion-still aria-labelledby="courses-other-languages" className="mt-12">
                <h2 id="courses-other-languages" className="font-display font-semibold text-foreground text-xl mb-1">
                  {t('otherLanguagesTitle')}
                </h2>
                <p className="text-sm text-muted-foreground mb-6">{t('otherLanguagesHint')}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {otherFiltered.map(course => (
                    <CourseCard key={course.id} course={course} language={language} headingAs="h3" showLanguage />
                  ))}
                </div>
              </section>
            )}
            {!search && (
              <div className="mt-10 flex items-center gap-4 text-sm text-muted-foreground">
                <div className="flex-1 h-px bg-border" />
                <span className="flex items-center gap-2 px-2">
                  <Clock className="w-3.5 h-3.5" />
                  {t('moreComingSoon')}
                </span>
                <div className="flex-1 h-px bg-border" />
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** The Courses page: block version if one is published, otherwise the built-in look. */
export default function Courses() {
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const settings = useSiteSettings();

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${t('title')} | ${settings.ownerName}`}</title>
        <meta name="description" content={t('subtitle')} />
        <link rel="canonical" href={`${settings.siteUrl}${route('courses', language)}`} />
        <meta property="og:title" content={`${t('title')} | ${settings.ownerName}`} />
        <meta property="og:description" content={t('subtitle')} />
        <meta property="og:url" content={`${settings.siteUrl}${route('courses', language)}`} />
        {settings.ogImageUrl && <meta property="og:image" content={settings.ogImageUrl} />}
      </Helmet>
      <Navbar />

      <SystemPage
        systemKey="kurser"
        native={<CourseList />}
        legacy={(
          <>
            <PageHero page="kurser" align="center" defaultTitle={t('title')} defaultSubtitle={t('subtitle')} />
            <main><CourseList /></main>
          </>
        )}
      />

      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
