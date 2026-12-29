import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Loader2, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { bulkTargets, emailParticipants, ParticipantEmailError, type ParticipantRow } from '@/lib/participants';

const MAX_SUBJECT = 200;
const MAX_TEXT = 20000;
const KNOWN_ERRORS = ['daily_limit', 'forbidden', 'site_url_missing'];

/**
 * Email selected participants. Plain text, category `kursaktiviteter`. The server (edge function
 * send-participant-email) decides the recipients again: only active in the course and not unsubscribed.
 */
export function BulkEmailDialog({ open, courseId, isAdmin, selected, onClose, onSent }: {
  open: boolean;
  courseId: string;
  isAdmin: boolean;
  selected: ParticipantRow[];
  onClose: () => void;
  onSent: () => void;
}) {
  const { t } = useTranslation('admin');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const targets = bulkTargets(selected, 'email');
  const notActive = selected.length - targets.length;

  const send = useMutation({
    mutationFn: () => emailParticipants(courseId, targets.map((r) => r.userId), subject.trim(), text.trim()),
    onSuccess: (res) => {
      if (res.sent > 0) toast.success(t('participants.emailDialog.sentToast', { count: res.sent }));
      else toast.warning(t('participants.emailDialog.noneSent'));
      if (res.skippedOptOut > 0) toast.info(t('participants.emailDialog.skippedOptOut', { count: res.skippedOptOut }));
      if (res.failed > 0) toast.error(t('participants.emailDialog.failedToast', { count: res.failed }));
      setSubject('');
      setText('');
      onSent();
    },
  });

  const { guard } = useUnsavedForm({ subject, text }, { open });
  const close = () => {
    if (!send.isPending) guard(() => { send.reset(); setSubject(''); setText(''); onClose(); });
  };

  const err = send.error;
  const errorText = err
    ? err instanceof ParticipantEmailError && KNOWN_ERRORS.includes(err.code)
      ? t(`participants.emailDialog.errors.${err.code}`, { remaining: err.remaining ?? 0 })
      : t('participants.emailDialog.errors.generic')
    : null;

  const valid = subject.trim().length > 0 && subject.length <= MAX_SUBJECT && text.trim().length > 0 && text.length <= MAX_TEXT && targets.length > 0;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="w-4 h-4" />
            {t('participants.emailDialog.title')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <p className="text-sm text-muted-foreground">{t('participants.emailDialog.recipients', { count: targets.length })}</p>
          {notActive > 0 && <p className="text-sm text-muted-foreground">{t('participants.emailDialog.notActive', { count: notActive })}</p>}
          <div className="space-y-1.5">
            <Label htmlFor="bulk-email-subject">{t('participants.emailDialog.subject')}</Label>
            <Input id="bulk-email-subject" value={subject} maxLength={MAX_SUBJECT} onChange={(e) => setSubject(e.target.value.replace(/[\r\n]/g, ' '))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bulk-email-text">{t('participants.emailDialog.text')}</Label>
            <Textarea id="bulk-email-text" rows={8} value={text} maxLength={MAX_TEXT} onChange={(e) => setText(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t('participants.emailDialog.textHint')}</p>
          </div>
          {!isAdmin && <p className="text-xs text-muted-foreground">{t('participants.emailDialog.replyTo')}</p>}
          {errorText && <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{errorText}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={send.isPending}>{t('common.cancel')}</Button>
          <Button onClick={() => send.mutate()} disabled={!valid || send.isPending}>
            {send.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {t('participants.emailDialog.send', { count: targets.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
