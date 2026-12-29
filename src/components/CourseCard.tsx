import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BookOpen, Clock, Lock, ArrowRight, Star, Globe } from 'lucide-react';
import type { Language } from '@/contexts/languageContextValue';
import { useCurrencyPrefs } from '@/hooks/useCurrencyPrefs';
import { useModules } from '@/hooks/useModules';
import { Badge } from '@/components/ui/badge';
import type { Course } from '@/lib/courses';
import { languageName } from '@/lib/languageName';
import { route } from '@/lib/routes';

/**
 * The course card, shared by the Courses page and the courses block in the page builder.
 * `showLanguage` shows the course's language as a label (courses in languages other than the visitor's)
 * and the title and description get `lang` for screen readers whenever it is not the visitor's.
 */
export function CourseCard({
  course,
  language,
  headingAs: Heading = 'h2',
  showLanguage = false,
}: {
  course: Course;
  language: Language;
  headingAs?: 'h2' | 'h3';
  showLanguage?: boolean;
}) {
  const { t } = useTranslation('kurser');
  const contentLang = course.language !== language ? course.language : undefined;
  const { formatPrice } = useCurrencyPrefs();
  const { paymentsAllowed } = useModules();

  return (
    <Link
      to={route('courses', language, course.slug)}
      className="group bg-card rounded-xl border border-border overflow-hidden card-shadow hover:card-shadow-hover transition-all duration-200"
    >
      <div className="aspect-video bg-muted overflow-hidden">
        {course.cover_image_url ? (
          <img
            loading="lazy"
            src={course.cover_image_url}
            alt={course.title}
            lang={contentLang}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <BookOpen className="w-10 h-10 text-muted-foreground/40" />
          </div>
        )}
      </div>

      <div className="p-5">
        <div className="flex items-center gap-2 mb-3">
          {course.is_free ? (
            <Badge className="bg-accent/10 text-accent border-0 text-xs">{t('common:free')}</Badge>
          ) : paymentsAllowed && (
            <Badge variant="secondary" className="text-xs gap-1">
              <Lock className="w-3 h-3" />
              {formatPrice(course.price_cents, course.currency, language)}
            </Badge>
          )}
          {showLanguage && (
            <Badge variant="outline" className="text-xs gap-1">
              <Globe className="w-3 h-3" aria-hidden="true" />
              {languageName(course.language, language)}
            </Badge>
          )}
        </div>

        <Heading lang={contentLang} className="font-display font-semibold text-foreground text-lg leading-snug mb-2 group-hover:text-accent transition-colors">
          {course.title}
        </Heading>
        <p lang={contentLang} className="text-muted-foreground text-sm line-clamp-2 mb-4 leading-relaxed">
          {course.description}
        </p>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5" />
              {course.module_count} {t('common:modules')}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {course.lesson_count} {t('common:lessons')}
            </span>
            {course.review_count > 0 && course.avg_rating && (
              <span className="flex items-center gap-1">
                <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                {course.avg_rating.toFixed(1)}
                <span className="text-muted-foreground">({course.review_count})</span>
              </span>
            )}
          </div>
          <span className="text-accent text-sm font-medium flex items-center gap-1 group-hover:gap-2 transition-all">
            {t('open')} <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </div>
    </Link>
  );
}
