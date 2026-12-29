import { useState } from 'react';
import { route } from '@/lib/routes';
import { StarRatingInput } from '@/components/StarRating';
import { Link, useParams, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cohortDripBase, cohortDisplayName } from '@/lib/cohorts';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDate } from '@/lib/formatDate';
import { Navbar } from '@/components/Navbar';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { useAuth } from '@/hooks/useAuth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CheckCircle, Circle, Play, FileText, ArrowLeft, ArrowRight, ChevronRight, Loader2, Lock, Star, MessageSquare, Check, Target, Edit, CalendarClock } from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { getModuleAvailability } from '@/lib/drip';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { siteConfig } from '@/config/site';
import { StatusMessage } from '@/components/StatusMessage';
import { CourseCertificate } from '@/components/certificates/CourseCertificate';
import { PageTitle } from '@/components/PageTitle';
import { useTextLang } from '@/hooks/useTextLang';


// ─── Goal card ────────────────────────────────────────────────────────────────
type GoalRow = {
  id: string;
  module_id: string | null;
  goal_text: string;
  reflection_text: string | null;
  status: 'active' | 'achieved';
  reflected_at: string | null;
};

function GoalCard({
  goal: initialGoal,
  moduleId,
  courseId,
  userId,
  isComplete,
  isModuleLevel,
}: {
  goal: GoalRow | null;
  moduleId: string | null;
  courseId: string;
  userId: string;
  isComplete: boolean;
  isModuleLevel: boolean;
}) {
  const { t } = useTranslation('appkurs');
  const queryClient = useQueryClient();
  const [goalInput, setGoalInput] = useState(initialGoal?.goal_text ?? '');
  const [reflectionInput, setReflectionInput] = useState(initialGoal?.reflection_text ?? '');
  const [goalStatus, setGoalStatus] = useState<'active' | 'achieved'>(initialGoal?.status ?? 'active');
  const [showInput, setShowInput] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [showReflection, setShowReflection] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const cacheKey = ['course-goals', courseId, userId];

  const saveGoal = useMutation({
    mutationFn: async (text: string) => {
      if (initialGoal) {
        const { error } = await supabase.from('goals').update({ goal_text: text }).eq('id', initialGoal.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('goals').insert({
          user_id: userId,
          course_id: courseId,
          module_id: moduleId,
          goal_text: text,
          status: 'active',
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cacheKey });
      setShowInput(false);
      setEditingGoal(false);
      setFeedbackMsg(t('goalSaved'));
      setTimeout(() => setFeedbackMsg(null), 3000);
    },
  });

  const saveReflection = useMutation({
    mutationFn: async ({ text, status }: { text: string; status: 'active' | 'achieved' }) => {
      if (!initialGoal) return;
      const { error } = await supabase.from('goals').update({
        reflection_text: text,
        status,
        reflected_at: new Date().toISOString(),
      }).eq('id', initialGoal.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: cacheKey });
      setShowReflection(false);
      setFeedbackMsg(t('goalReflectionSaved'));
      setTimeout(() => setFeedbackMsg(null), 3000);
    },
  });

  const goal = initialGoal;
  const placeholder = isModuleLevel ? t('goalPlaceholderModule') : t('goalPlaceholderCourse');
  const reflectPrompt = isModuleLevel ? t('goalReflectPromptModule') : t('goalReflectPromptCourse');
  const setPrompt = isModuleLevel ? t('goalSetPrompt') : t('goalSetPromptCourse');

  // No input yet — show a soft prompt
  if (!goal && !showInput) {
    return (
      <div className="mx-4 sm:mx-5 mb-3 border border-dashed border-border rounded-lg px-4 py-3 flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground min-w-0">{setPrompt}</p>
        <Button size="sm" variant="ghost" className="text-xs h-7 shrink-0" onClick={() => setShowInput(true)}>
          <Target className="w-3 h-3 mr-1" />
          {t('goalSetButton')}
        </Button>
      </div>
    );
  }

  // Input form (new goal or editing)
  if (!goal || editingGoal) {
    return (
      <div className="mx-4 sm:mx-5 mb-3 border border-border rounded-lg px-4 py-3 space-y-2 bg-muted/20">
        <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
          <Target className="w-3.5 h-3.5 text-accent" />
          {t('goalSectionTitle')}
        </p>
        <Textarea
          aria-label={t('goalSectionTitle')}
          autoFocus
          value={goalInput}
          onChange={e => setGoalInput(e.target.value)}
          placeholder={placeholder}
          rows={2}
          className="text-sm resize-none"
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={!goalInput.trim() || saveGoal.isPending}
            onClick={() => saveGoal.mutate(goalInput.trim())}
          >
            {saveGoal.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
            {t('goalSave')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => { setShowInput(false); setEditingGoal(false); setGoalInput(goal?.goal_text ?? ''); }}
          >
            {t('reviewCancel')}
          </Button>
        </div>
        {saveGoal.isError && (
          <StatusMessage kind="error" className="text-xs">{(saveGoal.error as Error).message}</StatusMessage>
        )}
      </div>
    );
  }

  // Goal exists — display mode
  return (
    <div className="mx-4 sm:mx-5 mb-3 border border-border rounded-lg bg-muted/20 overflow-hidden">
      <div className="px-4 py-3">
        <div className="flex items-start gap-2">
          <Target className="w-3.5 h-3.5 text-accent mt-0.5 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-foreground mb-0.5">{t('goalSectionTitle')}</p>
            <p className="text-sm text-foreground leading-relaxed break-words">{goal.goal_text}</p>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {goal.status === 'achieved' && (
              <span className="inline-flex items-center gap-1 text-xs text-success bg-success/10 px-1.5 py-0.5 rounded-md">
                <CheckCircle className="w-2.5 h-2.5" />
                {t('goalStatusAchieved')}
              </span>
            )}
            <Button
              aria-label={t('goalEdit')} title={t('goalEdit')}
              variant="ghost"
              size="sm"
              className="h-6 w-6 p-0 text-muted-foreground"
              onClick={() => { setGoalInput(goal.goal_text); setEditingGoal(true); }}
            >
              <Edit className="w-3 h-3" />
            </Button>
          </div>
        </div>

        {/* Existing reflection */}
        {goal.reflection_text && !showReflection && (
          <div className="mt-2 pl-5 border-l-2 border-border/60">
            <p className="text-xs text-muted-foreground mb-0.5">{t('goalReflectionTitle')}</p>
            <p className="text-sm text-muted-foreground italic leading-relaxed break-words">{goal.reflection_text}</p>
          </div>
        )}

        {feedbackMsg && <StatusMessage kind="status" className="text-xs text-success mt-2">{feedbackMsg}</StatusMessage>}
      </div>

      {/* Reflection prompt — shown when completed and no reflection has been saved */}
      {isComplete && !goal.reflection_text && !showReflection && (
        <div className="border-t border-border px-4 py-3 bg-accent/5">
          <p className="text-xs text-foreground mb-2">{reflectPrompt}</p>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => { setReflectionInput(''); setShowReflection(true); }}
          >
            {t('goalReflect')}
          </Button>
        </div>
      )}

      {/* Reflection form */}
      {showReflection && (
        <div className="border-t border-border px-4 py-3 space-y-3 bg-muted/10">
          <p className="text-xs font-medium text-foreground">{reflectPrompt}</p>
          <Textarea
            aria-label={t('goalReflectionTitle')}
            autoFocus
            value={reflectionInput}
            onChange={e => setReflectionInput(e.target.value)}
            placeholder={t('goalReflectionPlaceholder')}
            rows={3}
            className="text-sm resize-none"
          />
          {/* Status choice */}
          <div className="flex gap-2">
            <button
              type="button"
              aria-pressed={goalStatus === 'active'}
              onClick={() => setGoalStatus('active')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs border transition-colors ${
                goalStatus === 'active'
                  ? 'border-accent bg-accent/10 text-accent'
                  : 'border-border text-muted-foreground hover:border-accent/50'
              }`}
            >
              <Circle className="w-3 h-3" />
              {t('goalStatusActive')}
            </button>
            <button
              type="button"
              aria-pressed={goalStatus === 'achieved'}
              onClick={() => setGoalStatus('achieved')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs border transition-colors ${
                goalStatus === 'achieved'
                  ? 'border-success bg-success/10 text-success'
                  : 'border-border text-muted-foreground hover:border-success/50'
              }`}
            >
              <CheckCircle className="w-3 h-3" />
              {t('goalStatusAchieved')}
            </button>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!reflectionInput.trim() || saveReflection.isPending}
              onClick={() => saveReflection.mutate({ text: reflectionInput.trim(), status: goalStatus })}
            >
              {saveReflection.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
              {t('goalSaveReflection')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowReflection(false)}>
              {t('reviewCancel')}
            </Button>
          </div>
          {saveReflection.isError && (
            <StatusMessage kind="error" className="text-xs">{(saveReflection.error as Error).message}</StatusMessage>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Review form ─────────────────────────────────────────────────────────
function ReviewForm({ courseId, cohortId, userName }: {
  courseId: string; cohortId: string | null; userName: string | null;
}) {
  const { t } = useTranslation('appkurs');
  const { language } = useLanguage();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState(userName ?? '');
  const [displayTitle, setDisplayTitle] = useState('');
  const [rating, setRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedStatus, setLastSavedStatus] = useState<'pending' | 'draft' | null>(null);

  const { data: existingReview } = useQuery({
    queryKey: ['my-review', courseId],
    queryFn: async () => {
      const { data } = await supabase
        .from('reviews')
        .select('*')
        .eq('course_id', courseId)
        .eq('user_id', user!.id)
        .maybeSingle();
      return data;
    },
    enabled: !!user,
  });

  const save = useMutation({
    mutationFn: async (status: 'draft' | 'pending') => {
      setSaveError(null);
      const payload = {
        user_id: user!.id,
        course_id: courseId,
        cohort_id: cohortId,
        display_name: displayName.trim() || (userName ?? 'Anonym'),
        display_title: displayTitle.trim() || null,
        rating: rating || null,
        review_text: reviewText.trim(),
        status,
        submitted_at: status === 'pending' ? new Date().toISOString() : null,
      };
      const result = existingReview
        ? await supabase.from('reviews').update(payload).eq('id', existingReview.id)
        : await supabase.from('reviews').insert(payload);
      if (result.error) throw new Error(result.error.message);
    },
    onSuccess: async (_data, status) => {
      setLastSavedStatus(status);
      queryClient.invalidateQueries({ queryKey: ['my-review', courseId] });

      // Admin notification when the review is submitted (not when saving a draft)
      if (status === 'pending') {
        const { data: { session } } = await supabase.auth.getSession();
        fetch(`${siteConfig.supabase.url}/functions/v1/admin-notify`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session?.access_token ?? siteConfig.supabase.anonKey}`,
            'Content-Type': 'application/json',
            'apikey': siteConfig.supabase.anonKey,
          },
          body: JSON.stringify({
            type: 'new_review',
            // Only the course id: admin-notify reads the submitted review itself.
            payload: { course_id: courseId },
          }),
        }).catch(() => {}); // non-critical — logged silently
      }
    },
    onError: (err: Error) => setSaveError(err.message),
  });

  const STATUS_LABELS: Record<string, string> = {
    draft: t('reviewStatusDraft'),
    pending: t('reviewStatusPending'),
    approved: t('reviewStatusApproved'),
    hidden: t('reviewStatusHidden'),
  };

  if (existingReview && existingReview.status !== 'draft') {
    return (
      <div className="bg-card border border-border rounded-xl p-5 card-shadow">
        <p className="text-sm font-medium text-foreground mb-1 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-accent" />
          {t('reviewSectionTitle')}
        </p>
        <StatusMessage kind={save.isSuccess ? 'status' : 'text'} className="text-sm text-muted-foreground">{STATUS_LABELS[existingReview.status]}</StatusMessage>
        {existingReview.status === 'approved' && (
          <p className="text-xs text-success mt-1">{t('reviewApprovedMsg')}</p>
        )}
      </div>
    );
  }

  if (!open) {
    return (
      <div className="bg-card border border-border rounded-xl p-5 card-shadow">
        <p className="text-sm font-medium text-foreground mb-2">{t('reviewInvite')}</p>
        <p className="text-xs text-muted-foreground mb-3">{t('reviewHint')}</p>
        <Button size="sm" variant="outline" onClick={() => {
          if (existingReview) {
            setDisplayName(existingReview.display_name);
            setDisplayTitle(existingReview.display_title ?? '');
            setRating(existingReview.rating ?? 0);
            setReviewText(existingReview.review_text);
          }
          setOpen(true);
        }}>
          <Star className="w-3.5 h-3.5 mr-1.5" />
          {existingReview ? t('reviewEdit') : t('reviewLeave')}
        </Button>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border rounded-xl p-5 card-shadow space-y-4">
      <p className="text-sm font-semibold text-foreground">{t('reviewSectionTitle')}</p>

      {/* Stars */}
      <StarRatingInput value={rating} onChange={setRating} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="app-course-review-display-name" className="text-xs">{t('reviewDisplayName')}</Label>
          <Input id="app-course-review-display-name" value={displayName} onChange={e => setDisplayName(e.target.value)} className="h-8 text-sm" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="app-course-review-display-title" className="text-xs">{t('reviewDisplayTitle')}</Label>
          <Input id="app-course-review-display-title" value={displayTitle} onChange={e => setDisplayTitle(e.target.value)} placeholder={t('reviewDisplayTitlePlaceholder')} className="h-8 text-sm" />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="app-course-review-text" className="text-xs">{t('reviewText')}</Label>
        <Textarea
          id="app-course-review-text"
          value={reviewText}
          onChange={e => setReviewText(e.target.value)}
          placeholder={t('reviewTextPlaceholder')}
          rows={4}
          maxLength={1000}
          className="text-sm resize-none"
        />
        <p className="text-xs text-muted-foreground text-right">{reviewText.length}/1000</p>
      </div>

      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!reviewText.trim() || save.isPending}
          onClick={() => save.mutate('pending')}
        >
          {save.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
          {t('reviewSubmit')}
        </Button>
        <Button size="sm" variant="ghost" disabled={!reviewText.trim() || save.isPending} onClick={() => save.mutate('draft')}>
          {t('reviewSaveDraft')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t('reviewCancel')}</Button>
      </div>
      {save.isSuccess && lastSavedStatus === 'pending' && <StatusMessage kind="status" className="text-xs text-success">{t('reviewSaved')}</StatusMessage>}
      {save.isSuccess && lastSavedStatus === 'draft' && <StatusMessage kind="status" className="text-xs text-muted-foreground">{t('reviewSavedDraft')}</StatusMessage>}
      {saveError && <StatusMessage kind="error" className="text-xs">{saveError}</StatusMessage>}
    </div>
  );
}

// ─── Course page ────────────────────────────────────────────────────────────────
function CourseOverviewContent() {
  const { slug } = useParams();
  const { user, isAdmin, isInstructor } = useAuth();
  const { t } = useTranslation('appkurs');
  const { language } = useLanguage();
  const textLang = useTextLang();

  const { data: course, isLoading } = useQuery({
    queryKey: ['app-course', slug, user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data: courseData, error } = await supabase
        .from('courses')
        .select('id, title, slug, course_goal_enabled, language')
        .eq('slug', slug!)
        .single();
      if (error) throw error;

      // Course staff (admin, or an active instructor on this course) see everything without enrolling,
      // the same rule as `lesson.isStaff` in AppLesson.
      const isStaff = isAdmin
        || (isInstructor && !!(await supabase.rpc('owns_course', { p_course: courseData.id })).data);

      const { data: modules } = await supabase
        .from('modules')
        .select('id, title, position, available_after_days, available_from, goals_enabled')
        .eq('course_id', courseData.id)
        .order('position');

      const { data: progressRows } = await supabase
        .from('lesson_progress')
        .select('lesson_id')
        .eq('user_id', user!.id);
      const completedIds = new Set((progressRows ?? []).map(p => p.lesson_id));

      const { data: enrollmentRow } = await supabase
        .from('enrollments')
        .select('enrolled_at, cohort_id, purchase_type, cohorts(start_date, drip_base, name, self_paced)')
        .eq('user_id', user!.id)
        .eq('course_id', courseData.id)
        .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES])
        .maybeSingle();

      const enrolledAt = enrollmentRow?.enrolled_at ?? null;
      const cohort = enrollmentRow?.cohorts ?? null;
      const cohortStartDate: string | null = cohort?.start_date ?? null;
      const dripBase = cohortDripBase(cohort);
      const cohortId: string | null = enrollmentRow?.cohort_id ?? null;
      const hasBundleAccess = enrollmentRow?.purchase_type === 'bundle';

      const modulesWithLessons = await Promise.all(
        (modules ?? []).map(async (mod) => {
          const { data: lessons } = await supabase
            .from('lessons')
            .select('id, title, video_url, position, content_type')
            .eq('module_id', mod.id)
            .order('position');
          const avail = getModuleAvailability(mod, enrolledAt, cohortStartDate, dripBase);
          const visibleLessons = (lessons ?? []).filter(
            l => isStaff || l.content_type !== 'coaching' || hasBundleAccess
          );
          return {
            ...mod,
            available: isStaff || avail.available,
            // The participant's unlock state, even when admin is viewing (admin sees everything as available)
            unlocked: avail.available,
            availableAt: avail.availableAt,
            lessons: visibleLessons.map(l => ({ ...l, completed: completedIds.has(l.id) })),
          };
        })
      );

      return { ...courseData, modules: modulesWithLessons, cohortId, cohortName: cohort?.name ?? null, cohortSelfPaced: !!cohort?.self_paced, isEnrolled: !!enrollmentRow, isStaff };
    },
  });

  const { data: userGoals = [] } = useQuery({
    queryKey: ['course-goals', course?.id, user?.id],
    enabled: !!course && !!user && !course.isStaff,
    queryFn: async () => {
      const { data } = await supabase
        .from('goals')
        .select('id, module_id, goal_text, reflection_text, status, reflected_at')
        .eq('user_id', user!.id)
        .eq('course_id', course!.id);
      return (data ?? []) as GoalRow[];
    },
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('myCourses')} />
        <Navbar />
        <main className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-muted-foreground" /></main>
      </div>
    );
  }

  if (!course) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('myCourses')} />
        <Navbar />
        <main className="container mx-auto px-4 py-16 text-center text-muted-foreground">{t('courseNotFound')}</main>
      </div>
    );
  }

  // Block access if the user has no valid enrolment (e.g. after a refund)
  if (!course.isStaff && !course.isEnrolled) {
    return <Navigate to={route('courses', language, course.slug)} replace />;
  }

  const availableLessons = course.modules.filter(m => m.available).flatMap(m => m.lessons);
  const lockedModules = course.modules.filter(m => !m.unlocked);
  const hasLockedModules = lockedModules.length > 0;
  const completedCount = availableLessons.filter(l => l.completed).length;
  const progressPct = availableLessons.length === 0 ? 0 : Math.round((completedCount / availableLessons.length) * 100);
  const nextLesson = availableLessons.find(l => !l.completed);
  const courseCompleted = progressPct === 100 && !hasLockedModules;
  // Caught up: everything unlocked is done but more modules are dripped later
  const caughtUp = progressPct === 100 && availableLessons.length > 0 && hasLockedModules;
  const nextUnlockAt = lockedModules
    .map(m => m.availableAt)
    .filter((d): d is Date => d != null)
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const courseLang = textLang.of(course.language);
  const daysToUnlock = nextUnlockAt ? Math.ceil((nextUnlockAt.getTime() - Date.now()) / 86_400_000) : null;

  // Build a lookup table: module_id → GoalRow (null key = course goal)
  const goalByModuleId: Record<string, GoalRow> = {};
  userGoals.forEach(g => { goalByModuleId[g.module_id ?? '__course__'] = g; });

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={course.title} />
      <Navbar />

      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <Link to="/app" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6 transition-colors">
          <ArrowLeft className="w-4 h-4" />
          {t('myCourses')}
        </Link>

        <div className="bg-card border border-border rounded-xl p-4 sm:p-6 card-shadow mb-6">
          <div className="flex items-start justify-between gap-3 mb-2">
            <h1 lang={courseLang} className="font-display text-2xl font-bold text-foreground min-w-0 break-words hyphens-auto">{course.title}</h1>
            {(course.cohortName || course.cohortSelfPaced) && (
              <Badge variant="secondary" className="text-xs shrink-0">{cohortDisplayName({ name: course.cohortName, self_paced: course.cohortSelfPaced }, t('selfPaced'))}</Badge>
            )}
          </div>

          <div className="flex items-center gap-4 text-sm text-muted-foreground mb-4">
            <span>{t('lessonsCount', { completed: completedCount, total: availableLessons.length })} {t('lessonsCompleted')}</span>
            <span>{progressPct}%</span>
          </div>

          <div className="h-2 bg-muted rounded-full overflow-hidden mb-4">
            <div className="h-full bg-accent rounded-full transition-all duration-500" style={{ width: `${progressPct}%` }} />
          </div>

          {nextLesson && (
            <Button asChild size="lg" className="w-full sm:w-auto">
              <Link to={`/app/lektion/${nextLesson.id}`}>
                {completedCount === 0 ? (
                  <><Play className="w-4 h-4 mr-2" />{t('startCourse')}</>
                ) : (
                  <>{t('continueCourse')}<ArrowRight className="w-4 h-4 ml-2" /></>
                )}
              </Link>
            </Button>
          )}
          {caughtUp && (
            <div className="flex items-start gap-2.5 rounded-lg bg-accent/10 px-4 py-3">
              <CalendarClock className="w-4 h-4 text-accent mt-0.5 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{t('caughtUpTitle')}</p>
                <p className="text-sm text-muted-foreground">
                  {nextUnlockAt
                    ? t('nextModuleOpens', {
                        date: formatDate(nextUnlockAt, language),
                        relative: daysToUnlock != null && daysToUnlock > 0 ? t('inDays', { count: daysToUnlock }) : t('today'),
                      })
                    : t('nextModuleSoon')}
                </p>
              </div>
            </div>
          )}
          {courseCompleted && (
            <Badge className="bg-success text-success-foreground border-0">
              <CheckCircle className="w-3.5 h-3.5 mr-1" />
              {t('courseCompleted')}
            </Badge>
          )}
          {course.isEnrolled && <CourseCertificate courseId={course.id} userId={user!.id} />}
        </div>

        {/* Course goal — shown if enabled and the participant is not admin */}
        {course.course_goal_enabled && !course.isStaff && (
          <div className="mb-2">
            <GoalCard
              goal={goalByModuleId['__course__'] ?? null}
              moduleId={null}
              courseId={course.id}
              userId={user!.id}
              isComplete={courseCompleted}
              isModuleLevel={false}
            />
          </div>
        )}

        <div className="space-y-4">
          {course.modules.map((mod) => (
            <div key={mod.id} className={`border border-border rounded-xl overflow-hidden ${mod.available ? 'bg-card card-shadow' : 'bg-card/60'}`}>
              <div className="px-4 sm:px-5 py-4 border-b border-border bg-muted/30 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider mb-0.5">
                    {t('module')} {mod.position + 1}
                  </p>
                  <h2 lang={courseLang} className={`font-display font-semibold break-words hyphens-auto ${mod.available ? 'text-foreground' : 'text-muted-foreground'}`}>{mod.title}</h2>
                  {!mod.available && mod.availableAt && (
                    <p className="text-xs font-semibold text-muted-foreground mt-0.5">
                      {t('unlocksAt', { date: formatDate(mod.availableAt, language) })}
                    </p>
                  )}
                </div>
                {!mod.available && (
                  <span className="flex-shrink-0">
                    <Lock className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                    <span className="sr-only">{t('locked')}</span>
                  </span>
                )}
              </div>
              {/* Module goal — shown if enabled, the module is available and the participant is not admin */}
              {mod.goals_enabled && mod.available && !course.isStaff && (
                <GoalCard
                  goal={goalByModuleId[mod.id] ?? null}
                  moduleId={mod.id}
                  courseId={course.id}
                  userId={user!.id}
                  isComplete={mod.lessons.length > 0 && mod.lessons.every(l => l.completed)}
                  isModuleLevel={true}
                />
              )}

              <ul className="divide-y divide-border">
                {mod.lessons.map((lesson) => (
                  <li key={lesson.id}>
                    {mod.available ? (
                      <Link
                        to={`/app/lektion/${lesson.id}`}
                        className="flex items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4 hover:bg-muted/40 transition-colors group"
                      >
                        {lesson.completed ? (
                          <CheckCircle className="w-5 h-5 text-success flex-shrink-0" />
                        ) : (
                          <Circle className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                        )}
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          {lesson.video_url ? (
                            <Play className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                          )}
                          <span className="text-sm font-medium text-foreground truncate" lang={courseLang}>{lesson.title}</span>
                          <span className="sr-only">, {t(lesson.completed ? 'lessonDone' : 'lessonNotDone')}</span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-accent transition-colors flex-shrink-0" />
                      </Link>
                    ) : (
                      <div className="flex items-center gap-3 sm:gap-4 px-4 sm:px-5 py-4 cursor-default">
                        <Lock className="w-5 h-5 text-muted-foreground flex-shrink-0" />
                        <span className="text-sm text-muted-foreground truncate" lang={courseLang}>{lesson.title}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {courseCompleted && !course.isStaff && (
          <div className="mt-6">
            <ReviewForm
              courseId={course.id}
              cohortId={course.cohortId}
              userName={null}
            />
          </div>
        )}
      </main>
    </div>
  );
}

export default function AppCourse() {
  return (
    <ProtectedRoute>
      <CourseOverviewContent />
    </ProtectedRoute>
  );
}
