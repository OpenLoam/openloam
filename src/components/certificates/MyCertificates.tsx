import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Award } from 'lucide-react';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { fetchMyCertificates, formatIssuedOn } from '@/lib/certificates/store';
import { BadgeActions } from './BadgeActions';
import { DownloadCertificateButton } from './DownloadCertificateButton';

/** All of the participant's certificates, also for courses they no longer have access to. */
export function MyCertificates({ userId }: { userId: string }) {
  const { t } = useTranslation('certificate');
  const { language } = useLanguage();
  const { data: certificates = [] } = useQuery({
    queryKey: ['my-certificates', userId],
    queryFn: () => fetchMyCertificates(userId),
  });
  if (certificates.length === 0) return null;

  return (
    <section className="mt-12" aria-labelledby="my-certificates">
      <h2 id="my-certificates" className="font-display text-xl font-semibold text-foreground mb-4">{t('mine')}</h2>
      <ul className="bg-card border border-border rounded-xl card-shadow divide-y divide-border">
        {certificates.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
            <Award className="w-5 h-5 text-accent flex-shrink-0" />
            <div className="flex-1 min-w-40">
              <p className="font-medium text-foreground break-words">{c.course_title}</p>
              <p className="text-sm text-muted-foreground">{formatIssuedOn(c.issued_on, language)}</p>
            </div>
            <Link to={route('certificate', language, c.id)} className="text-sm underline underline-offset-2"
              aria-label={`${t('show')}: ${c.course_title}`}>{t('show')}</Link>
            <DownloadCertificateButton certificate={c} size="sm" variant="outline" />
            <BadgeActions certificate={c} own />
          </li>
        ))}
      </ul>
    </section>
  );
}
