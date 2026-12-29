import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Eye } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';

/**
 * Shown to admins and instructors on the public course page: says that this is a preview
 * (and whether the course is published) and links to the lessons as a participant sees them.
 */
export function CourseStaffBar({ slug, published }: { slug: string; published: boolean }) {
  const { t } = useTranslation('kurssida');
  const { language } = useLanguage();
  return (
    <div className="bg-accent/10 border-b border-accent/20" role="status">
      <div className="container mx-auto px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1.5 text-foreground">
          <Eye className="w-4 h-4" aria-hidden="true" />
          {published ? t('staffBar.published') : t('staffBar.unpublished')}
        </span>
        <Link to={route('appCourse', language, slug)} className="text-accent underline underline-offset-2">
          {t('staffBar.openLessons')}
        </Link>
      </div>
    </div>
  );
}
