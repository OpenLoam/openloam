import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Clock, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { Course } from '@/components/admin/types';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { scheduledState } from '@/lib/scheduledEmail';
import { SCHEDULED_KEY, deleteScheduled, fetchScheduled, type ScheduledEmail } from './scheduledStore';

/** Admin → Email: mailings that wait for their time, and those that never went out. */
export function ScheduledEmails({ courses, editingId, onEdit, onDeleted }: {
  courses: Course[];
  editingId: string | null;
  onEdit: (mail: ScheduledEmail) => void;
  onDeleted: (id: string) => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [toDelete, setToDelete] = useState<ScheduledEmail | null>(null);
  const { data: mails = [], isError } = useQuery({ queryKey: SCHEDULED_KEY, queryFn: fetchScheduled, refetchInterval: 60_000 });

  const remove = useMutation({
    mutationFn: deleteScheduled,
    onSuccess: (removed, id) => {
      if (removed) { toast.success(t('email.scheduled.removed')); onDeleted(id); } else toast.error(t('email.scheduled.tooLate'));
      void queryClient.invalidateQueries({ queryKey: SCHEDULED_KEY });
    },
    onError: (e) => toast.error(t('email.scheduled.failed', { msg: e.message })),
  });

  if (isError) return <p className="text-sm text-destructive">{t('email.scheduled.loadError')}</p>;
  if (mails.length === 0) return null;

  const recipients = (m: ScheduledEmail) =>
    m.course_id ? courses.find((c) => c.id === m.course_id)?.title ?? t('email.recipientTypes.course') : t(`email.recipientTypes.${m.recipient_type}`);

  return (
    <section className="bg-card border border-border rounded-xl card-shadow p-4 space-y-3">
      <h3 className="text-sm font-medium text-foreground flex items-center gap-2"><Clock className="w-4 h-4" />{t('email.scheduled.title')}</h3>
      <ul className="divide-y divide-border border border-border rounded-lg">
        {mails.map((m) => {
          const state = scheduledState(m);
          const problem = state === 'missed' || state === 'failed' || state === 'interrupted';
          return (
            <li key={m.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${m.id === editingId ? 'bg-accent/5' : ''}`}>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground truncate">{m.subject}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(m.send_at).toLocaleString(localeFor(language), { dateStyle: 'medium', timeStyle: 'short' })} · {recipients(m)}
                </p>
                <p className={`text-xs ${problem ? 'text-destructive' : 'text-muted-foreground'}`}>
                  {t(`email.scheduled.states.${state}`)}
                  {state === 'failed' && m.error && ` ${m.error === 'no_recipients' ? t('email.scheduled.noRecipients') : m.error}`}
                </p>
              </div>
              {m.status === 'pending' && (
                <Button size="icon" variant="ghost" className="h-8 w-8" title={t('email.scheduled.edit')} aria-label={t('email.scheduled.edit')} onClick={() => onEdit(m)}>
                  <Pencil className="w-4 h-4" />
                </Button>
              )}
              {state !== 'sending' && (
                <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title={t('email.scheduled.remove')} aria-label={t('email.scheduled.remove')} onClick={() => setToDelete(m)}>
                  <Trash2 className="w-4 h-4" />
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <AlertDialog open={toDelete !== null} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('email.scheduled.removeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('email.scheduled.removeText', { subject: toDelete?.subject ?? '' })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (toDelete) remove.mutate(toDelete.id); setToDelete(null); }}>{t('email.scheduled.remove')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
