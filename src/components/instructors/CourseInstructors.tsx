import { Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useLanguage } from '@/hooks/useLanguage';
import { COURSE_INSTRUCTORS_KEY, fetchCourseInstructors } from '@/lib/instructorPages';
import { route } from '@/lib/routes';

/** The course's instructors on its public page, linked to their own pages. Nothing when none has turned on their page. */
export function CourseInstructors({ courseId }: { courseId: string }) {
  const { t } = useTranslation('kurser');
  const { language } = useLanguage();
  const { data: instructors = [] } = useQuery({
    queryKey: [...COURSE_INSTRUCTORS_KEY, courseId],
    queryFn: () => fetchCourseInstructors(courseId),
    retry: false,
    staleTime: 60_000,
  });
  if (instructors.length === 0) return null;
  return (
    <p className="text-sm text-muted-foreground mb-6">
      {t('instructors.onCourse', { count: instructors.length })}{' '}
      {instructors.map(({ slug, display_name }, i) => (
        <Fragment key={slug}>
          {i > 0 && ', '}
          <Link to={route('instructors', language, slug)} className="font-medium text-foreground underline underline-offset-2 hover:text-accent">
            {display_name}
          </Link>
        </Fragment>
      ))}
    </p>
  );
}
