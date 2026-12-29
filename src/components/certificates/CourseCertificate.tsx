import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Award } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { claimMyCertificate, fetchMyCertificates } from '@/lib/certificates/store';
import { BadgeActions } from './BadgeActions';
import { DownloadCertificateButton } from './DownloadCertificateButton';

/** On the participant's course page: their certificate, or what is missing. Nothing if there is none to get. */
export function CourseCertificate({ courseId, userId }: { courseId: string; userId: string }) {
  const { t } = useTranslation('certificate');
  const { language } = useLanguage();
  const { data } = useQuery({
    // Under app-course: fetched again when a lesson has been marked as done.
    queryKey: ['app-course', 'certificate', courseId, userId],
    queryFn: async () => {
      const claim = await claimMyCertificate(courseId);
      const certificate = claim.id ? (await fetchMyCertificates(userId)).find((c) => c.id === claim.id) : undefined;
      return { status: claim.status, certificate: certificate ?? null };
    },
  });
  if (!data || (!data.certificate && data.status !== 'name_missing')) return null;

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-accent/10 px-4 py-3">
      <Award className="w-5 h-5 text-accent flex-shrink-0" />
      {data.certificate ? (
        <>
          <p className="text-sm font-semibold text-foreground flex-1 min-w-40">{t('ready')}</p>
          <Link to={route('certificate', language, data.certificate.id)} className="text-sm underline underline-offset-2">{t('show')}</Link>
          <DownloadCertificateButton certificate={data.certificate} size="sm" />
          <BadgeActions certificate={data.certificate} own />
        </>
      ) : (
        <p className="text-sm text-foreground flex-1">
          {t('nameMissing')}{' '}
          <Link to={route('appProfile', language)} className="underline underline-offset-2">{t('toProfile')}</Link>
        </p>
      )}
    </div>
  );
}
