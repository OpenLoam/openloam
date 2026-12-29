import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Award, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DownloadCertificateButton } from '@/components/certificates/DownloadCertificateButton';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { formatIssuedOn, setCertificate, type Certificate } from '@/lib/certificates/store';

export interface CertificateTarget { userId: string; label: string; certificate: Certificate | null }

/**
 * One participant's certificate, for admins and the course's instructors: mark as completed and
 * issue, or withdraw. The database decides who may and whether the course's rule is met.
 */
export function CertificateDialog({ courseId, target, onClose }: {
  courseId: string;
  target: CertificateTarget | null;
  onClose: () => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const certificate = target?.certificate ?? null;
  const valid = !!certificate && !certificate.revoked_at;

  const change = useMutation({
    mutationFn: async (issued: boolean) => {
      const status = await setCertificate(courseId, target!.userId, issued);
      if (status !== 'ok') throw new Error(t(`certificates.errors.${status}`, { defaultValue: status }));
      return issued;
    },
    onSuccess: (issued) => {
      toast.success(t(issued ? 'certificates.issuedToast' : 'certificates.revokedToast'));
      queryClient.invalidateQueries({ queryKey: ['course-participants', courseId, 'certificates'] });
      close();
    },
  });
  const close = () => { change.reset(); onClose(); };

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Award className="w-4 h-4" />{t('certificates.dialogTitle')}</DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3 text-sm">
          <p className="font-semibold break-words">{target?.label}</p>
          {valid ? (
            <>
              <p>{t('certificates.issuedOn', { date: formatIssuedOn(certificate.issued_on, language), name: certificate.participant_name, interpolation: { escapeValue: false } })}</p>
              <div className="flex flex-wrap items-center gap-3">
                <DownloadCertificateButton certificate={certificate} size="sm" variant="outline" />
                <Link to={route('certificate', language, certificate.id)} target="_blank" className="underline underline-offset-2">{t('certificates.openCheck')}</Link>
              </div>
              <p className="text-muted-foreground">{t('certificates.revokeInfo')}</p>
            </>
          ) : (
            <p className="text-muted-foreground">{t(certificate ? 'certificates.reissueInfo' : 'certificates.issueInfo')}</p>
          )}
          {change.error && <p className="text-destructive bg-destructive/10 rounded-lg px-3 py-2" role="alert">{(change.error as Error).message}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} disabled={change.isPending}>{t('common.cancel')}</Button>
          <Button variant={valid ? 'destructive' : 'default'} onClick={() => change.mutate(!valid)} disabled={change.isPending}>
            {change.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            {t(valid ? 'certificates.revoke' : 'certificates.issue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
