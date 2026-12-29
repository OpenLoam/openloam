import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Undo2, UserMinus } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { bulkTargets, setEnrollmentsRemoved, type ParticipantRow } from '@/lib/participants';

const PREVIEW = 8;

/** Confirmation for removing or restoring several participants. */
export function BulkEnrollmentDialog({ action, courseId, isAdmin, selected, onClose, onDone }: {
  action: 'remove' | 'restore' | null;
  courseId: string;
  isAdmin: boolean;
  selected: ParticipantRow[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation('admin');
  const targets = action ? bulkTargets(selected, action) : [];
  const notAffected = selected.length - targets.length;
  const paid = action === 'remove' ? targets.filter((r) => r.status === 'paid').length : 0;
  const isRemove = action === 'remove';

  const run = useMutation({
    mutationFn: () => setEnrollmentsRemoved(action!, courseId, targets.map((r) => r.userId)),
    onSuccess: (res) => {
      if (res.changed.length > 0) {
        toast.success(t(isRemove ? 'participants.bulk.removedToast' : 'participants.bulk.restoredToast', { count: res.changed.length }));
      }
      if (res.cohortFull > 0) toast.error(t('participants.bulk.cohortFullToast', { count: res.cohortFull }));
      if (res.skipped > 0) toast.warning(t('participants.bulk.skippedToast', { count: res.skipped }));
      onDone();
    },
  });

  const close = () => { if (!run.isPending) { run.reset(); onClose(); } };

  return (
    <Dialog open={!!action} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isRemove ? <UserMinus className="w-4 h-4" /> : <Undo2 className="w-4 h-4" />}
            {isRemove ? t('participants.bulk.removeTitle') : t('participants.bulk.restoreTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3">
          <p className="text-sm text-foreground font-medium">
            {t(isRemove ? 'participants.bulk.removeText' : 'participants.bulk.restoreText', { count: targets.length })}
          </p>
          <ul className="text-sm text-muted-foreground list-disc pl-5 space-y-0.5">
            {targets.slice(0, PREVIEW).map((r) => <li key={r.userId}>{r.name || r.email}</li>)}
            {targets.length > PREVIEW && <li className="list-none -ml-5">{t('participants.bulk.andMore', { count: targets.length - PREVIEW })}</li>}
          </ul>
          <p className="text-sm text-muted-foreground">{isRemove ? t('enrollment.removeInfo') : t('enrollment.restoreInfo')}</p>
          {notAffected > 0 && (
            <p className="text-sm text-muted-foreground">{t('participants.bulk.notAffected', { count: notAffected })}</p>
          )}
          {paid > 0 && (
            <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2" data-testid="bulk-refund-warning">
              {t('participants.bulk.paidWarning', { count: paid })}{' '}
              {isAdmin ? t('participants.bulk.paidHintAdmin') : t('participants.bulk.paidHintInstructor')}
            </p>
          )}
          {run.error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{(run.error as Error).message}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={run.isPending}>{t('common.cancel')}</Button>
          <Button onClick={() => run.mutate()} disabled={run.isPending || targets.length === 0}>
            {run.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {isRemove ? t('participants.remove', { count: targets.length }) : t('participants.restore', { count: targets.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
