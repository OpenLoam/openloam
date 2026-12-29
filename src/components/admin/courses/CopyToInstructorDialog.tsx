import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { copyCourseToInstructor } from '@/lib/courseExport/duplicate';
import { untilDone } from '@/lib/unsavedChanges';
import { INSTRUCTORS_QUERY_KEY, type InstructorProfile } from '@/hooks/useInstructors';

/**
 * Admin (team mode): copy a course to an instructor. The copy gets the same title,
 * becomes unpublished and unlisted, and only the chosen instructor is linked.
 */
export function CopyToInstructorDialog({
  course, instructors, onClose,
}: {
  course: { id: string; title: string } | null;
  instructors: InstructorProfile[];
  onClose: () => void;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (course) setPick(''); }, [course]);

  const label = (p: InstructorProfile) => p.name || p.email || p.id;

  const copy = async () => {
    const instructor = instructors.find(p => p.id === pick);
    if (!course || !instructor) return;
    setBusy(true);
    try {
      await untilDone(copyCourseToInstructor(course.id, instructor));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-courses'] }),
        queryClient.invalidateQueries({ queryKey: INSTRUCTORS_QUERY_KEY }),
      ]);
      toast.success(t('courses.copyToInstructor.done', { name: label(instructor) }));
      onClose();
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={!!course} onOpenChange={o => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">{t('courses.copyToInstructor.title')}</DialogTitle>
          <DialogDescription>{t('courses.copyToInstructor.description', { title: course?.title ?? '' })}</DialogDescription>
        </DialogHeader>
        {instructors.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('instructor.noInstructorsHint')}</p>
        ) : (
          <label className="block text-sm">
            <span className="block font-medium mb-1.5">{t('courses.copyToInstructor.pickLabel')}</span>
            <select
              className="w-full border border-input rounded-lg px-2.5 py-2 text-sm bg-card text-foreground"
              value={pick}
              onChange={e => setPick(e.target.value)}
            >
              <option value="">{t('instructor.pick')}</option>
              {instructors.map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}
            </select>
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
          <Button onClick={copy} disabled={!pick || busy}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <UserPlus className="w-4 h-4 mr-2" />}
            {t('courses.copyToInstructor.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
