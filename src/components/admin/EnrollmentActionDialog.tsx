import { useTranslation } from 'react-i18next';
import { Loader2, UserMinus, Undo2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { needsRefundWarning, type EnrollmentAction } from '@/lib/enrollmentRemoval';

export interface EnrollmentTarget {
  userId: string;
  courseId: string;
  name: string | null;
  email: string | null;
  status: string;
  action: EnrollmentAction;
}

/** Confirmation for "Remove from course" / "Restore". Shared by admin and the instructor view. */
export function EnrollmentActionDialog({ target, pending, error, isAdmin, onConfirm, onClose }: {
  isAdmin: boolean;
  target: EnrollmentTarget | null;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('admin');
  const isRemove = target?.action === 'remove';
  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isRemove ? <UserMinus className="w-4 h-4" /> : <Undo2 className="w-4 h-4" />}
            {isRemove ? t('enrollment.removeTitle') : t('enrollment.restoreTitle')}
          </DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3">
          <p className="text-sm text-foreground">
            {isRemove ? t('enrollment.removeConfirm') : t('enrollment.restoreConfirm')}{' '}
            <span className="font-semibold">{target?.name ?? t('users.thisUser')}</span>
            {target?.email && <span className="text-muted-foreground"> ({target.email})</span>}?
          </p>
          <p className="text-sm text-muted-foreground">
            {isRemove ? t('enrollment.removeInfo') : t('enrollment.restoreInfo')}
          </p>
          {target && needsRefundWarning(target.action, target.status) && (
            <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2" data-testid="refund-warning">
              {isAdmin ? t('enrollment.paidWarning') : t('enrollment.paidWarningInstructor')}
            </p>
          )}
          {error && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>{t('common.cancel')}</Button>
          <Button onClick={onConfirm} disabled={pending}>
            {pending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {isRemove ? t('enrollment.removeButton') : t('enrollment.restoreButton')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
