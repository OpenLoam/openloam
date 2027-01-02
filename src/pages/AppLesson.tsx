import { EmbedGate } from '@/components/EmbedGate';
import React, { Suspense, useState, useRef, useEffect, useId, useMemo } from 'react';
import { Link, Navigate, useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cohortDripBase } from '@/lib/cohorts';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDate, formatTime } from '@/lib/formatDate';
import { route } from '@/lib/routes';
import { Navbar } from '@/components/Navbar';
import { PageLoading } from '@/components/PageLoading';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import type { QuizQuestion } from '@/components/QuizBuilder';
import { pickOptions } from '@/lib/quizOptions';
import { formatBytes, type Attachment, type LessonData, type SidebarModuleData } from '@/components/lesson/lessonData';
import { lazyPart } from '@/lib/lazyPage';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { CheckCircle, ArrowLeft, ArrowRight, Play, FileText, ChevronRight, Loader2, Edit, Check, CalendarClock, Video, Calendar, ExternalLink, Download, MessageSquare, Lock, Users, BookOpen, Send, Paperclip, Upload as UploadIcon, FileDown, HelpCircle, Trash2 } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getModuleAvailability } from '@/lib/drip';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { toIframeSrc, safeHttpUrl } from '@/lib/videoEmbed';
import { renderSafeHtml } from '@/lib/courseExport/sanitize';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { fetchMeetingLink } from '@/lib/meetingLinks';
import type { Language } from '@/contexts/languageContextValue';
import { siteConfig } from '@/config/site';
import { StatusMessage } from '@/components/StatusMessage';
import { PageTitle } from '@/components/PageTitle';
import { useTextLang } from '@/hooks/useTextLang';

// Only for the course's staff: the editor is as large as the rest of the page.
const EditLessonDialog = lazyPart(() => import('@/components/lesson/EditLessonDialog').then((m) => ({ default: m.EditLessonDialog })));

// ─── Quiz renderer ────────────────────────────────────────────────────────────
// Exported for the test (src/test/unsavedParts.test.tsx).
export function QuizRenderer({ questionsJson, lang }: { questionsJson: string; lang?: string }) {
  const { t } = useTranslation('lektion');
  const [attempt, setAttempt] = useState(0);
  // The options are picked once per attempt, so that they stay the same while answering and in the result.
  const questions = useMemo(() => {
    void attempt;
    try {
      // A question that was added but never filled in can't be answered, and would stop the whole quiz.
      return ((JSON.parse(questionsJson)?.questions ?? []) as QuizQuestion[])
        .filter((q) => q.options.some((o) => o.trim()))
        .map((q) => ({ ...q, shown: pickOptions(q) }));
    } catch { return []; }
  }, [questionsJson, attempt]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const groupId = useId();
  useUnsavedChanges(Object.keys(answers).length > 0);

  if (questions.length === 0) return (
    <p className="text-muted-foreground italic text-sm">{t('quizNoQuestions')}</p>
  );

  const answeredCount = Object.keys(answers).length;
  const correct = submitted ? questions.filter(q => answers[q.id] === q.correctIndex).length : 0;

  return (
    <div className="space-y-8">
      {questions.map((q, qi) => {
        const userIdx = answers[q.id];
        return (
          <fieldset key={q.id} className="min-w-0 space-y-3">
            <legend className="font-semibold text-foreground">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-accent/15 text-accent text-xs font-bold mr-2">{qi + 1}</span>
              <span lang={lang}>{q.question}</span>
            </legend>
            <div className="space-y-2">
              {q.shown.map((oi) => {
                let cls = 'border-border hover:border-accent/50 cursor-pointer';
                if (submitted) {
                  if (oi === q.correctIndex) cls = 'border-success bg-success/10 text-success cursor-default';
                  else if (oi === userIdx) cls = 'border-destructive bg-destructive/10 text-destructive cursor-default';
                  else cls = 'border-border text-muted-foreground cursor-default';
                } else if (userIdx === oi) {
                  cls = 'border-accent bg-accent/10 cursor-pointer';
                }
                // The result in words too, not only as green and red
                const marks = submitted
                  ? [oi === userIdx && t('quizYourAnswer'), oi === q.correctIndex && t('quizCorrectAnswer')].filter(Boolean)
                  : [];
                return (
                  <label
                    key={oi}
                    className={`flex items-center gap-3 w-full text-left px-4 py-3 rounded-xl border-2 transition-all text-sm font-medium focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${cls}`}
                  >
                    <input
                      type="radio"
                      name={`${groupId}-${q.id}`}
                      checked={userIdx === oi}
                      disabled={submitted}
                      onChange={() => setAnswers(prev => ({ ...prev, [q.id]: oi }))}
                      className="w-4 h-4 flex-shrink-0 accent-accent focus:outline-none"
                    />
                    <span lang={lang} className="min-w-0">{q.options[oi]}</span>
                    {marks.length > 0 && <span className="ml-auto text-right text-xs font-semibold flex-shrink-0">{marks.join(' · ')}</span>}
                  </label>
                );
              })}
            </div>
            {submitted && q.explanation && (
              <div className="flex gap-2 bg-muted rounded-lg px-4 py-2.5 text-sm text-muted-foreground">
                <HelpCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-accent" />
                <span lang={lang}>{q.explanation}</span>
              </div>
            )}
          </fieldset>
        );
      })}

      {!submitted && (
        <Button
          onClick={() => setSubmitted(true)}
          disabled={answeredCount < questions.length}
          className="w-full"
        >
          {answeredCount < questions.length
            ? t('quizAnswerAll', { answered: answeredCount, total: questions.length })
            : t('quizSubmit')}
        </Button>
      )}

      {submitted && (
        <div className={`rounded-xl p-5 text-center border ${
          correct === questions.length ? 'bg-success/10 border-success/30' : 'bg-muted border-border'
        }`}>
          <StatusMessage kind="status">
            <p className="text-3xl font-bold mb-1">{correct}/{questions.length}</p>
            <p className="text-sm text-muted-foreground">
              {correct === questions.length
                ? t('quizPerfect')
                : correct >= questions.length / 2
                ? t('quizGood')
                : t('quizKeepPracticing')}
            </p>
          </StatusMessage>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => { setAnswers({}); setSubmitted(false); setAttempt((n) => n + 1); }}>
            {t('quizRetry')}
          </Button>
        </div>
      )}
    </div>
  );
}

// ─── Attachment list ──────────────────────────────────────────────────────────
// Exported for the test (AppLesson.attachments.test.tsx).
export function AttachmentList({ attachments }: { attachments: Attachment[] }) {
  const { t } = useTranslation('lektion');
  attachments = attachments.filter(f => safeHttpUrl(f.url));
  if (attachments.length === 0) return null;
  return (
    <div className="border border-border rounded-xl overflow-hidden">
      <div className="px-5 py-3 border-b border-border bg-muted/30">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
          <Paperclip className="w-3.5 h-3.5" />
          {t('attachments')}
        </p>
      </div>
      <div className="divide-y divide-border">
        {attachments.map(f => (
          <a
            key={f.url}
            href={f.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 px-5 py-3.5 hover:bg-muted/40 transition-colors group"
          >
            <FileDown className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors flex-shrink-0" />
            <span className="flex-1 text-sm font-medium text-foreground truncate">{f.name}</span>
            <span className="text-xs text-muted-foreground">{formatBytes(f.size)}</span>
            <ExternalLink className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-accent transition-colors flex-shrink-0" />
          </a>
        ))}
      </div>
    </div>
  );
}

function LessonContent() {
  const { id } = useParams();
  const { user, isAdmin, isInstructor } = useAuth();
  const { language } = useLanguage();
  const { t } = useTranslation('lektion');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { discordGuildId } = useSiteSettings();
  const textLang = useTextLang();
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editedLessonId, setEditedLessonId] = useState<string | null>(null);

  // Logged-out users only reach preview lessons (RLS) — others give an error ⇒ login.
  const { data: lesson, isLoading, isError } = useQuery({
    queryKey: ['lesson', id, user?.id, isAdmin, isInstructor],
    enabled: !!id,
    // PGRST116 = no row (no access) — do not retry
    retry: (count, err) => (err as { code?: string })?.code !== 'PGRST116' && count < 3,
    queryFn: async (): Promise<LessonData> => {
      const { data: lessonData, error } = await supabase
        .from('lessons')
        .select('id, title, content_html, content, video_url, content_type, coaching_booking_url, webinar_starts_at, webinar_live_url, webinar_recorded_url, reflection_enabled, reflection_question, discord_thread_id, module_id')
        .eq('id', id!)
        .single();
      if (error) throw error;

      // Fetch attachments in a separate query so a missing column does not crash the lesson view
      let attachments: Attachment[] = [];
      try {
        const { data: attRow } = await supabase
          .from('lessons')
          .select('attachments')
          .eq('id', id!)
          .single();
        const raw = attRow?.attachments;
        // Supabase returns JSONB as JS objects/arrays, not as strings
        if (Array.isArray(raw)) attachments = raw as unknown as Attachment[];
        else if (typeof raw === 'string') { try { attachments = JSON.parse(raw) ?? []; } catch { /* invalid JSON */ } }
      } catch { /* the column does not exist yet — ignore */ }

      const { data: mod } = await supabase
        .from('modules')
        .select('id, title, course_id, position')
        .eq('id', lessonData.module_id)
        .single();

      const { data: course } = await supabase
        .from('courses')
        .select('slug, title, language')
        .eq('id', mod!.course_id)
        .single();

      // All lessons in the same course for sidebar + prev/next
      const { data: allModulesWithTitle } = await supabase
        .from('modules')
        .select('id, title, position, available_after_days, available_from')
        .eq('course_id', mod!.course_id)
        .order('position');
      const allModules = allModulesWithTitle;

      // Fetch the enrolment incl. cohort data for the drip calculation
      const { data: enrollmentRow } = user
        ? await supabase
          .from('enrollments')
          .select('enrolled_at, purchase_type, cohorts(start_date, drip_base, self_paced)')
          .eq('user_id', user.id)
          .eq('course_id', mod!.course_id)
          .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES])
          .maybeSingle()
        : { data: null };
      // Course staff = admin or an active instructor on this very course. Sees the whole
      // course like admin: no preview, no drip guard, can edit the lesson.
      const staff = isAdmin || (isInstructor && !!(await supabase.rpc('owns_course', { p_course: mod!.course_id })).data);
      // Not enrolled and not course staff ⇒ RLS only let the lesson through because
      // it is a preview; the side panel then only shows previews.
      const isPreview = !staff && !enrollmentRow;
      const enrolledAt = enrollmentRow?.enrolled_at ?? null;
      const hasBundleAccess = enrollmentRow?.purchase_type === 'bundle';
      // The coaching calendar is only given to buyers of coaching and course staff. Without it the lesson's own link is used.
      const coachingUrl = lessonData.content_type === 'coaching' && (hasBundleAccess || staff)
        ? (await fetchMeetingLink('course', mod!.course_id).catch(() => null))?.url ?? null
        : null;
      const cohort = enrollmentRow?.cohorts ?? null;
      const cohortStartDate: string | null = cohort?.start_date ?? null;
      const dripBase = cohortDripBase(cohort);

      const moduleIds = (allModules ?? []).map(m => m.id);
      const { data: allLessons } = await supabase
        .from('lessons')
        .select('id, title, video_url, content_type, module_id, position')
        .in('module_id', moduleIds)
        .order('position');

      // Sort lessons by module position then lesson position
      const modulePositionMap = Object.fromEntries((allModules ?? []).map(m => [m.id, m.position]));
      const sortedLessons = (allLessons ?? []).sort((a, b) => {
        const modDiff = (modulePositionMap[a.module_id] ?? 0) - (modulePositionMap[b.module_id] ?? 0);
        return modDiff !== 0 ? modDiff : a.position - b.position;
      });

      const { data: progressRows } = user && !isPreview
        ? await supabase
          .from('lesson_progress')
          .select('lesson_id')
          .eq('user_id', user.id)
          .in('lesson_id', sortedLessons.map(l => l.id))
        : { data: [] as { lesson_id: string }[] };
      const completedIds = new Set((progressRows ?? []).map(p => p.lesson_id));

      const idx = sortedLessons.findIndex(l => l.id === id);
      const prev_id = idx > 0 ? sortedLessons[idx - 1].id : null;
      const next_id = idx < sortedLessons.length - 1 ? sortedLessons[idx + 1].id : null;

      return {
        id: lessonData.id,
        title: lessonData.title,
        content_html: lessonData.content_html,
        content: lessonData.content ?? null,
        video_url: lessonData.video_url,
        content_type: lessonData.content_type,
        coaching_booking_url: lessonData.coaching_booking_url,
        course_coaching_cal_url: coachingUrl,
        has_bundle: staff || hasBundleAccess,
        isStaff: staff,
        isPreview,
        webinar_starts_at: lessonData.webinar_starts_at,
        webinar_live_url: lessonData.webinar_live_url,
        webinar_recorded_url: lessonData.webinar_recorded_url,
        reflection_enabled: lessonData.reflection_enabled ?? false,
        reflection_question: lessonData.reflection_question ?? null,
        discord_thread_id: lessonData.discord_thread_id ?? null,
        module_id: lessonData.module_id,
        course_id: mod!.course_id,
        attachments,
        module_title: mod!.title,
        course_slug: course!.slug,
        course_title: course!.title,
        course_language: course!.language,
        prev_id,
        next_id,
        completed: completedIds.has(lessonData.id),
        isCurrentModuleLocked: !staff && !isPreview && (() => {
          const currentMod = (allModules ?? []).find(m => m.id === lessonData.module_id);
          return currentMod ? !getModuleAvailability(currentMod, enrolledAt, cohortStartDate, dripBase).available : false;
        })(),
        currentModuleAvailableAt: (() => {
          const currentMod = (allModules ?? []).find(m => m.id === lessonData.module_id);
          return currentMod ? getModuleAvailability(currentMod, enrolledAt, cohortStartDate, dripBase).availableAt : null;
        })(),
        sidebar_modules: (allModules ?? []).map(m => {
          const avail = getModuleAvailability(m, enrolledAt, cohortStartDate, dripBase);
          return {
            id: m.id,
            title: m.title,
            available: staff || isPreview || avail.available,
            availableAt: avail.availableAt,
            lessons: sortedLessons
              .filter(l => l.module_id === m.id)
              // Hide coaching lessons for non-bundle buyers (admins always see them)
              .filter(l => staff || l.content_type !== 'coaching' || hasBundleAccess)
              .map(l => ({
                id: l.id,
                title: l.title,
                video_url: l.video_url,
                content_type: l.content_type,
                completed: completedIds.has(l.id),
              })),
          };
        }),
      };
    },
  });

  // Redirect immediately if a coaching lesson is reached without bundle access
  useEffect(() => {
    if (lesson && lesson.content_type === 'coaching' && !lesson.has_bundle) {
      navigate(
        lesson.isPreview ? route('courses', language, lesson.course_slug) : `/app/kurs/${lesson.course_slug}`,
        { replace: true },
      );
    }
  }, [lesson, navigate, language]);

  // Assign the Discord module role when a new module is opened (fire-and-forget)
  useEffect(() => {
    if (!lesson || !user || lesson.isCurrentModuleLocked || lesson.isPreview) return;
    const moduleId = lesson.module_id;
    const courseId = lesson.course_id;
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      fetch(
        `${siteConfig.supabase.url}/functions/v1/discord-assign-module-role`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
            apikey: siteConfig.supabase.anonKey,
          },
          body: JSON.stringify({ courseId, moduleId }),
        },
      ).catch(() => { /* ignore errors — role assignment is not critical */ });
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson?.module_id, user?.id]);

  // Tied to the lesson id: the component is reused when navigating to the next lesson
  const [completedLocallyId, setCompletedLocallyId] = useState<string | null>(null);
  const completed = completedLocallyId === id || (lesson?.completed ?? false);

  const completeMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from('lesson_progress')
        .upsert({ user_id: user!.id, lesson_id: id! });
      if (error) throw error;
    },
    onSuccess: () => {
      setCompletedLocallyId(id!);
      // All cached lessons carry the side panel's done status
      queryClient.invalidateQueries({ queryKey: ['lesson'] });
      queryClient.invalidateQueries({ queryKey: ['app-course'] });
      queryClient.invalidateQueries({ queryKey: ['enrolled-courses'] });
      if (lesson?.next_id) {
        setTimeout(() => navigate(`/app/lektion/${lesson.next_id}`), 800);
      }
    },
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('courseContent')} />
        <Navbar />
        <main className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-muted-foreground" /></main>
      </div>
    );
  }

  if (!lesson && isError && !user) {
    return <Navigate to={route('login', language)} replace />;
  }

  if (!lesson) {
    return (
      <main className="min-h-screen flex items-center justify-center">
        <PageTitle title={t('notFound')} />
        <p>{t('notFound')}</p>
      </main>
    );
  }

  const courseLang = textLang.of(lesson.course_language);

  if (lesson.isCurrentModuleLocked) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <PageTitle title={`${lesson.title} — ${lesson.course_title}`} />
        <Navbar />
        <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl">
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground mb-6">
            <Link to={route('app', language)} className="hover:text-foreground transition-colors">{t('myCourses')}</Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <Link to={route('appCourse', language, lesson.course_slug)} lang={courseLang} className="hover:text-foreground transition-colors">
              {lesson.course_title}
            </Link>
            <ChevronRight className="w-3.5 h-3.5" />
            <span lang={courseLang} className="text-foreground truncate max-w-48">{lesson.title}</span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            <div className="lg:col-span-3">
              <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow">
                <div className="p-10 flex flex-col items-center text-center gap-4">
                  <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
                    <Lock className="w-7 h-7 text-muted-foreground" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-bold text-foreground mb-1">{t('moduleLocked')}</h2>
                    {lesson.currentModuleAvailableAt && (
                      <p className="text-muted-foreground text-sm">
                        {t('unlocksAt', { date: formatDate(lesson.currentModuleAvailableAt, language) })}
                      </p>
                    )}
                  </div>
                  <Link to={route('appCourse', language, lesson.course_slug)}>
                    <Button variant="outline">
                      <ArrowLeft className="w-4 h-4 mr-2" />
                      {t('backToCourse')}
                    </Button>
                  </Link>
                </div>
              </div>
            </div>
            <div className="lg:col-span-1">
              <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow sticky top-20">
                <div className="px-4 py-3 border-b border-border">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('courseContent')}</p>
                </div>
                <div className="divide-y divide-border max-h-[70vh] overflow-y-auto">
                  {lesson.sidebar_modules.map(mod => (
                    <SidebarModule contentLang={courseLang} key={mod.id} mod={mod} currentId={id!} completed={false} language={language} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <PageTitle title={`${lesson.title} — ${lesson.course_title}`} />
      <Navbar />

      <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl">
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground mb-6">
          {lesson.isPreview ? (
            <Link to={route('courses', language)} className="hover:text-foreground transition-colors">{t('courses')}</Link>
          ) : (
            <Link to={route('app', language)} className="hover:text-foreground transition-colors">{t('myCourses')}</Link>
          )}
          <ChevronRight className="w-3.5 h-3.5" />
          <Link
            to={lesson.isPreview ? route('courses', language, lesson.course_slug) : route('appCourse', language, lesson.course_slug)}
            lang={courseLang}
            className="hover:text-foreground transition-colors"
          >
            {lesson.course_title}
          </Link>
          <ChevronRight className="w-3.5 h-3.5" />
          <span lang={courseLang} className="text-foreground truncate max-w-48">{lesson.title}</span>
        </div>

        {lesson.isPreview && (
          <div className="mb-6 flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-border bg-muted/40 px-5 py-4">
            <div className="flex-1">
              <p className="text-sm font-semibold text-foreground">{t('previewTitle')}</p>
              <p className="text-sm text-muted-foreground">{t('previewDesc')}</p>
            </div>
            <Button asChild size="sm">
              <Link to={route('courses', language, lesson.course_slug)}>{t('previewCta')}</Link>
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="lg:col-span-3">
            <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow">
              {/* Video */}
              {lesson.content_type === 'video' && lesson.video_url && (
                <VideoEmbed url={lesson.video_url} title={lesson.title} />
              )}

              {/* Webinar: recorded video */}
              {lesson.content_type === 'webinar' && lesson.webinar_recorded_url && (
                <VideoEmbed url={lesson.webinar_recorded_url} title={lesson.title} />
              )}

              <div className="p-6 md:p-8">
                <div className="flex items-start justify-between gap-4 mb-6">
                  <div>
                    <p lang={courseLang} className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                      {lesson.module_title}
                    </p>
                    <h1 lang={courseLang} className="font-display text-2xl font-bold text-foreground">{lesson.title}</h1>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {lesson.isStaff && (
                      <Button variant="outline" size="sm" onClick={() => { EditLessonDialog.preload().catch(() => { /* ChunkStatus shows it */ }); setEditedLessonId(lesson.id); setShowEditDialog(true); }}>
                        <Edit className="w-3.5 h-3.5 mr-1.5" />
                        {t('editLesson')}
                      </Button>
                    )}
                    {completed && (
                      // Read out when it was just marked, not when the lesson was done from before
                      <StatusMessage kind={completedLocallyId === id ? 'status' : 'text'} className="flex items-center gap-1.5 text-success text-sm font-medium">
                        <CheckCircle className="w-4 h-4" />
                        {t('completed')}
                      </StatusMessage>
                    )}
                  </div>
                </div>

                {/* Coaching-vy */}
                {lesson.content_type === 'coaching' && (
                  <CoachingView lesson={lesson} />
                )}

                {/* Webbinarie-vy */}
                {lesson.content_type === 'webinar' && (
                  <WebinarView lesson={lesson} language={language} />
                )}

                {/* Quiz */}
                {lesson.content_type === 'quiz' && lesson.content && (
                  <QuizRenderer questionsJson={lesson.content} lang={courseLang} />
                )}

                {/* Text/Video content */}
                {lesson.content_type !== 'quiz' && lesson.content_type !== 'coaching' && lesson.content_type !== 'webinar' && lesson.content_html && (
                  <div
                    className="prose prose-slate max-w-none text-foreground"
                    style={{ lineHeight: '1.75' }}
                    lang={courseLang}
                    dangerouslySetInnerHTML={{ __html: renderSafeHtml(lesson.content_html) }}
                  />
                )}
              </div>
            </div>

            {/* Attachments */}
            {lesson.attachments.length > 0 && (
              <AttachmentList attachments={lesson.attachments} />
            )}

            {/* Discord-diskussion */}
            {lesson.discord_thread_id && !lesson.isPreview && discordGuildId && (() => {
              const guildId = discordGuildId;
              const threadId = lesson.discord_thread_id;
              const webUrl = `https://discord.com/channels/${guildId}/${threadId}`;
              const appUrl = `discord://discord.com/channels/${guildId}/${threadId}`;
              const handleClick = (e: React.MouseEvent) => {
                e.preventDefault();
                // Try to open the Discord app; if the page stays visible after 1.5 s the web link is opened
                const onVisibility = () => {
                  if (document.hidden) { clearTimeout(fallback); document.removeEventListener('visibilitychange', onVisibility); }
                };
                document.addEventListener('visibilitychange', onVisibility);
                const fallback = setTimeout(() => {
                  document.removeEventListener('visibilitychange', onVisibility);
                  window.open(webUrl, '_blank', 'noopener,noreferrer');
                }, 1500);
                window.location.href = appUrl;
              };
              return (
                <a
                  href={webUrl}
                  onClick={handleClick}
                  className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-border bg-card hover:bg-muted transition-colors text-sm font-medium text-foreground w-fit"
                >
                  <svg className="w-4 h-4 text-discord flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057c.001.022.015.04.037.05a19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03z"/>
                  </svg>
                                  {t('discussDiscord')}
                  <ExternalLink className="w-3.5 h-3.5 text-muted-foreground" />
                </a>
              );
            })()}

            {/* Reflection question */}
            {lesson.reflection_enabled && user && !lesson.isPreview && (
              <ReflectionForm
                questionLang={courseLang}
                lessonId={lesson.id}
                userId={user.id}
                question={lesson.reflection_question ?? t('reflectionPlaceholder')}
                isAdmin={!!lesson.isStaff}
              />
            )}

            <div className="flex items-center justify-between mt-6">
              {lesson.prev_id ? (
                <Button variant="outline" asChild>
                   <Link to={route('appLesson', language, lesson.prev_id)}>
                    <ArrowLeft className="w-4 h-4 mr-2" />
                    {t('previous')}
                  </Link>
                </Button>
              ) : (
                <div />
              )}

              {lesson.isPreview ? (
                lesson.next_id ? (
                  <Button asChild>
                    <Link to={route('appLesson', language, lesson.next_id)}>
                      {t('nextLesson')}
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </Link>
                  </Button>
                ) : (
                  <Button asChild variant="outline">
                    <Link to={route('courses', language, lesson.course_slug)}>{t('backToCourse')}</Link>
                  </Button>
                )
              ) : !completed ? (
                <Button
                  onClick={() => completeMutation.mutate()}
                  disabled={completeMutation.isPending}
                  className="bg-success hover:bg-success/90 text-success-foreground"
                >
                  {completeMutation.isPending
                    ? <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    : <CheckCircle className="w-4 h-4 mr-2" />
                  }
                  {t('markComplete')}
                </Button>
              ) : lesson.next_id ? (
                <Button asChild>
                   <Link to={route('appLesson', language, lesson.next_id)}>
                    {t('nextLesson')}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
              ) : (
                <Button asChild variant="outline">
                 <Link to={route('appCourse', language, lesson.course_slug)}>
                    {t('backToCourse')}
                  </Link>
                </Button>
              )}
            </div>
          </div>

          <div className="lg:col-span-1">
            <div className="bg-card border border-border rounded-xl overflow-hidden card-shadow sticky top-20">
              <div className="px-4 py-3 border-b border-border">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('courseContent')}</p>
              </div>
              <div className="divide-y divide-border max-h-[70vh] overflow-y-auto">
                {lesson.sidebar_modules.map(mod => (
                  <SidebarModule
                    contentLang={courseLang}
                    key={mod.id}
                    mod={mod}
                    currentId={id!}
                    completed={completed}
                    language={language}
                    showAll={lesson.isPreview}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Mounted when it is opened, so that it always starts from what is saved (closing asks about changes). */}
      {lesson?.isStaff && showEditDialog && editedLessonId === lesson.id && (
        <Suspense fallback={null}>
          <EditLessonDialog
            open
            onClose={() => setShowEditDialog(false)}
            lesson={lesson}
            onSaved={() => queryClient.invalidateQueries({ queryKey: ['lesson', id, user?.id] })}
          />
        </Suspense>
      )}
    </div>
  );
}

function SidebarModule({
  mod, currentId, completed, language, contentLang, showAll = false,
}: {
  mod: SidebarModuleData;
  currentId: string;
  completed: boolean;
  language: Language;
  /** For `lang` on the titles, when the course is in another language than the visitor's. */
  contentLang?: string;
  /** Expand the module from the start (preview: only preview lessons are in the list) */
  showAll?: boolean;
}) {
  const { t } = useTranslation('lektion');
  const hasCurrentLesson = mod.lessons.some(l => l.id === currentId);
  const completedLessons = mod.lessons.filter(l => l.completed || (l.id === currentId && completed));
  const allDone = mod.lessons.length > 0 && completedLessons.length === mod.lessons.length;
  const [open, setOpen] = useState((hasCurrentLesson || showAll) && mod.available);

  if (!mod.available) {
    return (
      <div>
        <div className="w-full flex items-center gap-2 px-4 py-2.5 bg-muted/20 text-left">
          <Lock className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
          <div className="flex-1 min-w-0">
            <span className="text-xs font-semibold text-muted-foreground truncate block" lang={contentLang}>{mod.title}</span>
            <span className="sr-only">{t('locked')}</span>
            {mod.availableAt && (
              <span className="text-xs text-muted-foreground">
                {t('unlocksAt', { date: formatDate(mod.availableAt, language) })}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Unlocked modules show all their lessons (completed ones are marked with a tick)
  if (mod.lessons.length === 0) return null;

  return (
    <div>
      <button
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-4 py-2.5 bg-muted/40 hover:bg-muted/60 transition-colors text-left"
      >
        {allDone
          ? <CheckCircle className="w-3.5 h-3.5 text-success flex-shrink-0" />
          : <ChevronRight className={`w-3.5 h-3.5 text-muted-foreground flex-shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
        }
        <span className="text-xs font-semibold text-foreground truncate" lang={contentLang}>{mod.title}</span>
        <span className="ml-auto text-xs text-muted-foreground flex-shrink-0">
          <span aria-hidden="true">{completedLessons.length}/{mod.lessons.length}</span>
          <span className="sr-only">{t('lessonsDone', { done: completedLessons.length, total: mod.lessons.length })}</span>
        </span>
      </button>
      {open && (
        <ul className="divide-y divide-border">
          {mod.lessons.map(l => (
            <li key={l.id}>
              <Link
                to={route('appLesson', language, l.id)}
                aria-current={l.id === currentId ? 'page' : undefined}
                className={`flex items-center gap-2.5 px-4 py-2.5 text-sm transition-colors ${
                  l.id === currentId
                    ? 'bg-accent/10 text-accent font-medium'
                    : 'hover:bg-muted/50 text-muted-foreground'
                }`}
              >
                {l.completed || (l.id === currentId && completed) ? (
                  <CheckCircle className="w-4 h-4 text-success flex-shrink-0" />
                ) : l.content_type === 'coaching' ? (
                  <CalendarClock className="w-4 h-4 flex-shrink-0" />
                ) : l.content_type === 'webinar' ? (
                  <Video className="w-4 h-4 flex-shrink-0" />
                ) : l.video_url ? (
                  <Play className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <FileText className="w-4 h-4 flex-shrink-0" />
                )}
                <span lang={contentLang} className="truncate">{l.title}</span>
                {(l.completed || (l.id === currentId && completed)) && <span className="sr-only">, {t('completed')}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VideoEmbed({ url, title }: { url: string; title: string }) {
  // Only http(s) addresses are embedded; pasted iframe code is reduced to its src.
  const src = toIframeSrc(url);
  if (!src) return null;
  return (
    <div className="aspect-video w-full bg-black">
      <EmbedGate src={src} title={title}>
        <iframe src={src} title={title} className="w-full h-full" allow="autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media" allowFullScreen />
      </EmbedGate>
    </div>
  );
}

function generateIcs(title: string, startsAt: string, description: string): string {
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OpenLoam//EN',
    'BEGIN:VEVENT',
    `SUMMARY:${title}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `DESCRIPTION:${description.replace(/<[^>]+>/g, '').replace(/\n/g, '\\n')}`,
    `UID:${Date.now()}@kurs`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

function CoachingView({ lesson }: { lesson: LessonData }) {
  const textLang = useTextLang();
  const { t } = useTranslation('lektion');
  // A prepaid booking link (bundle purchase) takes precedence over the lesson's general link
  // Only http(s) links are shown; without a valid link the booking button is hidden.
  const bookingUrl = safeHttpUrl(lesson.course_coaching_cal_url || lesson.coaching_booking_url);
  return (
    <div className="space-y-6">
      {lesson.content_html && (
        <div lang={textLang.of(lesson.course_language)} className="prose prose-slate max-w-none text-foreground" style={{ lineHeight: '1.75' }} dangerouslySetInnerHTML={{ __html: renderSafeHtml(lesson.content_html) }} />
      )}
      <div className="bg-accent/5 border border-accent/20 rounded-xl p-6 text-center space-y-4">
        <CalendarClock className="w-10 h-10 text-accent mx-auto" />
        <div>
          <p className="font-semibold text-foreground">{t('coachingIncluded')}</p>
          <p className="text-sm text-muted-foreground mt-1">{t('coachingIncludedDesc')}</p>
        </div>
        {bookingUrl && (
          <a href={bookingUrl} target="_blank" rel="noopener noreferrer">
            <Button size="lg" className="gap-2 text-base px-8">
              <CalendarClock className="w-5 h-5" />
              {t('bookCoaching')}
              <ExternalLink className="w-4 h-4" />
            </Button>
          </a>
        )}
      </div>
    </div>
  );
}

function WebinarView({ lesson, language }: { lesson: LessonData; language: Language }) {
  const textLang = useTextLang();
  const { t } = useTranslation('lektion');
  const now = new Date();
  const startsAt = lesson.webinar_starts_at ? new Date(lesson.webinar_starts_at) : null;
  const hoursUntil = startsAt ? (startsAt.getTime() - now.getTime()) / 1000 / 3600 : null;
  const showLiveLink = hoursUntil !== null && hoursUntil <= 24 && hoursUntil > -2;
  const hasStarted = hoursUntil !== null && hoursUntil <= 0;

  const downloadIcs = () => {
    const ics = generateIcs(lesson.title, lesson.webinar_starts_at!, lesson.content_html ?? '');
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${lesson.title.replace(/\s+/g, '-')}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Date and time */}
      {startsAt && (
        <div className="flex items-center gap-4 p-4 bg-accent/5 border border-accent/20 rounded-xl">
          <div className="w-12 h-12 rounded-xl bg-accent/10 flex items-center justify-center flex-shrink-0">
            <Calendar className="w-6 h-6 text-accent" />
          </div>
          <div className="flex-1">
            <p className="font-semibold text-foreground">
              {formatDate(startsAt, language)}
            </p>
            <p className="text-muted-foreground text-sm">
              {t('webinarAt', { time: formatTime(startsAt, language) })}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={downloadIcs} className="gap-1.5 flex-shrink-0">
            <Download className="w-3.5 h-3.5" />
            {t('webinarAddToCalendar')}
          </Button>
        </div>
      )}

      {/* Info text */}
      {lesson.content_html && (
        <div lang={textLang.of(lesson.course_language)} className="prose prose-slate max-w-none text-foreground" style={{ lineHeight: '1.75' }} dangerouslySetInnerHTML={{ __html: renderSafeHtml(lesson.content_html) }} />
      )}

      {/* Live link */}
      {lesson.webinar_live_url && (
        showLiveLink ? (
          <div className="p-4 bg-success/5 border border-success/20 rounded-xl">
            <p className="text-sm font-medium text-success mb-3">
              {hasStarted ? t('webinarLive') : t('webinarSoon')}
            </p>
            <a href={safeHttpUrl(lesson.webinar_live_url) ?? '#'} target="_blank" rel="noopener noreferrer">
              <Button className="gap-2">
                <Video className="w-4 h-4" />
                {t('webinarJoin')}
                <ExternalLink className="w-4 h-4" />
              </Button>
            </a>
          </div>
        ) : (
          <div className="p-4 bg-muted rounded-xl text-sm text-muted-foreground flex items-center gap-3">
            <Video className="w-5 h-5 flex-shrink-0" />
            <span>{t('webinarLinkInfo')}</span>
          </div>
        )
      )}

      {/* Recording not ready yet */}
      {!lesson.webinar_recorded_url && startsAt && startsAt < now && (
        <div className="p-4 bg-muted rounded-xl text-sm text-muted-foreground">
          {t('webinarRecordingPending')}
        </div>
      )}
    </div>
  );
}

// ─── Reflection Form ──────────────────────────────────────────────────────────
type ReflectionVisibility = 'private' | 'admin';

// ─── Reactions and comments on a single reflection ────────────────────

const REACTION_TYPES = ['👍', '❤️', '🙏'] as const;
type ReactionType = typeof REACTION_TYPES[number];

function ReflectionInteractions({
  reflectionId, userId, isAdmin, reflectionAuthorId,
}: {
  reflectionId: string;
  userId: string;
  isAdmin: boolean;
  reflectionAuthorId: string;
}) {
  const { t } = useTranslation('lektion');
  const queryClient = useQueryClient();
  const [showComments, setShowComments] = useState(false);
  const [newComment, setNewComment] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Comments are only visible to the reflection's author and admin
  const canSeeComments = isAdmin || userId === reflectionAuthorId;

  const { data: reactions = [] } = useQuery({
    queryKey: ['reflection-reactions', reflectionId],
    queryFn: async () => {
      const { data } = await supabase
        .from('reflection_reactions')
        .select('user_id, type')
        .eq('reflection_id', reflectionId);
      return (data ?? []) as { user_id: string; type: ReactionType }[];
    },
  });

  const { data: comments = [] } = useQuery({
    queryKey: ['reflection-comments', reflectionId],
    enabled: canSeeComments,
    queryFn: async () => {
      const { data } = await supabase
        .from('reflection_comments')
        .select('id, content, created_at, user_id')
        .eq('reflection_id', reflectionId)
        .order('created_at', { ascending: true });
      if (!data?.length) return [] as { id: string; content: string; created_at: string; user_id: string; user_name: string }[];
      const userIds = [...new Set(data.map(c => c.user_id))];
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, name')
        .in('id', userIds);
      return data.map(c => ({
        ...c,
        user_name: profiles?.find(p => p.id === c.user_id)?.name ?? t('participant'),
      }));
    },
  });

  const toggleReaction = async (type: ReactionType) => {
    const hasReacted = reactions.some(r => r.user_id === userId && r.type === type);
    if (hasReacted) {
      await supabase.from('reflection_reactions').delete()
        .eq('reflection_id', reflectionId).eq('user_id', userId).eq('type', type);
    } else {
      await supabase.from('reflection_reactions')
        .insert({ reflection_id: reflectionId, user_id: userId, type });
    }
    queryClient.invalidateQueries({ queryKey: ['reflection-reactions', reflectionId] });
  };

  const submitComment = async () => {
    const trimmed = newComment.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    await supabase.from('reflection_comments')
      .insert({ reflection_id: reflectionId, user_id: userId, content: trimmed });
    setNewComment('');
    setSubmitting(false);
    queryClient.invalidateQueries({ queryKey: ['reflection-comments', reflectionId] });
  };

  return (
    <div className="mt-3 space-y-2">
      {/* Reaction buttons + comment toggle */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {REACTION_TYPES.map(emoji => {
          const count = reactions.filter(r => r.type === emoji).length;
          const active = reactions.some(r => r.user_id === userId && r.type === emoji);
          return (
            <button
              key={emoji}
              aria-pressed={active}
              onClick={() => toggleReaction(emoji)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm border transition-colors ${
                active
                  ? 'bg-accent/10 border-accent/40 text-accent'
                  : 'border-border hover:border-muted-foreground bg-transparent'
              }`}
            >
              <span>{emoji}</span>
              {count > 0 && <span className="text-xs font-medium">{count}</span>}
            </button>
          );
        })}
        {/* Comment button: only visible to admin and the reflection's author */}
        {canSeeComments && (
          <button
            aria-expanded={showComments}
            onClick={() => setShowComments(v => !v)}
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs border border-border hover:border-muted-foreground text-muted-foreground hover:text-foreground transition-colors"
          >
            <MessageSquare className="w-3 h-3" />
            {showComments ? t('hideComments') : comments.length > 0 ? t('commentCount', { count: comments.length }) : t('comment')}
          </button>
        )}
      </div>

      {/* The comments section: only for admin and the reflection's author */}
      {showComments && canSeeComments && (
        <div className="space-y-2 pl-1 pt-1">
          {comments.map(c => (
            <div key={c.id} className="text-sm">
              <span className="font-medium text-foreground">{c.user_name}</span>
              <span className="text-muted-foreground ml-2">{c.content}</span>
            </div>
          ))}
          {/* Comment input: admin only */}
          {isAdmin && (
            <div className="flex gap-2 mt-1">
              <input
                aria-label={t('comment')}
                value={newComment}
                onChange={e => setNewComment(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitComment(); } }}
                placeholder={t('commentPlaceholder')}
                className="flex-1 text-sm rounded-lg border border-input bg-background px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button
                aria-label={t('commentSend')} title={t('commentSend')}
                size="sm"
                variant="outline"
                onClick={submitComment}
                disabled={!newComment.trim() || submitting}
              >
                <Send className="w-3.5 h-3.5" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function ReflectionForm({
  lessonId, userId, question, questionLang, isAdmin,
}: {
  lessonId: string;
  userId: string;
  question: string;
  questionLang?: string;
  isAdmin: boolean;
}) {
  const { t } = useTranslation('lektion');
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const questionId = useId();
  const [visibility, setVisibility] = useState<ReflectionVisibility>('admin');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);

  // Fetch existing reflection
  const { data: existing, isLoading } = useQuery({
    queryKey: ['reflection', lessonId, userId],
    staleTime: 0,
    queryFn: async () => {
      const { data } = await supabase
        .from('reflections')
        .select('id, response_text, visibility')
        .eq('lesson_id', lessonId)
        .eq('user_id', userId)
        .maybeSingle();
      return data ?? null;
    },
  });

  // Reflections are now only private or shared with the course leader (not public).
  // Discussion with other participants happens in Discord threads.

  const handleSubmit = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (existing) {
        const { error } = await supabase
          .from('reflections')
          .update({ response_text: trimmed, visibility })
          .eq('id', existing.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('reflections')
          .insert({ lesson_id: lessonId, user_id: userId, response_text: trimmed, visibility });
        if (error) throw error;
      }
      setSaved(true);
      setEditMode(false);
      queryClient.invalidateQueries({ queryKey: ['reflection', lessonId, userId] });
      queryClient.invalidateQueries({ queryKey: ['public-reflections', lessonId, userId] });
      setTimeout(() => setSaved(false), 3000);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message: unknown }).message)
            : String(err);
      setSaveError(msg);
      console.error('save reflection error:', err);
    } finally {
      setSaving(false);
    }
  };

  const visibilityOptions: { value: ReflectionVisibility; label: string; description: string; icon: React.ReactNode }[] = [
    {
      value: 'private',
      label: t('visPrivate'),
      description: t('visPrivateDesc'),
      icon: <Lock className="w-3.5 h-3.5" />,
    },
    {
      value: 'admin',
      label: t('visAdmin'),
      description: t('visAdminDesc'),
      icon: <BookOpen className="w-3.5 h-3.5" />,
    },
  ];

  if (isLoading) return null;

  const showForm = !existing || editMode;

  return (
    <div className="mt-6 space-y-4">
      {/* ─── Reflection question ─── */}
      <div className="bg-card border border-border rounded-xl card-shadow overflow-hidden">
        <div className="px-6 py-4 border-b border-border bg-accent/5 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-accent" />
          <h3 className="font-semibold text-foreground text-sm">{t('reflection')}</h3>
        </div>
        <div className="p-6">
          <p id={questionId} lang={questionLang} className="text-foreground font-medium mb-4">{question}</p>

          {existing && !editMode ? (
            <div className="space-y-3">
              <div className="bg-muted/50 rounded-lg p-4">
                <p className="text-sm text-foreground whitespace-pre-wrap">{existing.response_text}</p>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  {visibilityOptions.find(o => o.value === existing.visibility)?.icon}
                  <span>{visibilityOptions.find(o => o.value === existing.visibility)?.label}</span>
                </span>
                <Button variant="outline" size="sm" onClick={() => { setText(existing.response_text); setVisibility(existing.visibility as ReflectionVisibility); setEditMode(true); }}>
                  <Edit className="w-3.5 h-3.5 mr-1.5" />
                  {t('editResponse')}
                </Button>
              </div>
              {existing.visibility !== 'private' && (
                <ReflectionInteractions reflectionId={existing.id} userId={userId} isAdmin={isAdmin} reflectionAuthorId={userId} />
              )}
              {saved && (
                <StatusMessage kind="status" className="text-xs text-success flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> {t('responseSaved')}
                </StatusMessage>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <Textarea
                aria-labelledby={questionId}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={t('reflectionPlaceholder')}
                rows={4}
                className="resize-none"
              />

              {/* Visibility choice */}
              <div role="group" aria-labelledby={`${questionId}-visibility`}>
                <p id={`${questionId}-visibility`} className="text-xs font-medium text-muted-foreground mb-2">{t('whoCanRead')}</p>
                <div className="grid grid-cols-3 gap-2">
                  {visibilityOptions.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={visibility === opt.value}
                      onClick={() => setVisibility(opt.value)}
                      className={`flex flex-col items-center gap-1 p-3 rounded-lg border text-center transition-colors ${
                        visibility === opt.value
                          ? 'border-accent bg-accent/5 text-accent'
                          : 'border-border hover:border-muted-foreground text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {opt.icon}
                      <span className="text-xs font-medium">{opt.label}</span>
                      <span className="text-[10px] leading-tight">{opt.description}</span>
                    </button>
                  ))}
                </div>
              </div>

              {saveError && (
                <StatusMessage kind="error" className="text-sm bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2">
                  {saveError}
                </StatusMessage>
              )}
              <div className="flex items-center gap-2">
                {editMode && (
                  <Button variant="outline" size="sm" onClick={() => setEditMode(false)}>{t('cancel')}</Button>
                )}
                <Button
                  onClick={handleSubmit}
                  disabled={saving || !text.trim()}
                  className="ml-auto gap-2"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : saved ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {saved ? t('saved') : existing ? t('update') : t('sendReflection')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}

// No ProtectedRoute: preview lessons must be openable when logged out.
// Access is decided by RLS on lessons; other lessons ⇒ redirect to login.
export default function AppLesson() {
  const { loading } = useAuth();
  if (loading) {
    return <PageLoading />;
  }
  return <LessonContent />;
}
