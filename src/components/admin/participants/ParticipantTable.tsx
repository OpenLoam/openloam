import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Award, Check, Copy, FileDown, Loader2, Mail, Undo2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { cohortDisplayName } from '@/lib/cohorts';
import { fetchParticipants } from '@/lib/instructorScope';
import { enrollmentAction, setEnrollmentRemoved } from '@/lib/enrollmentRemoval';
import { downloadCsv, slugForFile } from '@/lib/csv';
import {
  bulkTargets, DEFAULT_FILTERS, filterParticipants, INACTIVE_DAY_OPTIONS, participantsCsvRows,
  progressState, sortParticipants, type ParticipantFilters, type ParticipantRow, type ParticipantSort,
} from '@/lib/participants';
import { EnrollmentActionDialog, type EnrollmentTarget } from '@/components/admin/EnrollmentActionDialog';
import { AddParticipantsDialog } from '@/components/admin/AddParticipantsDialog';
import { BulkEnrollmentDialog } from './BulkEnrollmentDialog';
import { BulkEmailDialog } from './BulkEmailDialog';
import { CertificateDialog, type CertificateTarget } from './CertificateDialog';
import { fetchCourseCertificates } from '@/lib/certificates/store';
import { isActiveEnrollment } from '@/lib/enrollmentStatus';
import { Button } from '@/components/ui/button';
import { PARTICIPANT_QUERY_KEYS } from './queryKeys';

const selectClass = 'border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground';

/**
 * The participant table for a course, shared by admin (Admin → Deltagare → Kurs) and instructors.
 * Data via get_my_participants (admin or the course's instructor), progress from lesson_progress and
 * cohorts from cohorts; both readable by the course's instructors via RLS. Filters, selection and
 * bulk actions (email, remove, restore, export). Last login exists only for admin.
 */
export function ParticipantTable({ courseId, courseTitle, isAdmin, lastSignInOf }: {
  courseId: string;
  courseTitle: string;
  isAdmin: boolean;
  lastSignInOf?: (userId: string) => string | null;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const locale = localeFor(language);
  const queryClient = useQueryClient();

  const [filters, setFilters] = useState<ParticipantFilters>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<ParticipantSort>('newest');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<'email' | 'remove' | 'restore' | null>(null);
  const [target, setTarget] = useState<EnrollmentTarget | null>(null);
  const [certificateFor, setCertificateFor] = useState<CertificateTarget | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  // New course ⇒ new filters and nothing selected.
  useEffect(() => { setFilters(DEFAULT_FILTERS); setSelected(new Set()); }, [courseId]);

  const { data: participants = [], isLoading } = useQuery({
    queryKey: ['course-participants', courseId, 'list'],
    queryFn: () => fetchParticipants(courseId),
  });

  const { data: cohorts = [] } = useQuery({
    queryKey: ['course-participants', courseId, 'cohorts'],
    queryFn: async () => {
      const { data } = await supabase.from('cohorts').select('id, name, start_date, self_paced')
        .eq('course_id', courseId).order('start_date', { ascending: false });
      return data ?? [];
    },
  });

  const { data: progress } = useQuery({
    queryKey: ['course-participants', courseId, 'progress'],
    queryFn: async () => {
      const byUser: Record<string, { done: number; last: string | null }> = {};
      const { data: mods } = await supabase.from('modules').select('id').eq('course_id', courseId);
      const moduleIds = (mods ?? []).map((m) => m.id);
      if (!moduleIds.length) return { total: 0, byUser };
      const { data: lessons } = await supabase.from('lessons').select('id').in('module_id', moduleIds);
      const lessonIds = (lessons ?? []).map((l) => l.id);
      if (!lessonIds.length) return { total: 0, byUser };
      const { data: rows } = await supabase.from('lesson_progress').select('user_id, completed_at').in('lesson_id', lessonIds);
      for (const r of rows ?? []) {
        const cur = byUser[r.user_id] ?? { done: 0, last: null };
        cur.done++;
        if (!cur.last || r.completed_at > cur.last) cur.last = r.completed_at;
        byUser[r.user_id] = cur;
      }
      return { total: lessonIds.length, byUser };
    },
  });

  // Live seat reservations for ongoing card purchases.
  const { data: reservations } = useQuery({
    queryKey: ['course-participants', courseId, 'reservations'],
    queryFn: async () => {
      const map = new Map<string, string>();
      const { data } = await supabase.from('enrollments').select('user_id, seat_reserved_until')
        .eq('course_id', courseId).eq('payment_status', 'pending');
      for (const r of data ?? []) if (r.seat_reserved_until) map.set(r.user_id, r.seat_reserved_until);
      return map;
    },
  });

  const { data: certificates } = useQuery({
    queryKey: ['course-participants', courseId, 'certificates'],
    queryFn: () => fetchCourseCertificates(courseId),
  });

  const total = progress?.total ?? 0;
  const cohortName = useMemo(() => {
    const m = new Map<string, string>();
    for (const ch of cohorts) m.set(ch.id, cohortDisplayName(ch, t('cohorts.selfPaced')));
    return m;
  }, [cohorts, t]);

  const rows: ParticipantRow[] = useMemo(() => participants.map((p) => ({
    userId: p.user_id,
    name: p.name,
    email: p.email,
    enrolledAt: p.enrolled_at,
    status: p.payment_status,
    cohortId: p.cohort_id,
    cohortName: p.cohort_id ? cohortName.get(p.cohort_id) ?? null : null,
    lessonsDone: progress?.byUser[p.user_id]?.done ?? 0,
    lastLessonAt: progress?.byUser[p.user_id]?.last ?? null,
    seatReservedUntil: reservations?.get(p.user_id) ?? null,
  })), [participants, cohortName, progress, reservations]);

  const visible = useMemo(
    () => sortParticipants(filterParticipants(rows, filters, total), sort, locale),
    [rows, filters, total, sort, locale],
  );
  const selectedRows = useMemo(() => visible.filter((r) => selected.has(r.userId)), [visible, selected]);
  const allSelected = visible.length > 0 && selectedRows.length === visible.length;
  const someSelected = selectedRows.length > 0 && !allSelected;
  const headerBox = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headerBox.current) headerBox.current.indeterminate = someSelected; }, [someSelected]);

  const filtered = filters.cohortId !== 'all' || filters.status !== 'all' || filters.progress !== 'all'
    || filters.inactiveDays !== null || filters.search.trim() !== '';

  const invalidate = () => {
    for (const key of PARTICIPANT_QUERY_KEYS) queryClient.invalidateQueries({ queryKey: [key] });
  };

  const change = useMutation({
    mutationFn: (tg: EnrollmentTarget) => setEnrollmentRemoved(tg.action, tg.courseId, tg.userId),
    onSuccess: (_d, tg) => {
      setTarget(null);
      toast.success(tg.action === 'remove' ? t('enrollment.removedToast') : t('enrollment.restoredToast'));
      invalidate();
    },
  });

  const toggle = (userId: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(userId)) next.delete(userId); else next.add(userId);
    return next;
  });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.userId)));

  const statusLabel = (s: string) => t(`instructor.status.${s}`, { defaultValue: s });
  const exportRows = (list: ParticipantRow[]) => {
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`kurs-${slugForFile(courseTitle) || 'deltagare'}-${today}.csv`, participantsCsvRows(list, total, {
      name: t('csv.name'), email: t('csv.email'), status: t('participants.status'), cohort: t('csv.cohort'),
      lessonsDone: t('csv.lessonsDone'), lessonsTotal: t('csv.lessonsTotal'), progressPct: t('csv.progressPct'),
      signedUp: t('csv.signedUp'), lastActivity: t('participants.lastActivity'),
    }, statusLabel));
  };

  const copyEmail = (email: string) => {
    void navigator.clipboard.writeText(email);
    setCopied(email);
    setTimeout(() => setCopied(null), 2000);
  };

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString(locale) : '–');
  const set = <K extends keyof ParticipantFilters>(k: K, v: ParticipantFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  const emailCount = bulkTargets(selectedRows, 'email').length;
  const removeCount = bulkTargets(selectedRows, 'remove').length;
  const restoreCount = bulkTargets(selectedRows, 'restore').length;

  return (
    <div className="space-y-3">
      {/* ── Filter ──────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        {cohorts.length > 1 && (
          <select className={selectClass} value={filters.cohortId} onChange={(e) => set('cohortId', e.target.value)} aria-label={t('csv.cohort')}>
            <option value="all">{t('users.allCohorts')}</option>
            {cohorts.map((ch) => <option key={ch.id} value={ch.id}>{cohortName.get(ch.id)}</option>)}
          </select>
        )}
        <select className={selectClass} value={filters.status} onChange={(e) => set('status', e.target.value as ParticipantFilters['status'])} aria-label={t('participants.status')}>
          <option value="all">{t('participants.filters.statusAll')}</option>
          <option value="active">{t('participants.filters.statusActive')}</option>
          <option value="removed">{t('participants.filters.statusRemoved')}</option>
          <option value="other">{t('participants.filters.statusOther')}</option>
        </select>
        {total > 0 && (
          <select className={selectClass} value={filters.progress} onChange={(e) => set('progress', e.target.value as ParticipantFilters['progress'])} aria-label={t('users.progress')}>
            <option value="all">{t('participants.filters.progressAll')}</option>
            <option value="notStarted">{t('participants.filters.notStarted')}</option>
            <option value="inProgress">{t('participants.filters.inProgress')}</option>
            <option value="completed">{t('participants.filters.completed')}</option>
          </select>
        )}
        <select
          className={selectClass}
          value={filters.inactiveDays ?? ''}
          onChange={(e) => set('inactiveDays', e.target.value ? Number(e.target.value) : null)}
          aria-label={t('participants.lastActivity')}
        >
          <option value="">{t('participants.filters.inactiveAny')}</option>
          {INACTIVE_DAY_OPTIONS.map((d) => <option key={d} value={d}>{t('participants.filters.inactiveDays', { count: d })}</option>)}
        </select>
        <select className={selectClass} value={sort} onChange={(e) => setSort(e.target.value as ParticipantSort)} aria-label={t('participants.sort')}>
          <option value="newest">{t('users.sortSignedUpNewest')}</option>
          <option value="oldest">{t('users.sortSignedUpOldest')}</option>
          <option value="name">{t('participants.filters.sortName')}</option>
          <option value="activity">{t('participants.lastActivity')}</option>
        </select>
        <input
          type="search"
          aria-label={t('users.searchPlaceholder')}
          placeholder={t('users.searchPlaceholder')}
          value={filters.search}
          onChange={(e) => set('search', e.target.value)}
          className="border border-input rounded-lg px-3 py-1.5 text-sm bg-card text-foreground w-48 placeholder:text-muted-foreground"
        />
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => setFilters(DEFAULT_FILTERS)}>{t('participants.filters.reset')}</Button>
        )}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:ml-auto">
          <span className="text-sm text-muted-foreground">
            {filtered ? t('participants.shown', { shown: visible.length, total: rows.length }) : t('users.userCount', { count: rows.length })}
          </span>
          <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
            <UserPlus className="w-4 h-4 mr-2" />
            {t('addParticipants.button')}
          </Button>
          {visible.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => exportRows(visible)}>
              <FileDown className="w-4 h-4 mr-2" />
              {t('users.exportCsv')}
            </Button>
          )}
        </div>
      </div>

      {/* ── Selected ───────────────────────────────────────────────────── */}
      {selectedRows.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card card-shadow px-3 py-2" role="region" aria-label={t('participants.bulkBar')}>
          <span className="text-sm font-medium mr-1">{t('participants.selected', { count: selectedRows.length })}</span>
          <Button size="sm" variant="outline" disabled={emailCount === 0} onClick={() => setBulk('email')}>
            <Mail className="w-4 h-4 mr-2" />{t('participants.email', { count: emailCount })}
          </Button>
          <Button size="sm" variant="outline" disabled={removeCount === 0} onClick={() => setBulk('remove')}>
            <UserMinus className="w-4 h-4 mr-2" />{t('participants.remove', { count: removeCount })}
          </Button>
          {restoreCount > 0 && (
            <Button size="sm" variant="outline" onClick={() => setBulk('restore')}>
              <Undo2 className="w-4 h-4 mr-2" />{t('participants.restore', { count: restoreCount })}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => exportRows(selectedRows)}>
            <FileDown className="w-4 h-4 mr-2" />{t('participants.exportSelected')}
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected(new Set())}>
            <X className="w-4 h-4 mr-1" />{t('participants.clearSelection')}
          </Button>
        </div>
      )}

      {/* ── Table ──────────────────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-xl card-shadow overflow-x-auto">
        {isLoading ? (
          <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : rows.length === 0 || visible.length === 0 ? (
          <div className="p-8 text-center">
            <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground/30" />
            <p className="text-muted-foreground">{rows.length === 0 ? t('users.noEnrollments') : t('participants.noMatch')}</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="pl-3 sm:pl-5 pr-1 py-3 w-8">
                  <input ref={headerBox} type="checkbox" checked={allSelected} onChange={toggleAll} aria-label={t('participants.selectAll')} className="w-4 h-4 align-middle" />
                </th>
                <th className="text-left px-3 sm:px-5 py-3 font-medium text-muted-foreground">{t('csv.name')}</th>
                <th className="hidden md:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.email')}</th>
                <th className="hidden sm:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('users.progress')}</th>
                {cohorts.length > 1 && <th className="hidden md:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.cohort')}</th>}
                <th className="hidden lg:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.signedUp')}</th>
                <th className="hidden lg:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('participants.lastActivity')}</th>
                {isAdmin && lastSignInOf && <th className="hidden xl:table-cell text-left px-5 py-3 font-medium text-muted-foreground">{t('csv.lastSignIn')}</th>}
                <th className="px-3 py-3"><span className="sr-only">{t('participants.actions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.map((r) => {
                const state = progressState(r.lessonsDone, total);
                const pct = total > 0 ? Math.round((r.lessonsDone / total) * 100) : 0;
                const action = enrollmentAction(r.status);
                const label = r.name || r.email || '–';
                const certificate = certificates?.byUser.get(r.userId) ?? null;
                const hasCertificate = !!certificate && !certificate.revoked_at;
                // What the database accepts: manual ⇒ anyone active, lessons ⇒ (again) after it was withdrawn or missed.
                const canIssue = isActiveEnrollment(r.status)
                  && (certificates?.mode === 'manual' || (certificates?.mode === 'lessons' && (!!certificate || state === 'completed')));
                const certificateLabel = t(hasCertificate ? 'certificates.has' : 'certificates.issueFor', { name: label, interpolation: { escapeValue: false } });
                const reserved = r.status === 'pending' && !!r.seatReservedUntil && new Date(r.seatReservedUntil).getTime() > Date.now();
                return (
                  <tr key={r.userId} className={`${r.status === 'removed' ? 'bg-muted/40 ' : ''}${selected.has(r.userId) ? 'bg-accent/5' : ''}`}>
                    <td className="pl-3 sm:pl-5 pr-1 py-3">
                      <input type="checkbox" checked={selected.has(r.userId)} onChange={() => toggle(r.userId)}
                        aria-label={t('participants.selectRow', { name: label })} className="w-4 h-4 align-middle" />
                    </td>
                    <td className="px-3 sm:px-5 py-3 font-medium">
                      {r.name ?? '–'}
                      {r.email && <span className="md:hidden block text-xs font-normal text-muted-foreground break-all">{r.email}</span>}
                      {r.status === 'removed' && (
                        <span className="ml-2 text-xs rounded-full bg-muted px-2 py-0.5 font-normal text-muted-foreground">{t('enrollment.removedBadge')}</span>
                      )}
                      {r.status === 'invoiced' && (
                        <span className="ml-2 text-xs rounded-full bg-amber-500/10 px-2 py-0.5 font-normal text-amber-800">{t('enrollment.invoicedBadge')}</span>
                      )}
                      {reserved && (
                        <span className="ml-2 text-xs rounded-full bg-amber-500/10 px-2 py-0.5 font-normal text-amber-800">
                          {t('enrollment.reservedUntil', { time: new Date(r.seatReservedUntil!).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) })}
                        </span>
                      )}
                      {['pending', 'failed', 'refunded', 'cancelled'].includes(r.status) && !reserved && (
                        <span className="ml-2 text-xs rounded-full bg-muted px-2 py-0.5 font-normal text-muted-foreground">{statusLabel(r.status)}</span>
                      )}
                    </td>
                    <td className="hidden md:table-cell px-5 py-3 text-muted-foreground">
                      <div className="flex items-center gap-1.5">
                        {r.email ? <a href={`mailto:${r.email}`} className="hover:text-foreground transition-colors">{r.email}</a> : '–'}
                        {r.email && (
                          <button onClick={() => copyEmail(r.email!)} title={t('common.copy')} aria-label={t('common.copy')}
                            className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0">
                            {copied === r.email ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="hidden sm:table-cell px-5 py-3">
                      {state === 'none' ? (
                        <span className="text-muted-foreground text-xs">–</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          {state === 'completed' ? (
                            <Check className="w-3.5 h-3.5 text-success flex-shrink-0" />
                          ) : (
                            <div className="w-16 h-1.5 bg-muted rounded-full overflow-hidden flex-shrink-0">
                              {r.lessonsDone > 0 && <div className="h-full bg-accent rounded-full" style={{ width: `${pct}%` }} />}
                            </div>
                          )}
                          <span className={`text-xs ${state === 'completed' ? 'text-success font-medium' : 'text-muted-foreground'}`}>
                            {r.lessonsDone}/{total}
                          </span>
                        </div>
                      )}
                    </td>
                    {cohorts.length > 1 && <td className="hidden md:table-cell px-5 py-3 text-muted-foreground">{r.cohortName ?? '–'}</td>}
                    <td className="hidden lg:table-cell px-5 py-3 text-muted-foreground whitespace-nowrap">{fmt(r.enrolledAt)}</td>
                    <td className="hidden lg:table-cell px-5 py-3 text-muted-foreground whitespace-nowrap">{fmt(r.lastLessonAt)}</td>
                    {isAdmin && lastSignInOf && (
                      <td className="hidden xl:table-cell px-5 py-3 text-muted-foreground whitespace-nowrap">{fmt(lastSignInOf(r.userId))}</td>
                    )}
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      {(hasCertificate || canIssue) && (
                        <button
                          onClick={() => setCertificateFor({ userId: r.userId, label, certificate })}
                          title={certificateLabel}
                          aria-label={certificateLabel}
                          className={`${hasCertificate ? 'text-success' : 'text-muted-foreground'} hover:text-foreground transition-colors p-2 -my-1 mr-1 rounded`}
                        >
                          <Award className="w-4 h-4" />
                        </button>
                      )}
                      {action && (
                        <button
                          onClick={() => setTarget({ userId: r.userId, courseId, name: r.name, email: r.email, status: r.status, action })}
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
        )}
      </div>

      <CertificateDialog courseId={courseId} target={certificateFor} onClose={() => setCertificateFor(null)} />

      <EnrollmentActionDialog
        isAdmin={isAdmin}
        target={target}
        pending={change.isPending}
        error={change.error ? (change.error as Error).message : null}
        onConfirm={() => target && change.mutate(target)}
        onClose={() => { setTarget(null); change.reset(); }}
      />

      <BulkEnrollmentDialog
        action={bulk === 'remove' || bulk === 'restore' ? bulk : null}
        courseId={courseId}
        isAdmin={isAdmin}
        selected={selectedRows}
        onClose={() => setBulk(null)}
        onDone={() => { setBulk(null); setSelected(new Set()); invalidate(); }}
      />

      <BulkEmailDialog
        open={bulk === 'email'}
        courseId={courseId}
        isAdmin={isAdmin}
        selected={selectedRows}
        onClose={() => setBulk(null)}
        onSent={() => { setBulk(null); setSelected(new Set()); }}
      />

      <AddParticipantsDialog
        open={addOpen}
        cohorts={cohorts.map((ch) => ({ id: ch.id, label: cohortName.get(ch.id) ?? '' }))}
        defaultCohortId={filters.cohortId !== 'all' ? filters.cohortId : null}
        onClose={() => setAddOpen(false)}
        onDone={invalidate}
      />
    </div>
  );
}
