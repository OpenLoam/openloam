import '@/i18n/adminTexts';
import React, { Suspense, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { resolveStartTab } from '@/modules/adminStartTab';
import { StarRating, StarRatingInput } from '@/components/StarRating';
import { useSearchParams } from 'react-router-dom';
import { SiteLockControl } from '@/components/admin/SiteLockControl';
import { SetupGuideLauncher } from '@/components/admin/SetupGuide';
import { statementTotals, type StatementStat } from '@/lib/instructorBilling';
import type { Course } from '@/components/admin/types';
import type { TablesInsert } from '@/integrations/supabase/types';
import { useModules } from '@/hooks/useModules';
import { isAdminTabVisible } from '@/modules/registry';
import { useAuth } from '@/hooks/useAuth';
import { confirmLeave } from '@/lib/leaveGuard';
import { useUnsavedForm, useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { EnrollmentActionDialog, type EnrollmentTarget } from '@/components/admin/EnrollmentActionDialog';
import { enrollmentAction, setEnrollmentRemoved } from '@/lib/enrollmentRemoval';
import { removeInstructorPhotos } from '@/lib/instructorPages';
import { useMyCourseIds, fetchUserNames } from '@/lib/instructorScope';
import { useAdminUrlTab } from '@/hooks/useAdminUrlTab';
import { useTeamMode } from '@/hooks/useTeamMode';
import { useInstructorPagesTabVisible } from '@/hooks/useInstructorPagesTabVisible';
import { useFeesTabVisible } from '@/hooks/useFeesTabVisible';
import { useInstructors, useSetInstructor } from '@/hooks/useInstructors';
import { courseOptionLabel, instructorNamesForCourse } from '@/components/admin/courses/instructorFilter';
import { toast } from 'sonner';
import { Navbar } from '@/components/Navbar';
import { ProtectedRoute } from '@/components/ProtectedRoute';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BookOpen, Plus, Edit, Trash2, EyeOff, ChevronDown, ChevronRight, Settings, Users, Check, Loader2, Copy, MessageSquare, SlidersHorizontal, Lock, Images, LayoutTemplate, FileDown, Mail, Send as SendIcon, Clock, Star, ThumbsUp, CalendarDays, RefreshCw, Target, CreditCard, TrendingUp, Briefcase, FileText, CheckCircle2, Circle, X, UserPlus, AlertCircle, Tag, DollarSign, ShoppingCart, Megaphone, Palette, UserMinus, Undo2, Receipt, UserRound, Plug } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { AdminHelp } from '@/components/admin/AdminHelp';
import { localeFor } from '@/lib/formatDate';
import { downloadCsv, slugForFile } from '@/lib/csv';
import { fromInvoiceOrders, KIND_COLUMN } from '@/lib/invoiceOrdersDb';
import { paidInvoiceRevenue, unpaidInvoiceSummary, type PaidInvoiceStat, type UnpaidInvoiceStat } from '@/lib/invoiceAdmin';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { RETENTION } from '@/lib/privacyPolicy';
import { PartLoading } from '@/components/PageLoading';
import { lazyPart } from '@/lib/lazyPage';
import { fetchMeetingLinks } from '@/lib/meetingLinks';
import { COURSE_COLUMNS } from '@/lib/publicColumns';
import { PageTitle } from '@/components/PageTitle';

// Each tab is fetched when it is opened.
const ServicesTab = lazyPart(() => import('@/components/admin/ServicesTab').then((m) => ({ default: m.ServicesTab })));
const DesignSettings = lazyPart(() => import('@/components/admin/DesignSettings').then((m) => ({ default: m.DesignSettings })));
const PagesTab = lazyPart(() => import('@/components/admin/pages/PagesTab').then((m) => ({ default: m.PagesTab })));
const BlogTab = lazyPart(() => import('@/components/admin/BlogTab').then((m) => ({ default: m.BlogTab })));
const EventsTab = lazyPart(() => import('@/components/admin/EventsTab').then((m) => ({ default: m.EventsTab })));
const CampaignsTab = lazyPart(() => import('@/components/admin/CampaignsTab').then((m) => ({ default: m.CampaignsTab })));
const SettingsTab = lazyPart(() => import('@/components/admin/SettingsTab').then((m) => ({ default: m.SettingsTab })));
const ConnectionsTab = lazyPart(() => import('@/components/admin/ConnectionsTab').then((m) => ({ default: m.ConnectionsTab })));
const PaymentsTab = lazyPart(() => import('@/components/admin/PaymentsTab').then((m) => ({ default: m.PaymentsTab })));
const InvoicesTab = lazyPart(() => import('@/components/admin/InvoicesTab').then((m) => ({ default: m.InvoicesTab })));
const InstructorPagesTab = lazyPart(() => import('@/components/admin/instructorPages/InstructorPagesTab').then((m) => ({ default: m.InstructorPagesTab })));
const InstructorFeesTab = lazyPart(() => import('@/components/admin/fees/InstructorFeesTab').then((m) => ({ default: m.InstructorFeesTab })));
const CouponsTab = lazyPart(() => import('@/components/admin/CouponsTab').then((m) => ({ default: m.CouponsTab })));
const CoursesTab = lazyPart(() => import('@/components/admin/CoursesTab').then((m) => ({ default: m.CoursesTab })));
const EmailTab = lazyPart(() => import('@/components/admin/email/EmailTab').then((m) => ({ default: m.EmailTab })));
const InstructorParticipants = lazyPart(() => import('@/components/admin/InstructorParticipants').then((m) => ({ default: m.InstructorParticipants })));
const ParticipantTable = lazyPart(() => import('@/components/admin/participants/ParticipantTable').then((m) => ({ default: m.ParticipantTable })));
const MediaLibrary = lazyPart(() => import('@/components/MediaLibrary').then((m) => ({ default: m.MediaLibrary })));


async function fetchAdminCourses(): Promise<Course[]> {
  const { data: courses, error } = await supabase
    .from('courses')
    .select(COURSE_COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw error;
  // Must not be left out quietly: the course dialog would then save an empty coaching link.
  const links = await fetchMeetingLinks('course');

  return Promise.all(
    (courses ?? []).map(async (course) => {
      const { data: modules } = await supabase
        .from('modules')
        .select('*')
        .eq('course_id', course.id)
        .order('position');

      const modulesWithCount = await Promise.all(
        (modules ?? []).map(async (mod) => {
          const { data: lessons } = await supabase
            .from('lessons')
            .select('id, is_free_preview')
            .eq('module_id', mod.id);
          return {
            ...mod,
            lesson_count: lessons?.length ?? 0,
            preview_count: (lessons ?? []).filter(l => l.is_free_preview).length,
          };
        })
      );

      const { count: enrollment_count } = await supabase
        .from('enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', course.id)
        .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]); // only free/paid count

      return { ...course, coaching_cal_url: links.get(course.id)?.url ?? '', modules: modulesWithCount, enrollment_count: enrollment_count ?? 0 };
    })
  );
}

// ─── Setup banner (shown on first installation) ────────────────────────────
const SETUP_CHECKS = [
  { key: 'site_name',      tab: 'installningar' as const },
  { key: 'owner_name',     tab: 'installningar' as const },
  { key: 'contact_email',  tab: 'installningar' as const },
  { key: 'site_url',       tab: 'installningar' as const },
  { key: 'owner_org_nr',   tab: 'installningar' as const },
  { key: 'owner_address',  tab: 'installningar' as const },
  { key: 'primary_color',  tab: 'design' as const },
];

function SetupBanner({ onGoToTab }: { onGoToTab: (tab: 'installningar' | 'design') => void }) {
  const { t } = useTranslation('admin');
  const [dismissed, setDismissed] = React.useState(false);
  const { data: settings } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: async () => {
      const { data } = await supabase.from('admin_settings').select('key, value');
      const map: Record<string, string> = {};
      (data ?? []).forEach(r => { map[r.key] = r.value; });
      return map;
    },
    staleTime: 60 * 1000,
  });

  if (!settings || dismissed) return null;

  const missing = SETUP_CHECKS.filter(c => !settings[c.key]?.trim());
  if (missing.length === 0) return null;

  const done = SETUP_CHECKS.length - missing.length;
  const pct  = Math.round((done / SETUP_CHECKS.length) * 100);

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 mb-6 relative">
      <button
        onClick={() => setDismissed(true)}
        className="absolute top-3 right-3 text-amber-800 hover:text-amber-900 transition-colors"
        aria-label={t('common.close')}
      >
        <X className="w-4 h-4" />
      </button>
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center shrink-0 mt-0.5">
          <Settings className="w-4 h-4 text-amber-600" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-semibold text-amber-900 mb-1">
            {t('setup.title', { done, total: SETUP_CHECKS.length })}
          </h3>
          <div className="w-full bg-amber-200 rounded-full h-1.5 mb-3">
            <div className="bg-amber-500 h-1.5 rounded-full transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 mb-4">
            {SETUP_CHECKS.map(c => {
              const filled = !!settings[c.key]?.trim();
              return (
                <span key={c.key} className={`text-xs flex items-center gap-1.5 ${filled ? 'text-amber-800 line-through' : 'text-amber-900 font-medium'}`}>
                  {filled
                    ? <CheckCircle2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    : <Circle      className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  }
                  {t(`setup.checks.${c.key}`)}
                </span>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            {(['installningar', 'design'] as const).filter((tab) => missing.some((c) => c.tab === tab)).map((tab) => (
              <button
                key={tab}
                onClick={() => onGoToTab(tab)}
                className="text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 transition-colors px-3 py-1.5 rounded-lg"
              >
                {t(tab === 'design' ? 'setup.goToDesign' : 'setup.goToSettings')}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AdminContent() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'kurser' | 'deltagare' | 'reflektioner' | 'omdomen' | 'media' | 'epost' | 'installningar' | 'connections' | 'design' | 'startsida' | 'betalningar' | 'fakturor' | 'kuponger' | 'tjanster' | 'blogg' | 'traffar' | 'kampanjer' | 'sidor' | 'avgifter' | 'utbildarsida'>('kurser');
  const [searchParams] = useSearchParams();
  const editPostId = searchParams.get('edit') ?? undefined;
  useEffect(() => {
    if (editPostId) setActiveTab('blogg');
  }, [editPostId]);
  const { enabled: enabledModules, settings: moduleSettings, isLoaded: modulesLoaded } = useModules();
  const { isAdmin } = useAuth();
  // Team mode: the instructor controls are only visible to admin when team mode is on.
  const { enabled: teamMode } = useTeamMode();
  const showInstructorControls = isAdmin && teamMode;
  // Fees: the module's switch is instructor_billing.enabled, not the `modules` JSON.
  const showFeesTab = useFeesTabVisible(searchParams);
  const showInstructorPagesTab = useInstructorPagesTabVisible();
  const tabVisible = useCallback(
    (tab: string) => isAdminTabVisible(enabledModules, tab, { isAdmin }, { instructorFees: showFeesTab })
      && (tab !== 'utbildarsida' || showInstructorPagesTab),
    [enabledModules, isAdmin, showFeesTab, showInstructorPagesTab],
  );
  const { data: instructorData } = useInstructors(showInstructorControls);
  const instructorIds = useMemo(() => new Set((instructorData?.instructors ?? []).map(p => p.id)), [instructorData]);
  const setInstructor = useSetInstructor();
  const [togglingInstructor, setTogglingInstructor] = useState<string | null>(null);
  const toggleInstructor = async (userId: string, value: boolean) => {
    setTogglingInstructor(userId);
    try {
      await setInstructor(userId, value);
      toast.success(value ? t('instructor.granted') : t('instructor.revokedOne'));
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: (e as Error).message }));
    } finally {
      setTogglingInstructor(null);
    }
  };
  // A tab that belongs to a disabled module, or that the role cannot see ⇒ go to a tab that is visible
  // (admin: Settings, instructor: Courses).
  useEffect(() => {
    if (!tabVisible(activeTab)) setActiveTab(isAdmin ? 'installningar' : 'kurser');
  }, [tabVisible, activeTab, isAdmin]);
  // Every choice of tab: the forms of the old one are taken away.
  const selectTab = (tab: typeof activeTab) => { if (tab !== activeTab) confirmLeave(() => setActiveTab(tab)); };
  // ?tab=… (the returns from Stripe) selects the tab once it is visible.
  const tabParam = searchParams.get('tab');
  useAdminUrlTab(searchParams, tabVisible, setActiveTab);
  // Start view chosen under Settings → Modules: applied once, when the module settings have loaded,
  // and not when the URL already asks for a tab (?tab=…, ?edit=…).
  const startTabApplied = useRef(false);
  useEffect(() => {
    if (startTabApplied.current || !modulesLoaded) return;
    startTabApplied.current = true;
    if (tabParam || editPostId) return;
    setActiveTab(resolveStartTab(moduleSettings.defaultAdminTab, tabVisible, isAdmin) as typeof activeTab);
  }, [modulesLoaded, moduleSettings.defaultAdminTab, tabParam, editPostId, tabVisible, isAdmin]);

  const { data: allCourses = [], isLoading: coursesLoading } = useQuery({
    queryKey: ['admin-courses'],
    queryFn: fetchAdminCourses,
  });
  // The instructor only sees courses they are linked to (RLS also lets published
  // courses through to everyone, so the list is filtered here). Admin sees everything.
  const { data: myCourseIds, isLoading: idsLoading } = useMyCourseIds(!isAdmin);
  const courses = useMemo(
    () => (isAdmin ? allCourses : allCourses.filter((c) => myCourseIds?.includes(c.id))),
    [isAdmin, allCourses, myCourseIds],
  );
  const isLoading = coursesLoading || (!isAdmin && idsLoading);

  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const [userMode, setUserMode] = useState<'all' | 'course' | 'service' | 'event'>('all');
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedEventTypeFilter, setSelectedEventTypeFilter] = useState<string>('all');
  const [userSort, setUserSort] = useState<'newest' | 'oldest' | 'active'>('newest');
  const [userSearch, setUserSearch] = useState('');

  const copyEmail = (email: string) => {
    navigator.clipboard.writeText(email);
    setCopiedEmail(email);
    setTimeout(() => setCopiedEmail(null), 2000);
  };

  const [userToDelete, setUserToDelete] = useState<{ id: string; name: string | null; email: string | null } | null>(null);

  const deleteUser = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.rpc('delete_user', { target_user_id: userId });
      if (error) throw new Error(error.message);
      await removeInstructorPhotos(userId); // the page itself is deleted with the account
    },
    onSuccess: () => {
      setUserToDelete(null);
      // All lists where the user can appear: All users, course, service and event modes,
      // progress and the overview. Otherwise they stay until the page is reloaded.
      for (const key of ['admin-users', 'admin-enrollments', 'admin-user-courses', 'admin-courses',
        'admin-service-users', 'admin-event-signup-users', 'course-participants', 'admin-dash']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  // Soft removal/restoration of participants in course mode
  const [enrollmentTarget, setEnrollmentTarget] = useState<EnrollmentTarget | null>(null);
  const [showRemoved, setShowRemoved] = useState(true);
  const changeEnrollment = useMutation({
    mutationFn: (tg: EnrollmentTarget) => setEnrollmentRemoved(tg.action, tg.courseId, tg.userId),
    onSuccess: (_d, tg) => {
      setEnrollmentTarget(null);
      toast.success(tg.action === 'remove' ? t('enrollment.removedToast') : t('enrollment.restoredToast'));
      queryClient.invalidateQueries({ queryKey: ['admin-enrollments'] });
      queryClient.invalidateQueries({ queryKey: ['admin-courses'] });
      queryClient.invalidateQueries({ queryKey: ['admin-user-courses'] });
      queryClient.invalidateQueries({ queryKey: ['course-participants'] });
    },
  });

  // Active seat reservations. The column is not in the generated types yet ⇒ read via select('*').
  const fetchReservations = async (ids: string[]): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    if (!ids.length) return map;
    const { data } = await supabase.from('enrollments').select('*').in('id', ids).eq('payment_status', 'pending');
    for (const r of data ?? []) {
      const until = (r as { seat_reserved_until?: string | null }).seat_reserved_until;
      if (until) map.set(r.id, until);
    }
    return map;
  };

  const { data: enrollments = [] } = useQuery({
    queryKey: ['admin-enrollments', 'all'],
    enabled: isAdmin && activeTab === 'deltagare' && userMode === 'course' && selectedCourseId === 'all',
    queryFn: async () => {
      // All courses
      if (selectedCourseId === 'all') {
        const { data: enrollData } = await supabase
          .from('enrollments')
          .select('id, enrolled_at, user_id, course_id, payment_status, courses(title)')
          .order('enrolled_at', { ascending: false });
        if (!enrollData?.length) return [];
        const userIds = [...new Set(enrollData.map(e => e.user_id))];
        const { data: profileData } = await supabase
          .from('profiles').select('id, email, name').in('id', userIds);
        const reserved = await fetchReservations(enrollData.filter(e => e.payment_status === 'pending').map(e => e.id));
        return enrollData.map(e => ({
          ...e,
          seat_reserved_until: reserved.get(e.id) ?? null,
          cohort_name: null as string | null,
          course_title: e.courses?.title ?? null as string | null,
          profile: profileData?.find(p => p.id === e.user_id) ?? null,
        }));
      }
      return [];
    },
  });

  // All users with last_sign_in_at, courses and services (via RPC)
  // Always loaded on the participants tab so last_sign_in_at exists as a lookup in all modes
  type AdminUser = {
    id: string; email: string; name: string | null; is_admin: boolean;
    created_at: string; last_sign_in_at: string | null;
    course_titles: string[]; service_titles: string[];
  };
  const { data: allUsers = [], isLoading: allUsersLoading } = useQuery({
    queryKey: ['admin-users'],
    enabled: isAdmin && activeTab === 'deltagare',
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_admin_users');
      if (error) throw error;
      return (data ?? []) as AdminUser[];
    },
  });

  // Service list for the filter dropdown
  const { data: adminServices = [] } = useQuery({
    queryKey: ['admin-services-filter'],
    enabled: isAdmin && (activeTab === 'deltagare' || activeTab === 'omdomen'),
    queryFn: async () => {
      const { data } = await supabase
        .from('services').select('id, title').order('sort_order');
      return data ?? [];
    },
  });

  // Events for the filter dropdown
  const { data: adminEvents = [] } = useQuery({
    queryKey: ['admin-events-filter'],
    enabled: isAdmin,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('events')
        .select('id, title, event_type, start_time')
        .order('start_time', { ascending: false });
      if (error) console.error('[adminEvents error]', error);
      return data ?? [];
    },
  });

  // Unique event titles (used as the "type" filter when "all events" is chosen)
  const adminEventTypes = adminEvents.map(e => ({ id: e.id, title: e.title }));

  // Event signups
  const { data: eventSignupUsers = [] } = useQuery({
    queryKey: ['admin-event-signup-users', selectedEventId, selectedEventTypeFilter],
    enabled: isAdmin && activeTab === 'deltagare' && userMode === 'event' && selectedEventId !== null,
    queryFn: async () => {
      let q = supabase
        .from('event_signups')
        .select('user_id, event_id, event_date, payment_status, amount_paid_cents, created_at')
        .order('event_date', { ascending: false });
      if (selectedEventId !== 'all') q = q.eq('event_id', selectedEventId!);
      else if (selectedEventTypeFilter !== 'all') q = q.eq('event_id', selectedEventTypeFilter);
      const { data: signupData } = await q;
      if (!signupData?.length) return [];
      const userIds = [...new Set(signupData.map(s => s.user_id))];
      const { data: profileData } = await supabase
        .from('profiles').select('id, email, name').in('id', userIds);
      return signupData.map(s => ({
        ...s,
        event_title: adminEvents.find(e => e.id === s.event_id)?.title ?? null,
        profile: profileData?.find(p => p.id === s.user_id) ?? null,
      }));
    },
  });

  const sortedEventUsers = [...eventSignupUsers].sort((a, b) => {
    if (userSort === 'newest') return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    if (userSort === 'oldest') return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    const aLogin = getLastSignIn(a.user_id) ?? '';
    const bLogin = getLastSignIn(b.user_id) ?? '';
    return bLogin.localeCompare(aLogin);
  });

  // Buyers of a specific service (or all services)
  const { data: servicePurchaseUsers = [] } = useQuery({
    queryKey: ['admin-service-users', selectedServiceId],
    enabled: isAdmin && activeTab === 'deltagare' && userMode === 'service' && selectedServiceId !== null,
    queryFn: async () => {
      let q = supabase
        .from('service_purchases')
        .select('user_id, paid_at, amount_paid_cents, currency_paid, service_id, services(title)')
        .in('payment_status', ['paid', 'invoiced'] as string[])
        // Pseudonymised purchases (account deleted, user_id NULL) are not participants.
        .not('user_id', 'is', null)
        .order('created_at', { ascending: false });
      if (selectedServiceId !== 'all') q = q.eq('service_id', selectedServiceId!);
      const { data: purchaseData } = await q;
      if (!purchaseData?.length) return [];
      const userIds = [...new Set(purchaseData.map(p => p.user_id))];
      const { data: profileData } = await supabase
        .from('profiles').select('id, email, name').in('id', userIds);
      return purchaseData.map(p => ({
        ...p,
        service_title: p.services?.title ?? null as string | null,
        profile: profileData?.find(pr => pr.id === p.user_id) ?? null,
      }));
    },
  });

  // ── CSV-export ──────────────────────────────────────────────────────────────
  const exportCsv = () => {
    const today = new Date().toISOString().slice(0, 10);

    let rows: string[][];
    let filename: string;

    if (userMode === 'all') {
      filename = `anvandare-alla-${today}.csv`;
      const sorted = sortedUsers;
      rows = [
        [t('csv.name'), t('csv.email'), t('csv.admin'), t('csv.registered'), t('csv.lastSignIn'), t('csv.courses'), t('csv.services')],
        ...sorted.map(u => [
          u.name ?? '',
          u.email ?? '',
          u.is_admin ? t('common.yes') : '',
          new Date(u.created_at).toLocaleDateString('sv-SE'),
          u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleDateString('sv-SE') : '',
          (u.course_titles ?? []).join(' | '),
          (u.service_titles ?? []).join(' | '),
        ]),
      ];
    } else if (userMode === 'service') {
      const svcTitle = adminServices.find(s => s.id === selectedServiceId)?.title ?? selectedServiceId ?? '';
      filename = `tjanst-${slugForFile(svcTitle)}-${today}.csv`;
      rows = [
        [t('csv.name'), t('csv.email'), t('csv.paid'), t('csv.date')],
        ...servicePurchaseUsers.map(p => [
          p.profile?.name ?? '',
          p.profile?.email ?? '',
          p.amount_paid_cents == null ? '' : p.amount_paid_cents === 0 ? t('csv.freeCoupon') : `${(p.amount_paid_cents / 100).toFixed(2)} ${p.currency_paid ?? 'SEK'}`,
          p.paid_at ? new Date(p.paid_at).toLocaleDateString('sv-SE') : '',
        ]),
      ];
    } else if (userMode === 'event') {
      const eventTitle = selectedEventId === 'all'
        ? (selectedEventTypeFilter !== 'all' ? adminEvents.find(e => e.id === selectedEventTypeFilter)?.title ?? 'traffar' : 'alla-traffar')
        : (adminEvents.find(e => e.id === selectedEventId)?.title ?? 'traff');
      filename = `traff-${slugForFile(eventTitle)}-${today}.csv`;
      rows = [
        [t('csv.name'), t('csv.email'), ...(selectedEventId === 'all' ? [t('csv.event')] : []), t('csv.date'), t('csv.payment'), t('csv.amount'), t('csv.signedUp'), t('csv.lastSignIn')],
        ...sortedEventUsers.map(s => {
          const lastSignIn = getLastSignIn(s.user_id);
          return [
            s.profile?.name ?? '',
            s.profile?.email ?? '',
            ...(selectedEventId === 'all' ? [s.event_title ?? ''] : []),
            s.event_date ? new Date(s.event_date).toLocaleDateString('sv-SE') : '',
            s.payment_status === 'paid' ? t('csv.statusPaid') : s.payment_status === 'pending' ? t('csv.statusPending') : s.payment_status ?? '',
            s.amount_paid_cents === 0 ? t('common.free') : s.amount_paid_cents ? t('common.amountKr', { amount: (s.amount_paid_cents / 100).toFixed(2) }) : '',
            s.created_at ? new Date(s.created_at).toLocaleDateString('sv-SE') : '',
            lastSignIn ? new Date(lastSignIn).toLocaleDateString('sv-SE') : '',
          ];
        }),
      ];
    } else {
      filename = `kurs-alla-${today}.csv`;
      rows = [
        [t('csv.name'), t('csv.email'), t('users.modeCourse'), t('participants.status'), t('csv.signedUp')],
        ...enrollments.map(e => [
          e.profile?.name ?? '',
          e.profile?.email ?? '',
          e.course_title ?? '',
          t(`instructor.status.${e.payment_status}`, { defaultValue: e.payment_status }),
          new Date(e.enrolled_at).toLocaleDateString('sv-SE'),
        ]),
      ];
    }

    downloadCsv(filename, rows);
  };

  // Helper: fetch last_sign_in_at for a user_id via the allUsers cache
  const getLastSignIn = (userId: string) =>
    allUsers.find(u => u.id === userId)?.last_sign_in_at ?? null;

  // Sorting + search for the "all users" view
  const sortedUsers = (() => {
    let list = [...allUsers];
    const q = userSearch.trim().toLowerCase();
    if (q) list = list.filter(u =>
      (u.name ?? '').toLowerCase().includes(q) || (u.email ?? '').toLowerCase().includes(q)
    );
    if (userSort === 'newest') list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    else if (userSort === 'oldest') list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    else list.sort((a, b) => {
      const ta = a.last_sign_in_at ? new Date(a.last_sign_in_at).getTime() : 0;
      const tb = b.last_sign_in_at ? new Date(b.last_sign_in_at).getTime() : 0;
      return tb - ta;
    });
    return list;
  })();

  // Sorting for course mode
  const sortedEnrollments = (() => {
    const list = enrollments.filter(e => showRemoved || e.payment_status !== 'removed');
    if (userSort === 'oldest') list.sort((a, b) => new Date(a.enrolled_at).getTime() - new Date(b.enrolled_at).getTime());
    else if (userSort === 'active') list.sort((a, b) => {
      const ta = getLastSignIn(a.user_id); const tb = getLastSignIn(b.user_id);
      return (tb ? new Date(tb).getTime() : 0) - (ta ? new Date(ta).getTime() : 0);
    });
    else list.sort((a, b) => new Date(b.enrolled_at).getTime() - new Date(a.enrolled_at).getTime()); // newest
    return list;
  })();

  // Sorting for service mode
  const sortedServiceUsers = (() => {
    const list = [...servicePurchaseUsers];
    if (userSort === 'oldest') list.sort((a, b) => new Date(a.paid_at ?? 0).getTime() - new Date(b.paid_at ?? 0).getTime());
    else if (userSort === 'active') list.sort((a, b) => {
      const ta = getLastSignIn(a.user_id); const tb = getLastSignIn(b.user_id);
      return (tb ? new Date(tb).getTime() : 0) - (ta ? new Date(ta).getTime() : 0);
    });
    else list.sort((a, b) => new Date(b.paid_at ?? 0).getTime() - new Date(a.paid_at ?? 0).getTime()); // newest
    return list;
  })();

  const totalEnrollments = courses.reduce((sum, c) => sum + c.enrollment_count, 0);

  // ── Lightweight dashboard statistics ──────────────────────────────────
  const { data: dash } = useQuery({
    queryKey: ['admin-dash'],
    enabled: isAdmin,
    queryFn: async () => {
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();

      const [
        usersRes, usersMonthRes,
        pendingReviewsRes, approvedReviewsRes,
        reflectionsRes, reflectionsWeekRes,
        paymentsMonthRes, paymentsAllRes,
        servicesRes, eventsUpRes,
        eventSignupsMonthRes, enrollmentsMonthRes,
        blogPubRes, blogDraftRes, couponsActiveRes,
        invoicePaidRes, invoiceUnpaidRes,
      ] = await Promise.all([
        supabase.from('profiles').select('*', { count: 'exact', head: true }),
        supabase.from('profiles').select('*', { count: 'exact', head: true }).gte('created_at', monthStart),
        supabase.from('reviews').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('reviews').select('rating').eq('status', 'approved'),
        supabase.from('reflections').select('*', { count: 'exact', head: true }),
        supabase.from('reflections').select('*', { count: 'exact', head: true }).gte('created_at', weekAgo),
        supabase.from('payments').select('amount_cents').in('status', ['completed', 'paid']).gte('completed_at', monthStart),
        supabase.from('payments').select('amount_cents').in('status', ['completed', 'paid']),
        supabase.from('services').select('id', { count: 'exact', head: true }).eq('is_published', true),
        supabase.from('events').select('id', { count: 'exact', head: true }).eq('is_published', true).gte('start_time', now.toISOString()),
        supabase.from('event_signups').select('*', { count: 'exact', head: true }).gte('created_at', monthStart),
        supabase.from('enrollments').select('*', { count: 'exact', head: true }).gte('enrolled_at', monthStart).in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]),
        supabase.from('blog_posts').select('*', { count: 'exact', head: true }).eq('is_published', true),
        supabase.from('blog_posts').select('*', { count: 'exact', head: true }).eq('is_published', false),
        supabase.from('coupons').select('*', { count: 'exact', head: true }).eq('is_active', true),
        // Invoice purchases (services and courses): paid ones count as revenue, unpaid ones are shown separately. Creates no row in payments.
        // The invoice_orders view merges service and course invoices.
        // Instructor fees are not sales: separate row below.
        fromInvoiceOrders().select('amount_paid_cents, paid_at').eq('payment_status', 'paid').neq(KIND_COLUMN, 'instructor_fee'),
        fromInvoiceOrders().select('net_amount_cents, tax_amount_cents').eq('payment_status', 'invoiced').neq(KIND_COLUMN, 'instructor_fee'),
      ]);
      // The table does not exist before the migration ⇒ no fees.
      const { data: statementRows } = await supabase.from('instructor_statements')
        .select('status, net_amount_cents, tax_amount_cents, amount_paid_cents');
      const fees = statementTotals((statementRows ?? []) as StatementStat[]);
      const invoicePaid = paidInvoiceRevenue((invoicePaidRes.data ?? []) as unknown as PaidInvoiceStat[], monthStart);
      const invoiceUnpaid = unpaidInvoiceSummary((invoiceUnpaidRes.data ?? []) as unknown as UnpaidInvoiceStat[]);

      const ratings = approvedReviewsRes.data || [];
      const avgRating = ratings.length > 0
        ? (ratings.reduce((s, r) => s + (r.rating || 0), 0) / ratings.length).toFixed(1)
        : '–';
      const sumCents = (rows: { amount_cents: number }[] | null) =>
        (rows || []).reduce((s, r) => s + (r.amount_cents || 0), 0);

      return {
        usersTotal:          usersRes.count ?? 0,
        usersThisMonth:      usersMonthRes.count ?? 0,
        pendingReviews:      pendingReviewsRes.count ?? 0,
        approvedReviews:     ratings.length,
        avgRating,
        reflectionsTotal:    reflectionsRes.count ?? 0,
        reflectionsThisWeek: reflectionsWeekRes.count ?? 0,
        revenueThisMonth:    sumCents(paymentsMonthRes.data) + invoicePaid.month,
        revenueAll:          sumCents(paymentsAllRes.data) + invoicePaid.all,
        purchasesThisMonth:  (paymentsMonthRes.data?.length ?? 0) + invoicePaid.monthCount,
        invoicedUnpaidCents: invoiceUnpaid.cents,
        invoicedUnpaidCount: invoiceUnpaid.count,
        feesPaidCents:       fees.paidCents,
        feesUnpaidCents:     fees.unpaidCents,
        feesUnpaidCount:     fees.unpaidCount,
        servicesPublished:   servicesRes.count ?? 0,
        eventsUpcoming:      eventsUpRes.count ?? 0,
        eventSignupsMonth:   eventSignupsMonthRes.count ?? 0,
        enrollmentsMonth:    enrollmentsMonthRes.count ?? 0,
        blogPublished:       blogPubRes.count ?? 0,
        blogDrafts:          blogDraftRes.count ?? 0,
        couponsActive:       couponsActiveRes.count ?? 0,
      };
    },
    staleTime: 60_000,
  });

  const fmtKr = useCallback(
    (cents: number) => t('common.amountKr', { amount: Math.round(cents / 100).toLocaleString(localeFor(language)) }),
    [language, t],
  );

  type StatCard = { label: string; value: string | number; icon: React.ElementType };

  const stats: StatCard[] = useMemo(() => {
    const d = dash;
    const map: Record<string, StatCard[]> = {
      tjanster: [
        { label: t('stats.servicesPublished'), value: d?.servicesPublished ?? '–', icon: Briefcase },
        { label: t('stats.purchasesMonth'),      value: d?.purchasesThisMonth ?? '–', icon: ShoppingCart },
        { label: t('stats.revenueMonth'),   value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
      ],
      traffar: [
        { label: t('stats.eventsUpcoming'),          value: d?.eventsUpcoming ?? '–', icon: CalendarDays },
        { label: t('stats.signupsMonth'),   value: d?.eventSignupsMonth ?? '–', icon: UserPlus },
        { label: t('stats.usersTotal'),          value: d?.usersTotal ?? '–', icon: Users },
      ],
      kurser: [
        { label: t('stats.courses'),               value: courses.length, icon: BookOpen },
        { label: t('stats.enrollmentsTotal'),    value: totalEnrollments, icon: Users },
        { label: t('stats.newThisMonth'),       value: d?.enrollmentsMonth ?? '–', icon: TrendingUp },
      ],
      reflektioner: [
        { label: t('stats.reflectionsTotal'),   value: d?.reflectionsTotal ?? '–', icon: MessageSquare },
        { label: t('stats.newThisWeek'),       value: d?.reflectionsThisWeek ?? '–', icon: Clock },
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
      ],
      omdomen: [
        { label: t('stats.pendingReview'),   value: d?.pendingReviews ?? '–', icon: AlertCircle },
        { label: t('stats.avgRating'),            value: d?.avgRating ?? '–', icon: Star },
        { label: t('stats.approvedReviews'),      value: d?.approvedReviews ?? '–', icon: CheckCircle2 },
      ],
      deltagare: [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.newThisMonth'),       value: d?.usersThisMonth ?? '–', icon: UserPlus },
        { label: t('stats.courseEnrollments'),       value: totalEnrollments, icon: BookOpen },
      ],
      blogg: [
        { label: t('stats.postsPublished'),    value: d?.blogPublished ?? '–', icon: FileText },
        { label: t('stats.drafts'),               value: d?.blogDrafts ?? '–', icon: Edit },
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
      ],
      betalningar: [
        { label: t('stats.revenueMonth'),    value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
        { label: t('stats.purchasesMonth'),       value: d?.purchasesThisMonth ?? '–', icon: ShoppingCart },
        { label: t('stats.revenueTotal'),       value: d ? fmtKr(d.revenueAll) : '–', icon: DollarSign },
        { label: t('stats.invoicedUnpaid'),     value: d ? `${fmtKr(d.invoicedUnpaidCents)} (${d.invoicedUnpaidCount})` : '–', icon: FileText },
      ],
      fakturor: [
        { label: t('stats.revenueMonth'),    value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
        { label: t('stats.purchasesMonth'),       value: d?.purchasesThisMonth ?? '–', icon: ShoppingCart },
        { label: t('stats.revenueTotal'),       value: d ? fmtKr(d.revenueAll) : '–', icon: DollarSign },
        { label: t('stats.invoicedUnpaid'),     value: d ? `${fmtKr(d.invoicedUnpaidCents)} (${d.invoicedUnpaidCount})` : '–', icon: FileText },
      ],
      avgifter: [
        { label: t('stats.feesPaid'),           value: d ? fmtKr(d.feesPaidCents) : '–', icon: DollarSign },
        { label: t('stats.feesUnpaid'),         value: d ? `${fmtKr(d.feesUnpaidCents)} (${d.feesUnpaidCount})` : '–', icon: Receipt },
        { label: t('stats.courses'),            value: courses.length, icon: BookOpen },
      ],
      kuponger: [
        { label: t('stats.couponsActive'),       value: d?.couponsActive ?? '–', icon: Tag },
        { label: t('stats.purchasesMonth'),       value: d?.purchasesThisMonth ?? '–', icon: ShoppingCart },
        { label: t('stats.revenueMonth'),    value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
      ],
      kampanjer: [
        { label: t('stats.couponsActive'),       value: d?.couponsActive ?? '–', icon: Tag },
        { label: t('stats.revenueMonth'),    value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
      ],
      epost: [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.newThisMonth'),       value: d?.usersThisMonth ?? '–', icon: UserPlus },
        { label: t('stats.pendingReview'),   value: d?.pendingReviews ?? '–', icon: AlertCircle },
      ],
      media: isAdmin ? [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.courses'),               value: courses.length, icon: BookOpen },
        { label: t('stats.servicesPublished'),  value: d?.servicesPublished ?? '–', icon: Briefcase },
      ] : [
        { label: t('stats.courses'),               value: courses.length, icon: BookOpen },
      ],
      startsida: [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.newThisMonth'),       value: d?.usersThisMonth ?? '–', icon: UserPlus },
        { label: t('stats.revenueMonth'),    value: d ? fmtKr(d.revenueThisMonth) : '–', icon: TrendingUp },
      ],
      installningar: [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.courses'),               value: courses.length, icon: BookOpen },
        { label: t('stats.revenueTotal'),       value: d ? fmtKr(d.revenueAll) : '–', icon: DollarSign },
      ],
      connections: [
        { label: t('stats.usersTotal'),      value: d?.usersTotal ?? '–', icon: Users },
        { label: t('stats.courses'),               value: courses.length, icon: BookOpen },
        { label: t('stats.revenueTotal'),       value: d ? fmtKr(d.revenueAll) : '–', icon: DollarSign },
      ],
    };
    return map[activeTab] || map.kurser;
  }, [activeTab, dash, courses, totalEnrollments, t, fmtKr, isAdmin]);

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={`${t(`tabs.${activeTab}`)} — ${t('header.title')}`} />
      <Navbar />

      <main className="container mx-auto px-4 py-8 max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
          <div>
            <h1 className="font-display text-3xl font-bold text-foreground">{t('header.title')}</h1>
            <p className="text-muted-foreground mt-1">{isAdmin ? t('header.subtitle') : t('instructor.subtitle')}</p>
          </div>
          <div className="flex items-center gap-3">
            {isAdmin && <SiteLockControl />}
            {isAdmin && <SetupGuideLauncher onGoToTab={selectTab} />}
            <Badge className="bg-accent/10 text-accent border-0 px-3 py-1">
              <Settings className="w-3.5 h-3.5 mr-1.5" />
              {isAdmin ? t('common.admin') : t('instructor.badge')}
            </Badge>
          </div>
        </div>

        {isAdmin && <div className={`grid gap-4 mb-8 ${stats.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
          {stats.map(({ label, value, icon: Icon }) => (
            <div key={label} className="bg-card border border-border rounded-xl p-3 sm:p-5 card-shadow min-w-0">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3 mb-2">
                <div className="w-8 h-8 rounded-lg bg-accent/10 flex items-center justify-center">
                  <Icon className="w-4 h-4 text-accent" />
                </div>
                <span className="text-xs sm:text-sm text-muted-foreground break-words min-w-0">{label}</span>
              </div>
              <p className="font-display text-2xl font-bold text-foreground">{value}</p>
            </div>
          ))}
        </div>}

        {isAdmin && <SetupBanner onGoToTab={selectTab} />}

        <div className="border-b border-border mb-6">
          <div className="flex flex-wrap gap-x-6 gap-y-0">
            {([
              { group: 'products', tabs: [
                { key: 'tjanster',     icon: Briefcase },
                { key: 'traffar',      icon: CalendarDays },
                { key: 'kurser',       icon: BookOpen },
                { key: 'reflektioner', icon: MessageSquare },
                { key: 'omdomen',      icon: Star },
              ]},
              { group: 'customers', tabs: [
                { key: 'deltagare',   icon: Users },
                { key: 'betalningar', icon: CreditCard },
                { key: 'fakturor',    icon: FileText },
                { key: 'avgifter',    icon: Receipt },
              ]},
              { group: 'marketing', tabs: [
                { key: 'kampanjer',   icon: Megaphone },
                { key: 'kuponger',    icon: Target },
                { key: 'epost',       icon: Mail },
              ]},
              { group: 'content', tabs: [
                { key: 'blogg',       icon: FileText },
                { key: 'sidor',       icon: LayoutTemplate },
                { key: 'media',       icon: Images },
                { key: 'utbildarsida', icon: UserRound },
              ]},
              { group: 'system', tabs: [
                { key: 'design',        icon: Palette },
                { key: 'connections',   icon: Plug },
                { key: 'installningar', icon: SlidersHorizontal },
              ]},
            ] as const).filter(({ tabs }) => tabs.some(({ key }) => tabVisible(key))).map(({ group, tabs }) => (
              <div key={group} className="flex flex-col">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground px-1 pt-2 pb-0.5 select-none">
                  {t(`tabs.groups.${group}`)}
                </span>
                <div className="flex flex-wrap">
                  {tabs.filter(({ key }) => tabVisible(key)).map(({ key, icon: Icon }) => (
                    <button
                      key={key}
                      aria-current={activeTab === key ? 'page' : undefined}
                      onClick={() => selectTab(key)}
                      className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${
                        activeTab === key
                          ? 'border-accent text-accent'
                          : 'border-transparent text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {t(`tabs.${key}`)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <AdminHelp tab={activeTab} />

        <Suspense fallback={<PartLoading />}>
        {activeTab === 'kurser' && <CoursesTab courses={courses} isLoading={isLoading} />}

        {activeTab === 'deltagare' && !isAdmin && <InstructorParticipants courses={courses} />}

        {activeTab === 'deltagare' && isAdmin && (
          <div className="space-y-4">

            {/* ── Filter row ─────────────────────────────────────────────────── */}
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div className="flex flex-wrap items-center gap-2">

                {/* Display mode */}
                <select
                  aria-label={t('users.modeLabel')}
                  className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                  value={userMode}
                  onChange={e => {
                    setUserMode(e.target.value as 'all' | 'course' | 'service' | 'event');
                    setSelectedCourseId(null);
                    setSelectedServiceId(null);
                    setSelectedEventId(null);
                    setSelectedEventTypeFilter('all');
                    setUserSearch('');
                  }}
                >
                  <option value="all">{t('users.modeAll')}</option>
                  <option value="course">{t('users.modeCourse')}</option>
                  <option value="service">{t('users.modeService')}</option>
                  <option value="event">{t('users.modeEvent')}</option>
                </select>

                {/* Course choice */}
                {userMode === 'course' && (
                  <select
                    aria-label={t('users.pickCourse')}
                    className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                    value={selectedCourseId ?? ''}
                    onChange={e => setSelectedCourseId(e.target.value || null)}
                  >
                    <option value="">{t('users.pickCourse')}</option>
                    <option value="all">{t('users.allCourses')}</option>
                    {courses.map(c => (
                      <option key={c.id} value={c.id}>
                        {courseOptionLabel(c.title, c.enrollment_count, instructorData
                          ? instructorNamesForCourse(c.id, instructorData.links, instructorData.instructors)
                          : [])}
                      </option>
                    ))}
                  </select>
                )}

                {/* Service choice */}
                {userMode === 'service' && (
                  <select
                    aria-label={t('users.pickService')}
                    className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                    value={selectedServiceId ?? ''}
                    onChange={e => setSelectedServiceId(e.target.value || null)}
                  >
                    <option value="">{t('users.pickService')}</option>
                    <option value="all">{t('users.allServices')}</option>
                    {adminServices.map(s => (
                      <option key={s.id} value={s.id}>{s.title}</option>
                    ))}
                  </select>
                )}

                {/* Event choice */}
                {userMode === 'event' && (
                  <>
                    <select
                      aria-label={t('users.pickEvent')}
                      className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                      value={selectedEventId ?? ''}
                      onChange={e => { setSelectedEventId(e.target.value || null); setSelectedEventTypeFilter('all'); }}
                    >
                      <option value="">{t('users.pickEvent')}</option>
                      <option value="all">{t('users.allEvents')}</option>
                      {adminEvents.map(e => (
                        <option key={e.id} value={e.id}>{e.title}</option>
                      ))}
                    </select>
                    {selectedEventId === 'all' && adminEventTypes.length > 0 && (
                      <select
                        aria-label={t('users.eventTypeLabel')}
                        className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                        value={selectedEventTypeFilter}
                        onChange={e => setSelectedEventTypeFilter(e.target.value)}
                      >
                        <option value="all">{t('users.allEvents')}</option>
                        {adminEventTypes.map(e => (
                          <option key={e.id} value={e.id}>{e.title}</option>
                        ))}
                      </select>
                    )}
                  </>
                )}

                {/* Sorting – in all modes */}
                {(userMode === 'all' || (userMode === 'course' && selectedCourseId === 'all') || (userMode === 'service' && selectedServiceId !== null) || (userMode === 'event' && selectedEventId !== null)) && (
                  <select
                    aria-label={t('participants.sort')}
                    className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
                    value={userSort}
                    onChange={e => setUserSort(e.target.value as 'newest' | 'oldest' | 'active')}
                  >
                    <option value="newest">{userMode === 'all' ? t('users.sortRegisteredNewest') : userMode === 'service' ? t('users.sortPurchasedNewest') : t('users.sortSignedUpNewest')}</option>
                    <option value="oldest">{userMode === 'all' ? t('users.sortRegisteredOldest') : userMode === 'service' ? t('users.sortPurchasedOldest') : t('users.sortSignedUpOldest')}</option>

                    <option value="active">{t('csv.lastSignIn')}</option>
                  </select>
                )}

                {userMode === 'course' && selectedCourseId === 'all' && enrollments.some(e => e.payment_status === 'removed') && (
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    <input type="checkbox" checked={showRemoved} onChange={e => setShowRemoved(e.target.checked)} />
                    {t('enrollment.showRemoved')}
                  </label>
                )}

                {/* Free-text search – only in all-users mode */}
                {userMode === 'all' && (
                  <input
                    type="search"
                    aria-label={t('users.searchPlaceholder')}
                    placeholder={t('users.searchPlaceholder')}
                    value={userSearch}
                    onChange={e => setUserSearch(e.target.value)}
                    className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground w-52 placeholder:text-muted-foreground"
                  />
                )}
              </div>

              {/* Export + counter */}
              <div className="flex items-center gap-3">
                {userMode === 'all' && (
                  <span className="text-sm text-muted-foreground">{t('users.userCount', { count: sortedUsers.length })}</span>
                )}
                {(
                  (userMode === 'all' && allUsers.length > 0) ||
                  (userMode === 'course' && selectedCourseId === 'all' && enrollments.length > 0) ||
                  (userMode === 'service' && servicePurchaseUsers.length > 0) ||
                  (userMode === 'event' && sortedEventUsers.length > 0)
                ) && (
                  <Button variant="outline" size="sm" onClick={exportCsv}>
                    <FileDown className="w-4 h-4 mr-2" />
                    {t('users.exportCsv')}
                  </Button>
                )}
                {userMode === 'event' && selectedEventId && (
                  <span className="text-sm text-muted-foreground">{t('users.signupCount', { count: sortedEventUsers.length })}</span>
                )}
                {userMode === 'event' && (
                  <span className="text-xs text-muted-foreground">{t('events.signupsRetention', { months: RETENTION.eventMonths })}</span>
                )}
              </div>
            </div>

            {/* ── Table ────────────────────────────────────────────────────── */}
            {userMode === 'course' && selectedCourseId && selectedCourseId !== 'all' ? (
              <ParticipantTable
                courseId={selectedCourseId}
                courseTitle={courses.find(c => c.id === selectedCourseId)?.title ?? ''}
                isAdmin
                lastSignInOf={getLastSignIn}
              />
            ) : (
            <div className="bg-card border border-border rounded-xl card-shadow overflow-x-auto">

              {/* ─ All users ─ */}
              {userMode === 'all' && (
                allUsersLoading ? (
                  <div className="flex justify-center py-12">
                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                  </div>
                ) : sortedUsers.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.noneFound')}</p>
                  </div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.name')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.email')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('users.coursesServices')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.registered')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.lastSignIn')}</th>
                        <th className="px-5 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sortedUsers.map(u => (
                        <tr key={u.id}>
                          <td className="px-5 py-3 font-medium">
                            <div className="flex items-center gap-1.5">
                              {u.name ?? '–'}
                              {u.is_admin && (
                                <span className="text-[10px] bg-accent/20 text-accent px-1.5 py-0.5 rounded font-semibold uppercase tracking-wide">
                                  {t('common.admin')}
                                </span>
                              )}
                            </div>
                            {showInstructorControls && !u.is_admin && (
                              <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                                <input
                                  type="checkbox"
                                  className="accent-[hsl(var(--accent))]"
                                  checked={instructorIds.has(u.id)}
                                  disabled={togglingInstructor === u.id}
                                  onChange={e => toggleInstructor(u.id, e.target.checked)}
                                />
                                {t('instructor.badge')}
                              </label>
                            )}
                          </td>
                          <td className="px-5 py-3 text-muted-foreground">
                            <div className="flex items-center gap-1.5">
                              {u.email ? (
                                <a href={`mailto:${u.email}`} className="hover:text-foreground transition-colors">{u.email}</a>
                              ) : '–'}
                              {u.email && (
                                <button aria-label={`${t('common.copy')}: ${u.email}`} onClick={() => copyEmail(u.email)} title={t('common.copy')}
                                  className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
                                  {copiedEmail === u.email
                                    ? <Check className="w-3.5 h-3.5 text-success" />
                                    : <Copy className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex flex-wrap gap-1">
                              {u.course_titles.map(t => (
                                <span key={t} className="text-xs bg-accent/10 text-accent px-2 py-0.5 rounded-full">{t}</span>
                              ))}
                              {u.service_titles.map(t => (
                                <span key={t} className="text-xs bg-blue-500/10 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded-full">{t}</span>
                              ))}
                              {u.course_titles.length === 0 && u.service_titles.length === 0 && (
                                <span className="text-muted-foreground">–</span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                            {new Date(u.created_at).toLocaleDateString(localeFor(language))}
                          </td>
                          <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                            {u.last_sign_in_at ? new Date(u.last_sign_in_at).toLocaleDateString(localeFor(language)) : '–'}
                          </td>
                          <td className="px-3 py-3 text-right">
                            <button
                              aria-label={`${t('users.delete')}: ${u.name ?? u.email}`}
                              onClick={() => setUserToDelete({ id: u.id, name: u.name, email: u.email })}
                              title={t('users.delete')}
                              className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              )}

              {/* ─ Course participants ─ */}
              {userMode === 'course' && (
                !selectedCourseId ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.pickCourseHint')}</p>
                  </div>
                ) : sortedEnrollments.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.noEnrollments')}</p>
                  </div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.name')}</th>
                        <th className="hidden md:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.email')}</th>
                        <th className="hidden sm:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('users.modeCourse')}</th>
                        <th className="hidden lg:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.signedUp')}</th>
                        <th className="hidden lg:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.lastSignIn')}</th>
                        <th className="px-5 py-3"><span className="sr-only">{t('participants.actions')}</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sortedEnrollments.map(e => {
                        const email = e.profile?.email ?? '';
                        const lastSignIn = getLastSignIn(e.user_id);
                        const action = enrollmentAction(e.payment_status);
                        return (
                          <tr key={e.id} className={e.payment_status === 'removed' ? 'bg-muted/40' : undefined}>
                            <td className="px-3 sm:px-5 py-3 font-medium">
                              {e.profile?.name ?? '–'}
                              {email && <span className="md:hidden block text-xs font-normal text-muted-foreground break-all">{email}</span>}
                              {e.payment_status === 'removed' && (
                                <span className="ml-2 text-xs rounded-full bg-muted px-2 py-0.5 font-normal text-muted-foreground">{t('enrollment.removedBadge')}</span>
                              )}
                              {e.payment_status === 'invoiced' && (
                                <span className="ml-2 text-xs rounded-full bg-amber-500/10 px-2 py-0.5 font-normal text-amber-800">{t('enrollment.invoicedBadge')}</span>
                              )}
                              {e.payment_status === 'pending' && e.seat_reserved_until && new Date(e.seat_reserved_until).getTime() > Date.now() && (
                                <span className="ml-2 text-xs rounded-full bg-amber-500/10 px-2 py-0.5 font-normal text-amber-800">
                                  {t('enrollment.reservedUntil', { time: new Date(e.seat_reserved_until).toLocaleTimeString(localeFor(language), { hour: '2-digit', minute: '2-digit' }) })}
                                </span>
                              )}
                            </td>
                            <td className="hidden md:table-cell px-5 py-3 text-muted-foreground">
                              <div className="flex items-center gap-1.5">
                                {email ? <a href={`mailto:${email}`} className="hover:text-foreground transition-colors">{email}</a> : '–'}
                                {email && (
                                  <button aria-label={`${t('common.copy')}: ${email}`} onClick={() => copyEmail(email)} title={t('common.copy')}
                                    className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
                                    {copiedEmail === email
                                      ? <Check className="w-3.5 h-3.5 text-success" />
                                      : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="hidden sm:table-cell px-5 py-3 text-muted-foreground">{e.course_title ?? '–'}</td>
                            <td className="hidden lg:table-cell px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {new Date(e.enrolled_at).toLocaleDateString(localeFor(language))}
                            </td>
                            <td className="hidden lg:table-cell px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {lastSignIn ? new Date(lastSignIn).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-3 py-3 text-right">
                              {action && (
                                <button
                                  onClick={() => setEnrollmentTarget({
                                    userId: e.user_id,
                                    courseId: e.course_id,
                                    name: e.profile?.name ?? null,
                                    email: e.profile?.email ?? null,
                                    status: e.payment_status,
                                    action,
                                  })}
                                  title={action === 'remove' ? t('enrollment.removeTooltip') : t('enrollment.restoreTooltip')}
                                  aria-label={action === 'remove' ? t('enrollment.removeTooltip') : t('enrollment.restoreTooltip')}
                                  className="text-muted-foreground hover:text-foreground transition-colors p-2 -m-1 rounded"
                                >
                                  {action === 'remove' ? <UserMinus className="w-4 h-4" /> : <Undo2 className="w-4 h-4" />}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              )}

              {/* ─ Service buyers ─ */}
              {userMode === 'service' && (
                !selectedServiceId ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.pickServiceHint')}</p>
                  </div>
                ) : sortedServiceUsers.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.noPurchases')}</p>
                  </div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.name')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.email')}</th>
                        {selectedServiceId === 'all' && (
                          <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('users.modeService')}</th>
                        )}
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.paid')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('users.purchaseDate')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.lastSignIn')}</th>
                        <th className="px-5 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sortedServiceUsers.map((p, i) => {
                        const email = p.profile?.email ?? '';
                        const lastSignIn = getLastSignIn(p.user_id);
                        return (
                          <tr key={i}>
                            <td className="px-5 py-3 font-medium">{p.profile?.name ?? '–'}</td>
                            <td className="px-5 py-3 text-muted-foreground">
                              <div className="flex items-center gap-1.5">
                                {email ? <a href={`mailto:${email}`} className="hover:text-foreground transition-colors">{email}</a> : '–'}
                                {email && (
                                  <button aria-label={`${t('common.copy')}: ${email}`} onClick={() => copyEmail(email)} title={t('common.copy')}
                                    className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
                                    {copiedEmail === email
                                      ? <Check className="w-3.5 h-3.5 text-success" />
                                      : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </div>
                            </td>
                            {selectedServiceId === 'all' && (
                              <td className="px-5 py-3 text-muted-foreground">{p.service_title ?? '–'}</td>
                            )}
                            <td className="px-5 py-3 text-muted-foreground">
                              {p.amount_paid_cents == null ? '–' : p.amount_paid_cents === 0
                                ? <span className="text-xs bg-success/10 text-success px-2 py-0.5 rounded-full">{t('csv.freeCoupon')}</span>
                                : `${(p.amount_paid_cents / 100).toLocaleString(localeFor(language))} ${p.currency_paid ?? 'SEK'}`}
                            </td>
                            <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {p.paid_at ? new Date(p.paid_at).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {lastSignIn ? new Date(lastSignIn).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <button
                                aria-label={`${t('users.delete')}: ${p.profile?.name ?? email}`}
                                onClick={() => setUserToDelete({ id: p.user_id, name: p.profile?.name ?? null, email })}
                                title={t('users.delete')}
                                className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              )}

              {/* ─ Event signups ─ */}
              {userMode === 'event' && (
                !selectedEventId ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.pickEventHint')}</p>
                  </div>
                ) : sortedEventUsers.length === 0 ? (
                  <div className="p-8 text-center">
                    <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
                    <p className="text-muted-foreground">{t('users.noSignups')}</p>
                  </div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/30">
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.name')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.email')}</th>
                        {selectedEventId === 'all' && (
                          <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.event')}</th>
                        )}
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.date')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.payment')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.signedUp')}</th>
                        <th className="text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.lastSignIn')}</th>
                        <th className="px-5 py-3" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {sortedEventUsers.map((s, i) => {
                        const email = s.profile?.email ?? '';
                        const lastSignIn = getLastSignIn(s.user_id);
                        return (
                          <tr key={i}>
                            <td className="px-5 py-3 font-medium">{s.profile?.name ?? '–'}</td>
                            <td className="px-5 py-3 text-muted-foreground">
                              <div className="flex items-center gap-1.5">
                                {email ? <a href={`mailto:${email}`} className="hover:text-foreground transition-colors">{email}</a> : '–'}
                                {email && (
                                  <button aria-label={`${t('common.copy')}: ${email}`} onClick={() => copyEmail(email)} title={t('common.copy')}
                                    className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
                                    {copiedEmail === email
                                      ? <Check className="w-3.5 h-3.5 text-success" />
                                      : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                )}
                              </div>
                            </td>
                            {selectedEventId === 'all' && (
                              <td className="px-5 py-3 text-muted-foreground">{s.event_title ?? '–'}</td>
                            )}
                            <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {s.event_date ? new Date(s.event_date).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-5 py-3">
                              {s.payment_status === 'paid'
                                ? <span className="text-xs bg-success/10 text-success px-2 py-0.5 rounded-full">
                                    {s.amount_paid_cents === 0 ? t('common.free') : t('common.amountKr', { amount: ((s.amount_paid_cents ?? 0) / 100).toLocaleString(localeFor(language)) })}
                                  </span>
                                : s.payment_status === 'pending'
                                  ? <span className="text-xs bg-amber-500/10 text-amber-800 dark:text-amber-400 px-2 py-0.5 rounded-full">{t('csv.statusPending')}</span>
                                  : <span className="text-xs text-muted-foreground">{s.payment_status}</span>
                              }
                            </td>
                            <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {s.created_at ? new Date(s.created_at).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-5 py-3 text-muted-foreground whitespace-nowrap">
                              {lastSignIn ? new Date(lastSignIn).toLocaleDateString(localeFor(language)) : '–'}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <button
                                aria-label={`${t('users.delete')}: ${s.profile?.name ?? email}`}
                                onClick={() => setUserToDelete({ id: s.user_id, name: s.profile?.name ?? null, email })}
                                title={t('users.delete')}
                                className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              )}
            </div>
            )}
          </div>
        )}

        {activeTab === 'reflektioner' && <ReflectionsTab courses={courses} />}
        {activeTab === 'omdomen' && <ReviewsTab courses={courses} services={adminServices} readOnly={!isAdmin} />}
        {activeTab === 'media' && <MediaTab />}
        {activeTab === 'epost' && <EmailTab courses={courses} />}
        {activeTab === 'betalningar' && <PaymentsTab courses={courses} />}
        {activeTab === 'fakturor' && <InvoicesTab />}
        {activeTab === 'avgifter' && showFeesTab && (
          <InstructorFeesTab courses={courses} isAdmin={isAdmin} onGoToModules={() => selectTab('installningar')} />
        )}
        {activeTab === 'utbildarsida' && <InstructorPagesTab />}
        {activeTab === 'kuponger' && <CouponsTab courses={courses} />}
        {activeTab === 'tjanster' && <ServicesTab />}
        {activeTab === 'traffar' && <EventsTab />}
        {activeTab === 'kampanjer' && <CampaignsTab />}
        {activeTab === 'blogg' && <BlogTab initialEditId={editPostId} />}
        {activeTab === 'installningar' && <SettingsTab onGoToDesign={() => selectTab('design')} />}
        {activeTab === 'connections' && <ConnectionsTab />}
        {activeTab === 'design' && <DesignSettings />}
        {activeTab === 'sidor' && <PagesTab />}
        </Suspense>
      </main>

      <EnrollmentActionDialog
        isAdmin={isAdmin}
        target={enrollmentTarget}
        pending={changeEnrollment.isPending}
        error={changeEnrollment.error ? (changeEnrollment.error as Error).message : null}
        onConfirm={() => enrollmentTarget && changeEnrollment.mutate(enrollmentTarget)}
        onClose={() => { setEnrollmentTarget(null); changeEnrollment.reset(); }}
      />

      {/* Confirmation dialog – delete user */}
      <Dialog open={!!userToDelete} onOpenChange={open => { if (!open) setUserToDelete(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              {t('users.delete')}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-3">
            <p className="text-sm text-foreground">
              {t('users.confirmDeletePrefix')}{' '}
              <span className="font-semibold">{userToDelete?.name ?? t('users.thisUser')}</span>
              {userToDelete?.email && (
                <span className="text-muted-foreground"> ({userToDelete.email})</span>
              )}?
            </p>
            <p className="text-sm text-muted-foreground">
              {t('users.deleteWarningBefore')} <span className="font-medium text-destructive">{t('users.deleteWarningPermanent')}</span>{' '}
              {t('users.deleteWarningAfter')}
            </p>
            {deleteUser.error && (
              <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">
                {(deleteUser.error as Error).message}
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setUserToDelete(null)} disabled={deleteUser.isPending}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteUser.isPending}
              onClick={() => userToDelete && deleteUser.mutate(userToDelete.id)}
            >
              {deleteUser.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Trash2 className="w-4 h-4 mr-2" />}
              {t('users.deletePermanently')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}

// ─── Reflections tab ───────────────────────────────────────────────────────
type ReflectionRow = {
  id: string;
  lesson_id: string;
  user_id: string;
  response_text: string;
  visibility: string;
  created_at: string;
  lesson_title: string | null;
  lesson_question: string | null;
  user_name: string | null;
  user_email: string | null;
  course_id: string | null;
};

const ADMIN_REACTION_TYPES = ['👍', '❤️', '🙏'] as const;

function ReflectionsTab({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  // Instructors: reactions are admin-only in RLS and names come via the participant lists.
  const { isAdmin } = useAuth();
  const courseIds = useMemo(() => courses.map(c => c.id), [courses]);
  const [groupBy, setGroupBy] = useState<'lektion' | 'anvandare'>('lektion');
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [showUnhandled, setShowUnhandled] = useState(false);
  const [openComments, setOpenComments] = useState<Set<string>>(new Set());
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  useUnsavedGuard(Object.values(commentInputs).some(c => c.trim()));
  const [adminId, setAdminId] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setAdminId(data.user?.id ?? null));
  }, []);

  const { data: reflections = [], isLoading } = useQuery({
    queryKey: ['admin-reflections', isAdmin, courseIds],
    queryFn: async (): Promise<ReflectionRow[]> => {
      const { data: adminUser } = await supabase.auth.getUser();
      const { data, error } = await supabase.rpc('get_all_reflections_for_admin', {
        p_admin_id: adminUser.user?.id as string,
      });
      if (error) throw error;
      if (!data || data.length === 0) return [];

      const lessonIds = [...new Set(data.map(r => r.lesson_id))];
      const userIds = [...new Set(data.map(r => r.user_id))];

      const [{ data: lessons }, names] = await Promise.all([
        supabase.from('lessons').select('id, title, reflection_question, module_id').in('id', lessonIds),
        fetchUserNames(userIds, { isAdmin, courseIds }),
      ]);

      const moduleIds = [...new Set((lessons ?? []).map(l => l.module_id).filter(Boolean))];
      const { data: modules } = moduleIds.length > 0
        ? await supabase.from('modules').select('id, course_id').in('id', moduleIds)
        : { data: [] };

      return data.map(r => {
        const lesson = lessons?.find(l => l.id === r.lesson_id);
        const mod = modules?.find(m => m.id === lesson?.module_id);
        return {
          ...r,
          lesson_title: lesson?.title ?? null,
          lesson_question: lesson?.reflection_question ?? null,
          user_name: names.get(r.user_id)?.name ?? null,
          user_email: names.get(r.user_id)?.email ?? null,
          course_id: mod?.course_id ?? null,
        };
      });
    },
  });

  const reflectionIds = useMemo(() => reflections.map(r => r.id), [reflections]);

  // Fetch all reactions for visible reflections
  const { data: allReactions = [] } = useQuery({
    queryKey: ['admin-reflection-reactions', reflectionIds.length],
    queryFn: async () => {
      if (!reflectionIds.length) return [];
      const { data } = await supabase
        .from('reflection_reactions')
        .select('reflection_id, user_id, type')
        .in('reflection_id', reflectionIds);
      return (data ?? []) as { reflection_id: string; user_id: string; type: string }[];
    },
    enabled: isAdmin && reflectionIds.length > 0,
  });

  // Fetch all comments for visible reflections
  const { data: allComments = [] } = useQuery({
    queryKey: ['admin-reflection-comments', reflectionIds.length],
    queryFn: async () => {
      if (!reflectionIds.length) return [];
      const { data } = await supabase
        .from('reflection_comments')
        .select('id, reflection_id, user_id, content, created_at')
        .in('reflection_id', reflectionIds)
        .order('created_at', { ascending: true });
      if (!data?.length) return [] as { id: string; reflection_id: string; user_id: string; content: string; created_at: string; user_name: string }[];
      const userIds = [...new Set(data.map(c => c.user_id))];
      const names = await fetchUserNames(userIds, { isAdmin, courseIds });
      return data.map(c => ({
        ...c,
        user_name: names.get(c.user_id)?.name
          ?? (c.user_id === adminId ? t('instructor.you') : isAdmin ? t('common.admin') : t('instructor.staff')),
      }));
    },
    enabled: reflectionIds.length > 0,
  });

  const adminHasInteracted = (reflectionId: string) =>
    !!adminId && (
      allReactions.some(r => r.reflection_id === reflectionId && r.user_id === adminId) ||
      allComments.some(c => c.reflection_id === reflectionId && c.user_id === adminId)
    );

  const toggleReaction = async (reflectionId: string, type: string) => {
    if (!adminId) return;
    const hasReacted = allReactions.some(r => r.reflection_id === reflectionId && r.user_id === adminId && r.type === type);
    if (hasReacted) {
      await supabase.from('reflection_reactions').delete()
        .eq('reflection_id', reflectionId).eq('user_id', adminId).eq('type', type);
    } else {
      await supabase.from('reflection_reactions')
        .insert({ reflection_id: reflectionId, user_id: adminId, type });
    }
    queryClient.invalidateQueries({ queryKey: ['admin-reflection-reactions', reflectionIds.length] });
  };

  const submitComment = async (reflectionId: string) => {
    if (!adminId) return;
    const content = (commentInputs[reflectionId] ?? '').trim();
    if (!content) return;
    await supabase.from('reflection_comments')
      .insert({ reflection_id: reflectionId, user_id: adminId, content });
    setCommentInputs(prev => ({ ...prev, [reflectionId]: '' }));
    queryClient.invalidateQueries({ queryKey: ['admin-reflection-comments', reflectionIds.length] });
  };

  const toggleComments = (id: string) =>
    setOpenComments(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const filtered = selectedCourseId
    ? reflections.filter(r => r.course_id === selectedCourseId)
    : reflections;

  const unhandledCount = filtered.filter(r => r.visibility !== 'private' && !adminHasInteracted(r.id)).length;
  const finalFiltered = showUnhandled
    ? filtered.filter(r => r.visibility !== 'private' && !adminHasInteracted(r.id))
    : filtered;

  const visibilityLabel = (v: string) => {
    if (v === 'private') return t('reflections.visPrivate');
    if (v === 'admin') return t('reflections.visAdmin');
    return t('reflections.visAll');
  };

  const visibilityColor = (v: string) => {
    if (v === 'private') return 'bg-muted text-muted-foreground';
    if (v === 'admin') return 'bg-accent/10 text-accent';
    return 'bg-success/10 text-success';
  };

  if (isLoading) return (
    <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
  );

  if (reflections.length === 0) return (
    <div className="bg-card border border-border rounded-xl p-12 text-center">
      <MessageSquare className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
      <p className="text-muted-foreground font-medium">{t('reflections.emptyTitle')}</p>
      <p className="text-sm text-muted-foreground mt-1">{t('reflections.emptyHint')}</p>
    </div>
  );

  const courseTitle = (r: ReflectionRow) => courses.find(c => c.id === r.course_id)?.title ?? null;

  // Group by finalFiltered
  const grouped: Record<string, ReflectionRow[]> = {};
  finalFiltered.forEach(r => {
    const key = groupBy === 'lektion'
      // Include the course name in the key so courses with identical lesson names are not merged
      ? `${courseTitle(r) ?? ''}||${r.lesson_title ?? r.lesson_id}`
      : (r.user_name ?? r.user_email ?? r.user_id);
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        {/* Course filter */}
        <div className="flex items-center gap-2">
          <label htmlFor="admin-course-label" className="text-sm font-medium text-muted-foreground">{t('reflections.courseLabel')}</label>
          <select
            id="admin-course-label"
            className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
            value={selectedCourseId ?? ''}
            onChange={e => setSelectedCourseId(e.target.value || null)}
          >
            <option value="">{t('users.allCourses')}</option>
            {courses.map(c => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
        </div>

        {/* Grouping choice */}
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-muted-foreground">{t('reflections.groupBy')}</span>
          <div className="flex gap-1 bg-muted rounded-lg p-1">
            {([['lektion', t('reflections.groupLesson')], ['anvandare', t('reflections.groupParticipant')]] as const).map(([val, label]) => (
              <button
                key={val}
                aria-pressed={groupBy === val}
                onClick={() => setGroupBy(val)}
                className={`px-3 py-1 text-sm rounded-md transition-colors ${
                  groupBy === val ? 'bg-card shadow-sm font-medium' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Filter: not handled */}
        <button
          aria-pressed={showUnhandled}
          onClick={() => setShowUnhandled(v => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border transition-colors ${
            showUnhandled
              ? 'bg-accent text-accent-foreground border-accent'
              : 'border-border text-muted-foreground hover:text-foreground hover:border-muted-foreground'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          {t('reflections.unhandled')}
          {unhandledCount > 0 && (
            <span className={`ml-0.5 text-xs font-semibold px-1.5 py-0.5 rounded-full ${showUnhandled ? 'bg-accent-foreground/20' : 'bg-muted'}`}>
              {unhandledCount}
            </span>
          )}
        </button>

        <span className="text-xs text-muted-foreground ml-auto">
          {finalFiltered.length !== reflections.length
            ? t('reflections.countOf', { count: finalFiltered.length, total: reflections.length })
            : t('reflections.count', { count: finalFiltered.length })}
        </span>
      </div>

      {Object.keys(grouped).length === 0 && (
        showUnhandled ? (
          <div className="bg-card border border-border rounded-xl p-8 text-center">
            <Check className="w-8 h-8 mx-auto mb-3 text-success" />
            <p className="text-muted-foreground font-medium">{t('reflections.allHandled')}</p>
            <p className="text-sm text-muted-foreground mt-1">{t('reflections.allHandledHint')}</p>
          </div>
        ) : (
          <div className="bg-card border border-border rounded-xl p-8 text-center">
            <MessageSquare className="w-8 h-8 mx-auto mb-3 text-muted-foreground/30" />
            <p className="text-muted-foreground font-medium">{t('reflections.none')}</p>
          </div>
        )
      )}

      {Object.entries(grouped).map(([group, rows]) => {
        const sharedQuestion = groupBy === 'lektion' ? (rows[0]?.lesson_question ?? null) : null;
        // Extract course and lesson from the composite key (lesson grouping)
        const [groupCourse, groupLesson] = groupBy === 'lektion'
          ? group.split('||')
          : [null, group];

        return (
        <div key={group} className="bg-card border border-border rounded-xl card-shadow overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border bg-muted/30 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-semibold text-sm text-foreground">
                {groupBy === 'lektion' && groupCourse && (
                  <span className="font-normal text-muted-foreground">{groupCourse} / </span>
                )}
                {groupLesson}
              </p>
              {sharedQuestion && (
                <p className="text-xs text-muted-foreground italic mt-0.5 truncate" title={sharedQuestion}>
                  "{sharedQuestion}"
                </p>
              )}
            </div>
            <span className="text-xs text-muted-foreground flex-shrink-0 mt-0.5">{t('reflections.answerCount', { count: rows.length })}</span>
          </div>
          <div className="divide-y divide-border">
            {rows.map(r => {
              const rowComments = allComments.filter(c => c.reflection_id === r.id);
              const isCommentsOpen = openComments.has(r.id);
              const rCourse = courseTitle(r);

              return (
              <div key={r.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-4 mb-2">
                  <div className="text-xs text-muted-foreground min-w-0">
                    {groupBy === 'lektion'
                      ? (r.user_name ?? r.user_email ?? '–')
                      : (
                        <span>
                          {rCourse && <span className="text-muted-foreground">{rCourse} / </span>}
                          {r.lesson_title ?? '–'}
                          {r.lesson_question && (
                            <span className="italic ml-1 text-muted-foreground">— "{r.lesson_question}"</span>
                          )}
                        </span>
                      )
                    }
                    <span className="mx-1.5">·</span>
                    {new Date(r.created_at).toLocaleDateString(localeFor(language), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${visibilityColor(r.visibility)}`}>
                    {visibilityLabel(r.visibility)}
                  </span>
                </div>

                {r.visibility === 'private'
                  ? <p className="text-sm text-muted-foreground italic flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 flex-shrink-0" />{t('reflections.privateHidden')}</p>
                  : (
                    <>
                      <p className="text-sm text-foreground whitespace-pre-wrap">{r.response_text}</p>

                      {/* ─── Reactions + comments ─── */}
                      <div className="mt-3 space-y-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isAdmin && ADMIN_REACTION_TYPES.map(emoji => {
                            const count = allReactions.filter(rx => rx.reflection_id === r.id && rx.type === emoji).length;
                            const active = adminId && allReactions.some(rx => rx.reflection_id === r.id && rx.user_id === adminId && rx.type === emoji);
                            return (
                              <button
                                key={emoji}
                                aria-pressed={!!active}
                                onClick={() => toggleReaction(r.id, emoji)}
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm border transition-colors ${
                                  active ? 'bg-accent/10 border-accent/40 text-accent' : 'border-border hover:border-muted-foreground bg-transparent'
                                }`}
                              >
                                <span>{emoji}</span>
                                {count > 0 && <span className="text-xs font-medium">{count}</span>}
                              </button>
                            );
                          })}
                          <button
                            aria-expanded={isCommentsOpen}
                            onClick={() => toggleComments(r.id)}
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs border border-border hover:border-muted-foreground text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <MessageSquare className="w-3 h-3" />
                            {isCommentsOpen ? t('reflections.hide') : rowComments.length > 0 ? t('reflections.comments', { count: rowComments.length }) : t('reflections.comment')}
                          </button>
                        </div>

                        {isCommentsOpen && (
                          <div className="space-y-2 pl-1 pt-1">
                            {rowComments.map(c => (
                              <div key={c.id} className="text-sm">
                                <span className="font-medium text-foreground">{c.user_name}</span>
                                <span className="text-muted-foreground ml-2">{c.content}</span>
                              </div>
                            ))}
                            <div className="flex gap-2 mt-1">
                              <input
                                aria-label={t('reflections.commentPlaceholder')}
                                value={commentInputs[r.id] ?? ''}
                                onChange={e => setCommentInputs(prev => ({ ...prev, [r.id]: e.target.value }))}
                                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitComment(r.id); } }}
                                placeholder={t('reflections.commentPlaceholder')}
                                className="flex-1 text-sm rounded-lg border border-input bg-background px-3 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              />
                              <Button
                                aria-label={t('reflections.sendComment')} title={t('reflections.sendComment')}
                                size="sm"
                                variant="outline"
                                onClick={() => submitComment(r.id)}
                                disabled={!(commentInputs[r.id] ?? '').trim()}
                              >
                                <SendIcon className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )
                }
              </div>
              );
            })}
          </div>
        </div>
        );
      })}
    </div>
  );
}

// ─── ReviewsTab ──────────────────────────────────────────────────────────────
type ReviewRow = {
  id: string;
  user_id: string | null;
  course_id: string | null;
  service_id: string | null;
  display_name: string;
  display_title: string | null;
  rating: number | null;
  review_text: string;
  status: 'draft' | 'pending' | 'approved' | 'hidden';
  source: string;
  submitted_at: string | null;
  approved_at: string | null;
  created_at: string;
  profiles: { name: string | null; email: string | null } | null;
  courses: { title: string } | null;
  services: { title: string } | null;
};

const REVIEW_SOURCES = ['e-post', 'linkedin', 'muntligt', 'annan'] as const;

// readOnly = instructor: sees reviews for their own courses, but cannot approve, hide,
// add or delete. RLS is the boundary (SELECT only); this is hiding of the controls.
function ReviewsTab({ courses, services, readOnly = false }: { courses: Course[]; services: { id: string; title: string }[]; readOnly?: boolean }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const sourceLabel = (s: string) => t(`reviews.source.${s}`, { defaultValue: s });
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>('pending');
  const [typeFilter, setTypeFilter] = useState<'all' | 'course' | 'service'>('all');
  const [sortBy, setSortBy] = useState<'date' | 'product' | 'user'>('date');
  const [filterCourseId, setFilterCourseId] = useState<string>('all');
  const [filterServiceId, setFilterServiceId] = useState<string>('all');
  const [filterUserId, setFilterUserId] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [addName, setAddName] = useState('');
  const [addTitle, setAddTitle] = useState('');
  const [addRating, setAddRating] = useState<number>(5);
  const [addText, setAddText] = useState('');
  const [addSource, setAddSource] = useState('e-post');
  const [addProductType, setAddProductType] = useState<'service' | 'course'>('service');
  const [addProductId, setAddProductId] = useState('');
  const [addSaving, setAddSaving] = useState(false);
  const { guard } = useUnsavedForm({ addName, addTitle, addRating, addText, addSource, addProductType, addProductId }, { open: showAddForm });
  const closeAddForm = () => {
    setShowAddForm(false);
    setAddName(''); setAddTitle(''); setAddRating(5); setAddText('');
    setAddSource('e-post'); setAddProductType('service'); setAddProductId('');
  };

  const courseIdsKey = courses.map(c => c.id).join(',');
  const { data: rawReviews = [], isLoading } = useQuery({
    queryKey: ['admin-reviews', statusFilter, readOnly, readOnly ? courseIdsKey : null],
    queryFn: async () => {
      if (readOnly && courses.length === 0) return [] as ReviewRow[];
      // Instructors do not read profiles (the name is in display_name) and only see course reviews.
      let q = supabase
        .from('reviews')
        .select(readOnly
          ? 'id, user_id, course_id, service_id, display_name, display_title, rating, review_text, status, source, submitted_at, approved_at, created_at, courses(title), services(title)'
          : 'id, user_id, course_id, service_id, display_name, display_title, rating, review_text, status, source, submitted_at, approved_at, created_at, profiles(name, email), courses(title), services(title)')
        .order('created_at', { ascending: false });
      // reviews_select also gives approved reviews from other courses and own rows: restrict to own courses.
      if (readOnly) q = q.in('course_id', courses.map(c => c.id)).in('status', ['pending', 'approved']);
      if (statusFilter !== 'all') q = q.eq('status', statusFilter as 'draft' | 'pending' | 'approved' | 'hidden');
      const { data } = await q;
      // select() with a conditional column list cannot be type-parsed by supabase-js (ParserError), hence unknown.
      return (data ?? []) as unknown as ReviewRow[];
    },
  });

  // Build unique user list from fetched reviews for the user filter dropdown
  const uniqueUsers = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of rawReviews) {
      if (!r.user_id) continue; // imported reviews without an account
      if (!seen.has(r.user_id)) {
        const profileName = r.profiles?.name;
        const label = profileName ? `${profileName} (${r.display_name})` : r.display_name ?? r.user_id;
        seen.set(r.user_id, label);
      }
    }
    return Array.from(seen.entries()).sort((a, b) => a[1].localeCompare(b[1], 'sv'));
  }, [rawReviews]);

  const addReview = async () => {
    if (!addName.trim() || !addText.trim() || !addProductId) return;
    setAddSaving(true);
    const row: TablesInsert<'reviews'> = {
      display_name: addName.trim(),
      display_title: addTitle.trim() || null,
      rating: addRating,
      review_text: addText.trim(),
      source: addSource,
      status: 'approved',
      approved_at: new Date().toISOString(),
    };
    if (addProductType === 'service') row.service_id = addProductId;
    else row.course_id = addProductId;
    const { error } = await supabase.from('reviews').insert(row);
    setAddSaving(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    queryClient.invalidateQueries({ queryKey: ['admin-reviews'] });
    closeAddForm();
  };

  const hasFilters = typeFilter !== 'all' || filterCourseId !== 'all' || filterServiceId !== 'all' || filterUserId !== 'all';

  const reviews = [...rawReviews]
    .filter(r => typeFilter === 'all' || (typeFilter === 'course' ? r.course_id !== null : r.service_id !== null))
    .filter(r => filterCourseId === 'all' || r.course_id === filterCourseId)
    .filter(r => filterServiceId === 'all' || r.service_id === filterServiceId)
    .filter(r => filterUserId === 'all' || (r.user_id ?? '') === filterUserId)
    .sort((a, b) => {
      if (sortBy === 'product') {
        const ta = a.courses?.title ?? a.services?.title ?? '';
        const tb = b.courses?.title ?? b.services?.title ?? '';
        return ta.localeCompare(tb, 'sv');
      }
      if (sortBy === 'user') {
        return (a.display_name ?? '').localeCompare(b.display_name ?? '', 'sv');
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const clearFilters = () => { setTypeFilter('all'); setFilterCourseId('all'); setFilterServiceId('all'); setFilterUserId('all'); };

  const setStatus = async (id: string, status: 'approved' | 'hidden' | 'pending') => {
    const patch: { status: typeof status; approved_at?: string } = { status };
    if (status === 'approved') patch.approved_at = new Date().toISOString();
    await supabase.from('reviews').update(patch).eq('id', id);
    queryClient.invalidateQueries({ queryKey: ['admin-reviews', statusFilter] });
  };

  const renderStars = (rating: number | null) => {
    if (!rating) return <span className="text-xs text-muted-foreground">–</span>;
    return (
      <StarRating value={rating} className="w-3.5 h-3.5" />
    );
  };

  return (
    <div className="space-y-4">
      {readOnly && (
        <p className="text-xs text-muted-foreground">{t('reviews.readOnlyHint')}</p>
      )}
      {/* ── Add imported review ── */}
      {!readOnly && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => (showAddForm ? guard(closeAddForm) : setShowAddForm(true))}>
            <Plus className="w-4 h-4 mr-1.5" />
            {t('reviews.addManually')}
          </Button>
        </div>
      )}

      {!readOnly && showAddForm && (
        <div className="bg-card border border-border rounded-xl p-5 space-y-4">
          <h3 className="font-medium text-sm text-foreground">{t('reviews.importedTitle')}</h3>
          <p className="text-xs text-muted-foreground -mt-2">
            {t('reviews.importedHint')}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="admin-name-required" className="text-xs font-medium text-muted-foreground">{t('reviews.nameRequired')}</label>
              <input
                id="admin-name-required"
                value={addName}
                onChange={e => setAddName(e.target.value)}
                placeholder={t('reviews.displayName')}
                className="w-full border border-input rounded-lg px-3 py-1.5 text-sm bg-background text-foreground"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="admin-title-optional" className="text-xs font-medium text-muted-foreground">{t('reviews.titleOptional')}</label>
              <input
                id="admin-title-optional"
                value={addTitle}
                onChange={e => setAddTitle(e.target.value)}
                placeholder={t('reviews.titlePlaceholder')}
                className="w-full border border-input rounded-lg px-3 py-1.5 text-sm bg-background text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="admin-applies-to" className="text-xs font-medium text-muted-foreground">{t('reviews.appliesTo')}</label>
              <div className="flex gap-2">
                <select
                  id="admin-applies-to"
                  value={addProductType}
                  onChange={e => { setAddProductType(e.target.value as 'service' | 'course'); setAddProductId(''); }}
                  className="border border-input rounded-lg px-3 py-1.5 text-sm bg-background text-foreground"
                >
                  <option value="service">{t('users.modeService')}</option>
                  <option value="course">{t('users.modeCourse')}</option>
                </select>
                <select
                  aria-label={t(addProductType === 'service' ? 'users.pickService' : 'users.pickCourse')}
                  value={addProductId}
                  onChange={e => setAddProductId(e.target.value)}
                  className="flex-1 border border-input rounded-lg px-3 py-1.5 text-sm bg-background text-foreground"
                >
                  <option value="">{t('common.pickPlaceholder')}</option>
                  {addProductType === 'service'
                    ? services.map(s => <option key={s.id} value={s.id}>{s.title}</option>)
                    : courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)
                  }
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="admin-source-required" className="text-xs font-medium text-muted-foreground">{t('reviews.sourceRequired')}</label>
              <select
                id="admin-source-required"
                value={addSource}
                onChange={e => setAddSource(e.target.value)}
                className="w-full border border-input rounded-lg px-3 py-1.5 text-sm bg-background text-foreground"
              >
                {REVIEW_SOURCES.map(s => <option key={s} value={s}>{sourceLabel(s)}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">{t('reviews.rating')}</p>
            <StarRatingInput value={addRating} onChange={setAddRating} />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-text-required" className="text-xs font-medium text-muted-foreground">{t('reviews.textRequired')}</label>
            <textarea
              id="admin-text-required"
              value={addText}
              onChange={e => setAddText(e.target.value)}
              rows={4}
              placeholder={t('reviews.textPlaceholder')}
              className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground resize-none"
            />
          </div>

          <div className="flex gap-2 justify-end">
            <Button size="sm" variant="outline" onClick={() => guard(closeAddForm)}>{t('common.cancel')}</Button>
            <Button
              size="sm"
              disabled={!addName.trim() || !addText.trim() || !addProductId || addSaving}
              onClick={addReview}
            >
              {addSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : null}
              {t('reviews.saveApprove')}
            </Button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <label htmlFor="admin-status-label" className="text-sm font-medium text-muted-foreground">{t('reviews.statusLabel')}</label>
          <select
            id="admin-status-label"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
          >
            <option value="all">{t('common.all')}</option>
            <option value="pending">{t('reviews.status.pending')}</option>
            <option value="approved">{t('reviews.filterApproved')}</option>
            {!readOnly && <option value="hidden">{t('reviews.filterHidden')}</option>}
            {!readOnly && <option value="draft">{t('reviews.filterDrafts')}</option>}
          </select>
        </div>
        {!readOnly && <div className="flex items-center gap-2">
          <label htmlFor="admin-type-label" className="text-sm font-medium text-muted-foreground">{t('reviews.typeLabel')}</label>
          <select
            id="admin-type-label"
            value={typeFilter}
            onChange={e => { setTypeFilter(e.target.value as 'all' | 'course' | 'service'); setFilterCourseId('all'); setFilterServiceId('all'); }}
            className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
          >
            <option value="all">{t('common.all')}</option>
            <option value="course">{t('csv.courses')}</option>
            <option value="service">{t('csv.services')}</option>
          </select>
        </div>}
        {(typeFilter === 'all' || typeFilter === 'course') && courses.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="admin-course-label-2" className="text-sm font-medium text-muted-foreground">{t('reflections.courseLabel')}</label>
            <select
              id="admin-course-label-2"
              value={filterCourseId}
              onChange={e => setFilterCourseId(e.target.value)}
              className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground max-w-[180px]"
            >
              <option value="all">{t('users.allCourses')}</option>
              {courses.map(c => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </div>
        )}
        {!readOnly && (typeFilter === 'all' || typeFilter === 'service') && services.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="admin-service-label" className="text-sm font-medium text-muted-foreground">{t('reviews.serviceLabel')}</label>
            <select
              id="admin-service-label"
              value={filterServiceId}
              onChange={e => setFilterServiceId(e.target.value)}
              className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground max-w-[180px]"
            >
              <option value="all">{t('users.allServices')}</option>
              {services.map(s => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-center gap-2">
          <label htmlFor="admin-user-label" className="text-sm font-medium text-muted-foreground">{t('reviews.userLabel')}</label>
          <select
            id="admin-user-label"
            value={filterUserId}
            onChange={e => setFilterUserId(e.target.value)}
            className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground max-w-[180px]"
          >
            <option value="all">{t('users.modeAll')}</option>
            {uniqueUsers.map(([uid, label]) => (
              <option key={uid} value={uid}>{label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="admin-sort-label" className="text-sm font-medium text-muted-foreground">{t('reviews.sortLabel')}</label>
          <select
            id="admin-sort-label"
            value={sortBy}
            onChange={e => setSortBy(e.target.value as 'date' | 'product' | 'user')}
            className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground"
          >
            <option value="date">{t('csv.date')}</option>
            <option value="product">{t('reviews.product')}</option>
            <option value="user">{t('reviews.user')}</option>
          </select>
        </div>
        {hasFilters && (
          <button
            onClick={clearFilters}
            className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors"
          >
            {t('reviews.clearFilters')}
          </button>
        )}
      </div>

      <div className="bg-card border border-border rounded-xl card-shadow overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : reviews.length === 0 ? (
          <div className="p-8 text-center">
            <Star className="w-10 h-10 mx-auto mb-3 text-muted-foreground/30" />
            <p className="text-muted-foreground">
              {hasFilters ? t('reviews.noneMatchFilters') : t('reviews.noneWithStatus')}
            </p>
            {hasFilters && (
              <button
                onClick={clearFilters}
                className="mt-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors"
              >
                {t('reviews.clearFilters')}
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {reviews.map(r => (
              <div key={r.id}>
                <div
                  className="flex items-center gap-3 px-5 py-3 cursor-pointer hover:bg-muted/30 transition-colors"
                  onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm">{r.display_name}</span>
                      {r.display_title && <span className="text-xs text-muted-foreground">{r.display_title}</span>}
                      <span className="text-xs text-muted-foreground">→ {r.courses?.title ?? r.services?.title ?? '–'}</span>
                      {r.source && r.source !== 'platform' && (
                        <span className="text-xs bg-blue-500/10 text-blue-600 rounded px-1.5 py-0.5">
                          {sourceLabel(r.source)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-0.5">
                      {renderStars(r.rating)}
                      <span className="text-xs text-muted-foreground">
                        {new Date(r.created_at).toLocaleDateString(localeFor(language))}
                      </span>
                    </div>
                  </div>
                  <Badge
                    className={`text-xs border-0 ${
                      r.status === 'approved' ? 'bg-success/10 text-success' :
                      r.status === 'pending'  ? 'bg-amber-500/10 text-amber-800 dark:text-amber-400' :
                      r.status === 'hidden'   ? 'bg-muted text-muted-foreground' :
                      'bg-muted text-muted-foreground'
                    }`}
                  >
                    {t(`reviews.status.${r.status}`)}
                  </Badge>
                  {!readOnly && <div className="flex gap-1">
                    {r.status !== 'approved' && (
                      <Button aria-label={`${t('reviews.approve')}: ${r.display_name}`} size="sm" variant="ghost" className="h-7 px-2 text-success hover:text-success"
                        title={t('reviews.approve')} onClick={e => { e.stopPropagation(); setStatus(r.id, 'approved'); }}>
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {r.status !== 'hidden' && (
                      <Button aria-label={`${t('reviews.hide')}: ${r.display_name}`} size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground"
                        title={t('reviews.hide')} onClick={e => { e.stopPropagation(); setStatus(r.id, 'hidden'); }}>
                        <EyeOff className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    {r.status !== 'pending' && (
                      <Button aria-label={`${t('reviews.moveToPending')}: ${r.display_name}`} size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground"
                        title={t('reviews.moveToPending')} onClick={e => { e.stopPropagation(); setStatus(r.id, 'pending'); }}>
                        <RefreshCw className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>}
                  {expandedId === r.id ? <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" /> : <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
                </div>
                {expandedId === r.id && (
                  <div className="px-5 pb-4 bg-muted/20 border-t border-border">
                    <p className="text-sm text-foreground mt-3 whitespace-pre-wrap">{r.review_text}</p>
                    {r.source && r.source !== 'platform' ? (
                      <p className="text-xs text-muted-foreground mt-2">
                        {t('reviews.sourcePrefix')} {sourceLabel(r.source)}
                      </p>
                    ) : readOnly ? null : (
                      <p className="text-xs text-muted-foreground mt-2">
                        {t('reviews.fromPrefix')} {r.profiles?.name ?? '–'} ({r.profiles?.email ?? '–'})
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Media tab ───────────────────────────────────────────────────────────────
function MediaTab() {
  const { t } = useTranslation('admin');
  return (
    <div>
      <p className="text-sm text-muted-foreground mb-4">
        {t('media.intro')}
      </p>
      <MediaLibrary open={true} onClose={() => {}} inline />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

export default function Admin() {
  return (
    <ProtectedRoute requireCourseManager>
      <AdminContent />
    </ProtectedRoute>
  );
}
