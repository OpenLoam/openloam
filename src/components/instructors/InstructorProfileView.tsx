import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from 'lucide-react';
import { CourseCard } from '@/components/CourseCard';
import { useLanguage } from '@/hooks/useLanguage';
import { fetchListedCoursesById } from '@/lib/courses';
import { instructorText, linkLabel, safeWebUrl, type InstructorProfile } from '@/lib/instructorPages';
import { InstructorPhoto } from './InstructorPhoto';

type Props = {
  profile: Omit<InstructorProfile, 'slug' | 'photo_path'>;
  photoUrl: string | null;
  courseIds: string[];
  /** The language to show the text in, when it is another than the visitor's (the preview in admin). */
  textLanguage?: string;
  /** In the preview in admin the page is a part of another page. */
  headingAs?: 'h1' | 'h3';
};

/** The content of an instructor's page. Also the preview in admin, so the two cannot differ. */
export function InstructorProfileView({ profile, photoUrl, courseIds, textLanguage, headingAs: Heading = 'h1' }: Props) {
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const { data: courses = [], isError } = useQuery({
    queryKey: ['courses', 'by-id', courseIds],
    queryFn: () => fetchListedCoursesById(courseIds),
    enabled: courseIds.length > 0,
    staleTime: 60_000,
  });
  const links = [profile.website_url, ...profile.social_links].map(safeWebUrl).filter((url) => url !== null);
  const { text, lang } = instructorText(profile, textLanguage ?? language);
  const preview = Heading === 'h3';
  const CoursesHeading = preview ? 'h4' : 'h2';

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-6 sm:gap-8 items-start">
        <InstructorPhoto src={photoUrl} className="w-32 h-32 md:w-40 md:h-40" />
        <div className="min-w-0 max-w-2xl">
          <Heading className="font-display text-3xl md:text-4xl font-bold text-foreground leading-tight break-words">
            {profile.display_name}
          </Heading>
          {text && (
            <p lang={lang !== language ? lang : undefined}
              className="mt-4 text-foreground leading-relaxed whitespace-pre-line break-words">
              {text}
            </p>
          )}
          {links.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2" aria-label={t('instructors.links')}>
              {[...new Set(links)].map((url) => (
                <li key={url}>
                  <a href={url} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-accent underline underline-offset-2 break-all">
                    {linkLabel(url)}
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {isError && <p className="mt-12 text-destructive">{t('fetchError')}</p>}
      {courses.length > 0 && (
        <section className="mt-12">
          <CoursesHeading className="font-display font-semibold text-foreground text-xl mb-6">{t('instructors.courses')}</CoursesHeading>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {courses.map((course) => (
              <CourseCard key={course.id} course={course} language={language} headingAs="h3" showLanguage={course.language !== language} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
