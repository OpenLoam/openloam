import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, Loader2, XCircle } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { PoweredBy } from '@/components/PoweredBy';
import { BadgeActions } from '@/components/certificates/BadgeActions';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteName } from '@/hooks/useSiteName';
import { formatIssuedOn, verifyCertificate } from '@/lib/certificates/store';

/**
 * Public check of a course certificate: anyone with the address sees name, course and date, nothing
 * else. A revoked or unknown certificate looks the same, so the page never tells that a name existed.
 */
export default function VerifyCertificate() {
  const { id = '' } = useParams();
  const { t } = useTranslation('certificate');
  const { language } = useLanguage();
  const { siteName } = useSiteName();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['verify-certificate', id],
    queryFn: () => verifyCertificate(id),
  });

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>{`${t('pageTitle')} – ${siteName}`}</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <Navbar />
      <main className="flex items-center justify-center py-20 px-4">
        <div className="w-full max-w-lg bg-card text-card-foreground border border-border rounded-xl p-8 card-shadow text-center" aria-live="polite">
          {isLoading ? (
            <Loader2 className="w-10 h-10 animate-spin mx-auto text-accent" aria-label={t('checking')} />
          ) : isError ? (
            <div className="space-y-4">
              <h1 className="font-display text-2xl font-bold">{t('errorTitle')}</h1>
              <Button onClick={() => refetch()}>{t('retry')}</Button>
            </div>
          ) : data ? (
            <>
              <BadgeCheck className="w-12 h-12 mx-auto text-success mb-4" />
              <h1 className="font-display text-2xl font-bold mb-6">{t('validTitle')}</h1>
              <dl className="space-y-4">
                {([['name', data.participant_name], ['course', data.course_title], ['date', formatIssuedOn(data.issued_on, language)]] as const).map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-sm text-muted-foreground">{t(key)}</dt>
                    <dd className="text-lg font-semibold break-words">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm text-muted-foreground mt-6">{t('issuedBy', { site: siteName, interpolation: { escapeValue: false } })}</p>
              <BadgeActions certificate={{ id, ...data }} />
            </>
          ) : (
            <div className="space-y-4">
              <XCircle className="w-12 h-12 mx-auto text-destructive" />
              <h1 className="font-display text-2xl font-bold">{t('invalidTitle')}</h1>
              <p className="text-muted-foreground">{t('invalidDesc')}</p>
            </div>
          )}
        </div>
      </main>
      <PoweredBy />
    </div>
  );
}
