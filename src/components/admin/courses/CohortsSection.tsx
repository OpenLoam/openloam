import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Plus, Edit, Trash2, Check, Loader2, CalendarDays } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Switch } from '@/components/ui/switch';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Tables } from '@/integrations/supabase/types';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { toast } from 'sonner';
import { countCohortEnrollments, deleteCohort } from '@/lib/cohortDeletion';
import { cohortDisplayName } from '@/lib/cohorts';
import { ACTIVE_ENROLLMENT_STATUSES } from '@/lib/enrollmentStatus';
import { SELF_PACED_COURSES_KEY } from './useSelfPacedCourseIds';

// ─── CohortsSection ──────────────────────────────────────────────────────────
export function CohortsSection({ courseId }: { courseId: string }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [showDialog, setShowDialog] = useState(false);
  const [editingCohort, setEditingCohort] = useState<CohortForEdit | null>(null);

  const { data: cohorts = [], isLoading } = useQuery({
    queryKey: ['cohorts', courseId],
    queryFn: async () => {
      const { data } = await supabase
        .from('cohorts')
        .select('id, name, start_date, end_date, drip_base, self_paced, max_participants, enrollment_open, is_default')
        .eq('course_id', courseId)
        .order('start_date', { ascending: false });
      // Fetch enrollment count per cohort
      const withCounts = await Promise.all((data ?? []).map(async (ch) => {
        const { count, error } = await supabase
          .from('enrollments')
          .select('id', { count: 'exact', head: true })
          .eq('cohort_id', ch.id)
          .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES]);
        return { ...ch, enrollment_count: error ? null : count };
      }));
      return withCounts;
    },
  });

  // Quick pick: a self-paced cohort, so a new course can be published without name and dates.
  const [creatingSelfPaced, setCreatingSelfPaced] = useState(false);
  const createSelfPaced = async () => {
    setCreatingSelfPaced(true);
    await supabase.from('cohorts').insert({
      course_id: courseId, name: '', start_date: null, end_date: null,
      drip_base: 'enrolled_at', self_paced: true,
    });
    setCreatingSelfPaced(false);
    refresh();
  };

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['cohorts', courseId] });
    queryClient.invalidateQueries({ queryKey: SELF_PACED_COURSES_KEY });
  };

  // Deleting: count first, then either explain why it can't be done or ask for confirmation.
  const [checkingId, setCheckingId] = useState<string | null>(null);
  // The dialogs' content stays after closing, since the text is still visible while they animate out.
  const [toDelete, setToDelete] = useState<CohortForEdit | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [blocked, setBlocked] = useState<{ cohort: CohortForEdit; count: number | null } | null>(null);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Where focus goes when each dialog has closed. They have no trigger, so Radix can't restore it.
  // null = nowhere, because another dialog takes over.
  const newButtonRef = useRef<HTMLButtonElement>(null);
  const clickedButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteReturnRef = useRef<HTMLButtonElement | null>(null);
  const blockedReturnRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocus = (e: Event, target: HTMLButtonElement | null) => {
    e.preventDefault();
    if (target) (target.isConnected ? target : newButtonRef.current)?.focus();
  };

  const openDelete = (cohort: CohortForEdit) => {
    deleteReturnRef.current = clickedButtonRef.current;
    setToDelete(cohort);
    setDeleteOpen(true);
  };
  const openBlocked = (cohort: CohortForEdit, count: number | null) => {
    blockedReturnRef.current = clickedButtonRef.current;
    setBlocked({ cohort, count });
    setBlockedOpen(true);
  };

  const askDelete = async (cohort: CohortForEdit, button: HTMLButtonElement) => {
    if (checkingId !== null) return;
    clickedButtonRef.current = button;
    setCheckingId(cohort.id);
    try {
      const count = await countCohortEnrollments(cohort.id);
      if (count > 0) openBlocked(cohort, count);
      else openDelete(cohort);
    } catch (e) {
      toast.error(t('cohorts.countFailed', { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setCheckingId(null);
    }
  };

  const confirmDelete = async (cohort: CohortForEdit) => {
    setDeleting(true);
    try {
      const result = await deleteCohort(cohort.id);
      if (result.status === 'in_use') {
        deleteReturnRef.current = null;
        openBlocked(cohort, result.count);
      } else if (result.status === 'deleted' || result.status === 'not_deleted') {
        // The row, and its button, disappear when the list has been fetched again.
        deleteReturnRef.current = newButtonRef.current;
        if (result.status === 'not_deleted') toast.error(t('cohorts.notDeleted'));
      } else if (result.status === 'error') toast.error(t('cohorts.deleteFailed', { msg: result.message || t('common.unknownError') }));
    } catch (e) {
      toast.error(t('cohorts.deleteFailed', { msg: (e instanceof Error ? e.message : String(e)) || t('common.unknownError') }));
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
      refresh();
    }
  };

  const nameOf = (cohort: CohortForEdit | undefined | null) => (cohort ? cohortDisplayName(cohort, t('cohorts.selfPaced')) : '');

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
          <CalendarDays className="w-3.5 h-3.5" />
          {t('cohorts.title')}
        </h4>
        <Button ref={newButtonRef} variant="outline" size="sm" onClick={() => { setEditingCohort(null); setShowDialog(true); }}>
          <Plus className="w-3.5 h-3.5 mr-1.5" />
          {t('cohorts.new')}
        </Button>
      </div>
      {isLoading ? (
        <div className="py-2"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
      ) : cohorts.length === 0 ? (
        <div className="flex items-center gap-3 flex-wrap">
          <p className="text-xs text-muted-foreground">{t('cohorts.none')} {t('cohorts.quickSelfPacedHint')}</p>
          <Button variant="outline" size="sm" onClick={createSelfPaced} disabled={creatingSelfPaced}>
            {creatingSelfPaced ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
            {t('cohorts.quickSelfPaced')}
          </Button>
        </div>
      ) : (
        <div className="space-y-1.5">
          {cohorts.map((ch) => (
            <div key={ch.id} className="flex items-center gap-3 bg-background border border-border rounded-lg px-3 py-2 text-sm">
              <CalendarDays className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <span className="font-medium">{cohortDisplayName(ch, t('cohorts.selfPaced'))}</span>
                {ch.is_default && <span className="ml-2 text-xs text-muted-foreground">{t('cohorts.default')}</span>}
                <span className="ml-2 text-xs text-muted-foreground">
                  {ch.self_paced ? '' : `${ch.start_date ?? ''}${ch.end_date ? ` – ${ch.end_date}` : ''}`}
                </span>
              </div>
              {ch.enrollment_count !== null && (
                <span className="text-xs text-muted-foreground">{t('courses.participantCount', { count: ch.enrollment_count })}</span>
              )}
              <Badge variant="secondary" className="text-xs">
                {ch.self_paced ? t('cohorts.selfPaced') : ch.drip_base === 'cohort_start' ? t('cohorts.sharedStart') : t('cohorts.individual')}
              </Badge>
              {ch.enrollment_open ? (
                <Badge className="bg-success/10 text-success border-0 text-xs">{t('cohorts.open')}</Badge>
              ) : (
                <Badge variant="secondary" className="text-xs">{t('cohorts.closed')}</Badge>
              )}
              <Button aria-label={`${t('cohorts.edit')}: ${cohortDisplayName(ch, t('cohorts.selfPaced'))}`} title={t('cohorts.edit')} variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => { setEditingCohort(ch); setShowDialog(true); }}>
                <Edit className="w-3.5 h-3.5" />
              </Button>
              {!ch.is_default && (
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" aria-busy={checkingId === ch.id} aria-label={t('cohorts.deleteLabel', { name: nameOf(ch) })} onClick={(e) => askDelete(ch, e.currentTarget)}>
                  {checkingId === ch.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <CohortDialog
        open={showDialog}
        onClose={() => setShowDialog(false)}
        courseId={courseId}
        cohort={editingCohort}
        onSaved={refresh}
      />
      <AlertDialog open={deleteOpen} onOpenChange={(o) => { if (!o && !deleting) setDeleteOpen(false); }}>
        <AlertDialogContent onCloseAutoFocus={(e) => restoreFocus(e, deleteReturnRef.current)}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('cohorts.deleteTitle', { name: nameOf(toDelete) })}</AlertDialogTitle>
            <AlertDialogDescription>{t('cohorts.confirmDelete')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(e) => { e.preventDefault(); if (toDelete && deleteOpen) void confirmDelete(toDelete); }}>
              {deleting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={blockedOpen} onOpenChange={setBlockedOpen}>
        <AlertDialogContent onCloseAutoFocus={(e) => restoreFocus(e, blockedReturnRef.current)}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('cohorts.blockedTitle', { name: nameOf(blocked?.cohort) })}</AlertDialogTitle>
            <AlertDialogDescription>
              {blocked?.count ? t('cohorts.blockedCount', { count: blocked.count }) : t('cohorts.blockedUnknown')}
              {' '}
              {blocked?.cohort.enrollment_open ? t('cohorts.blockedClose') : t('cohorts.blockedAlreadyClosed')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              if (!blocked) return;
              blockedReturnRef.current = null;
              setEditingCohort(blocked.cohort);
              setShowDialog(true);
            }}>
              {t('cohorts.edit')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export type CohortForEdit = Pick<Tables<'cohorts'>, 'id' | 'name' | 'start_date' | 'end_date' | 'drip_base' | 'self_paced' | 'max_participants' | 'enrollment_open'>;

export function CohortDialog({ open, onClose, courseId, cohort, onSaved }: {
  open: boolean; onClose: () => void; courseId: string; cohort: CohortForEdit | null; onSaved: () => void;
}) {
  const { t } = useTranslation('admin');
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [dripBase, setDripBase] = useState<'cohort_start' | 'enrolled_at'>('cohort_start');
  const [selfPaced, setSelfPaced] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState('');
  const [enrollmentOpen, setEnrollmentOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const { guard, loaded } = useUnsavedForm(
    { name, startDate, endDate, dripBase, selfPaced, maxParticipants, enrollmentOpen }, { open },
  );

  useEffect(() => {
    if (open) {
      setName(cohort?.name ?? '');
      setStartDate(cohort?.start_date ?? '');
      setEndDate(cohort?.end_date ?? '');
      setDripBase(cohort?.drip_base === 'enrolled_at' ? 'enrolled_at' : 'cohort_start');
      setSelfPaced(cohort?.self_paced ?? false);
      setMaxParticipants(cohort?.max_participants ? String(cohort.max_participants) : '');
      setEnrollmentOpen(cohort?.enrollment_open ?? true);
      setError('');
      loaded();
    }
  }, [open, cohort, loaded]);

  const handleSave = async () => {
    if (!selfPaced && (!name.trim() || !startDate)) { setError(t('cohorts.nameDateRequired')); return; }
    setSaving(true);
    const payload = {
      course_id: courseId,
      name: name.trim(),
      start_date: selfPaced ? null : startDate,
      end_date: selfPaced ? null : (endDate || null),
      drip_base: selfPaced ? 'enrolled_at' : dripBase,
      self_paced: selfPaced,
      max_participants: maxParticipants ? parseInt(maxParticipants) : null,
      enrollment_open: enrollmentOpen,
    };
    let err;
    if (cohort) {
      ({ error: err } = await supabase.from('cohorts').update(payload).eq('id', cohort.id));
    } else {
      ({ error: err } = await supabase.from('cohorts').insert(payload));
    }
    setSaving(false);
    if (err) { setError(err.message); return; }
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && guard(onClose)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{cohort ? t('cohorts.edit') : t('cohorts.newCourseCohort')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="cohorts-section-name">{t('csv.name')}</Label>
            <Input id="cohorts-section-name" value={name} onChange={e => setName(e.target.value)} placeholder={selfPaced ? t('cohorts.selfPacedPlaceholder') : t('cohorts.namePlaceholder')} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <Switch checked={selfPaced} onCheckedChange={setSelfPaced} id="cohort-self-paced" />
              <Label htmlFor="cohort-self-paced" className="cursor-pointer">{t('cohorts.selfPacedOption')}</Label>
            </div>
            {selfPaced && <p className="text-xs text-muted-foreground">{t('cohorts.selfPacedHint')}</p>}
          </div>
          {!selfPaced && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohorts-section-start-date">{t('cohorts.startDate')}</Label>
              <Input id="cohorts-section-start-date" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cohorts-section-end-date">{t('cohorts.endDate')}</Label>
              <Input id="cohorts-section-end-date" type="date" value={endDate} onChange={e => setEndDate(e.target.value)} />
            </div>
          </div>
          )}
          {!selfPaced && (
          <div className="space-y-1.5">
            <Label htmlFor="cohorts-section-drip-base">{t('cohorts.dripBase')}</Label>
            <select
              id="cohorts-section-drip-base"
              value={dripBase}
              onChange={e => setDripBase(e.target.value as 'cohort_start' | 'enrolled_at')}
              className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-background text-foreground"
            >
              <option value="cohort_start">{t('cohorts.dripCohortStart')}</option>
              <option value="enrolled_at">{t('cohorts.dripEnrolledAt')}</option>
            </select>
            <p className="text-xs text-muted-foreground">
              {t('cohorts.dripBaseHint')}
            </p>
          </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cohorts-section-max-participants">{t('cohorts.maxParticipants')}</Label>
              <Input id="cohorts-section-max-participants" type="number" min="1" value={maxParticipants} onChange={e => setMaxParticipants(e.target.value)} placeholder={t('cohorts.unlimited')} />
            </div>
            <div className="flex items-center gap-3 pt-6">
              <Switch checked={enrollmentOpen} onCheckedChange={setEnrollmentOpen} id="enroll-open" />
              <Label htmlFor="enroll-open" className="cursor-pointer">{t('cohorts.enrollmentOpen')}</Label>
            </div>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => guard(onClose)}>{t('common.cancel')}</Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
