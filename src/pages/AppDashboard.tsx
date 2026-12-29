import { Link } from 'react-router-dom';
import { Navbar } from '@/components/Navbar';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { BookOpen, ArrowRight, Play, Clock, Loader2 } from 'lucide-react';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { MyCertificates } from '@/components/certificates/MyCertificates';
import { PageTitle } from '@/components/PageTitle';
import { useTextLang } from '@/hooks/useTextLang';

type EnrolledCourse = {
  id: string;
  title: string;
  slug: string;
  cover_image_url: string | null;
  language: string;
  total_lessons: number;
  completed_lessons: number;
  nextLessonId: string | null;
};

function DashboardContent() {
  const { user } = useAuth();
  const { t } = useTranslation('dashboard');
  const { language } = useLanguage();
  const textLang = useTextLang();

  const { data: enrolled = [], isLoading } = useQuery({
    queryKey: ['enrolled-courses', user?.id],
    enabled: !!user,
    queryFn: async (): Promise<EnrolledCourse[]> => {
      const { data: enrollments, error } = await supabase
        .from('enrollments')
        .select('course_id, courses(id, title, slug, cover_image_url, language)')
        .eq('user_id', user!.id)
        .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]); // only free/paid give access
      if (error) throw error;

      return Promise.all(
        (enrollments ?? []).map(async (e) => {
          const course = e.courses as { id: string; title: string; slug: string; cover_image_url: string | null; language: string } | null;
          if (!course) return null;

          const { data: modules } = await supabase
            .from('modules')
            .select('id, position')
            .eq('course_id', course.id)
            .order('position');
          const moduleIds = (modules ?? []).map(m => m.id);

          let total_lessons = 0;
          let completed_lessons = 0;
          let nextLessonId: string | null = null;

          if (moduleIds.length > 0) {
            const { data: lessons } = await supabase
              .from('lessons')
              .select('id, module_id, position')
              .in('module_id', moduleIds)
              .order('position');

            const lessonIds = (lessons ?? []).map(l => l.id);
            total_lessons = lessonIds.length;

            if (lessonIds.length > 0) {
              const { data: progress } = await supabase
                .from('lesson_progress')
                .select('lesson_id')
                .eq('user_id', user!.id)
                .in('lesson_id', lessonIds);

              const completedSet = new Set((progress ?? []).map(p => p.lesson_id));
              completed_lessons = completedSet.size;

              // Sort lessons: module position → lesson position → find the first uncompleted
              const sortedLessons = [...(lessons ?? [])].sort((a, b) => {
                const modAIdx = (modules ?? []).findIndex(m => m.id === a.module_id);
                const modBIdx = (modules ?? []).findIndex(m => m.id === b.module_id);
                if (modAIdx !== modBIdx) return modAIdx - modBIdx;
                return a.position - b.position;
              });
              nextLessonId = sortedLessons.find(l => !completedSet.has(l.id))?.id ?? null;
            }
          }

          return { ...course, total_lessons, completed_lessons, nextLessonId };
        })
      ).then(results => results.filter((r): r is EnrolledCourse => r !== null));
    },
  });

  const progressPct = (c: EnrolledCourse) =>
    c.total_lessons === 0 ? 0 : Math.round((c.completed_lessons / c.total_lessons) * 100);

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('title')} />
      <Navbar />

      <main className="container mx-auto px-4 py-10">
        <div className="mb-8">
          <h1 className="font-display text-3xl font-bold text-foreground mb-1">{t('title')}</h1>
          <p className="text-muted-foreground">{t('welcome')}</p>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        ) : enrolled.length === 0 ? (
          <div className="text-center py-20 bg-card rounded-xl border border-border card-shadow">
            <BookOpen className="w-14 h-14 mx-auto mb-4 text-muted-foreground/30" />
            <h2 className="font-display text-xl font-semibold mb-2">{t('noCoursesTitle')}</h2>
            <p className="text-muted-foreground mb-6">{t('noCoursesDesc')}</p>
            <Button asChild>
              <Link to={route('courses', language)}>
                {t('exploreCourses')}
                <ArrowRight className="w-4 h-4 ml-2" />
              </Link>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {enrolled.map(course => {
              const pct = progressPct(course);
              const courseUrl = route('appCourse', language, course.slug);
              return (
                <div
                  key={course.id}
                  className="group bg-card rounded-xl border border-border overflow-hidden card-shadow hover:card-shadow-hover transition-all flex flex-col"
                >
                  {/* Image — links to the course overview */}
                  <Link to={courseUrl} className="block">
                    <div className="aspect-video overflow-hidden bg-muted relative">
                      {course.cover_image_url ? (
                        <img
                          loading="lazy"
                          src={course.cover_image_url}
                          alt={course.title}
                          lang={textLang.of(course.language)}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <BookOpen className="w-10 h-10 text-muted-foreground/40" />
                        </div>
                      )}
                      {pct > 0 && pct < 100 && (
                        <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/30">
                          <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                      {pct === 100 && (
                        <div className="absolute top-3 right-3 bg-success text-success-foreground text-xs font-medium px-2 py-1 rounded-full">
                          {t('completed')}
                        </div>
                      )}
                    </div>
                  </Link>

                  {/* Content */}
                  <div className="p-5 flex flex-col flex-1">
                    {/* Title — links to the course overview */}
                    <Link to={courseUrl}>
                      <h2 lang={textLang.of(course.language)} className="font-display font-semibold text-foreground mb-3 group-hover:text-accent transition-colors leading-snug">
                        {course.title}
                      </h2>
                    </Link>

                    <div className="flex items-center text-sm text-muted-foreground mb-3">
                      <Clock className="w-3.5 h-3.5 mr-1.5 shrink-0" />
                      {t('lessonsProgress', { done: course.completed_lessons, total: course.total_lessons })}
                    </div>

                    <div className="h-1.5 bg-muted rounded-full overflow-hidden mb-1">
                      <div className="h-full bg-accent rounded-full transition-all" style={{ width: `${pct}%` }} />
                    </div>
                    <p className="text-xs text-muted-foreground mb-4">{t('percentDone', { pct })}</p>

                    {/* Continue/Start button — links directly to the next lesson */}
                    {course.nextLessonId && (
                      <Button asChild className="w-full mt-auto">
                        <Link to={`/app/lektion/${course.nextLessonId}`}>
                          {pct === 0 ? (
                            <>
                              <Play className="w-4 h-4 mr-2" />
                              {t('start')}
                            </>
                          ) : (
                            <>
                              {t('continue')}
                              <ArrowRight className="w-4 h-4 ml-2" />
                            </>
                          )}
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}

            <Link
              to={route('courses', language)}
              className="group flex flex-col items-center justify-center bg-muted/50 border border-dashed border-border rounded-xl p-8 text-center hover:bg-muted transition-colors min-h-48"
            >
              <BookOpen className="w-8 h-8 text-muted-foreground mb-3 group-hover:text-accent transition-colors" />
              <span className="font-medium text-muted-foreground group-hover:text-foreground transition-colors">
                {t('exploreMore')}
              </span>
            </Link>
          </div>
        )}
        {user && <MyCertificates userId={user.id} />}
      </main>
    </div>
  );
}

export default function AppDashboard() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}
