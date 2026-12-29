import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Eye, Link as LinkIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { coursePageUrl } from '@/lib/coursePageUrl';

/**
 * Preview and copy-link buttons for a course row in Admin → Courses (admins and instructors).
 * The preview opens the course page, which shows a preview bar to course staff
 * even when the course is unpublished. The link has the address of the course's own language,
 * which decides the language for readers who have not chosen one.
 */
export function CourseLinkButtons({ slug, language }: { slug: string; language: string }) {
  const { t } = useTranslation('admin');

  const url = coursePageUrl(window.location.origin, slug, language);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('courses.linkCopied'));
    } catch {
      toast.error(t('courses.linkCopyFailed'));
    }
  };

  return (
    <>
      <Button variant="ghost" size="sm" asChild title={t('courses.preview')}>
        {/* A plain link: it opens a new tab anyway, and the row also renders outside a router in tests. */}
        <a href={url} target="_blank" rel="noopener" aria-label={t('courses.preview')}>
          <Eye className="w-3.5 h-3.5" />
        </a>
      </Button>
      <Button variant="ghost" size="sm" onClick={copyLink} title={t('courses.copyLink')} aria-label={t('courses.copyLink')}>
        <LinkIcon className="w-3.5 h-3.5" />
      </Button>
    </>
  );
}
