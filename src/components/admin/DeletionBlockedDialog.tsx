import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { DeletionBlock } from '@/lib/purchasedItemDeletion';

export interface BlockedDeletion {
  kind: 'course' | 'service' | 'event';
  title: string;
  isPublished: boolean;
  reason: DeletionBlock;
  /** Where focus goes when the dialog is closed; it has no trigger of its own. */
  returnTo: HTMLElement | null;
}

/** Why a course, service or event can't be deleted, and what to do instead, as for cohorts. */
export function DeletionBlockedDialog({ blocked, open, onClose, onEdit }: {
  /** Kept by the caller after closing, since the text is still visible while the dialog animates out. */
  blocked: BlockedDeletion | null;
  open: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const { t } = useTranslation('admin');
  // The edit dialog takes over the focus.
  const editing = useRef(false);
  const kind = blocked?.kind ?? 'course';
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <AlertDialogContent
        onOpenAutoFocus={() => { editing.current = false; }}
        onCloseAutoFocus={(e) => { e.preventDefault(); if (!editing.current) blocked?.returnTo?.focus(); }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`deletionBlocked.${kind}.title`, { title: blocked?.title })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>{t(blocked?.reason === 'has_open_payment' ? 'deletionBlocked.openPayment' : 'deletionBlocked.purchases')}</p>
              <p>{t(`deletionBlocked.${kind}.${blocked?.isPublished ? 'unpublish' : 'alreadyUnpublished'}`)}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
          <AlertDialogAction onClick={() => { editing.current = true; onEdit(); }}>
            {t(`${kind}s.edit`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
