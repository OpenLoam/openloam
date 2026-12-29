import { useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2, CheckCircle2, XCircle, MailCheck } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { PoweredBy } from '@/components/PoweredBy';
import { StatusMessage } from '@/components/StatusMessage';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { siteConfig } from '@/config/site';
import { PageTitle } from '@/components/PageTitle';

type Status = 'ready' | 'loading' | 'success' | 'already' | 'expired' | 'invalid' | 'error';

/**
 * Double opt-in: the link in the email lands here. The consent is confirmed by a button
 * (POST) rather than on page load, so a mail scanner that opens links cannot confirm for the person.
 */
export default function ConfirmNewsletter() {
  const { t } = useTranslation('confirmnewsletter');
  const { language } = useLanguage();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const [status, setStatus] = useState<Status>(token ? 'ready' : 'invalid');

  async function confirm() {
    if (!token) return;
    setStatus('loading');
    try {
      const res = await fetch(`${siteConfig.supabase.url}/functions/v1/confirm-newsletter`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: siteConfig.supabase.anonKey,
          Authorization: `Bearer ${siteConfig.supabase.anonKey}`,
        },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (data?.success) setStatus(data.already ? 'already' : 'success');
      else if (res.status === 410) setStatus('expired');
      else if (res.status === 404 || res.status === 400) setStatus('invalid');
      else setStatus('error');
    } catch {
      setStatus('error');
    }
  }

  const failed = status === 'expired' || status === 'invalid' || status === 'error';
  const done = status === 'success' || status === 'already';

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('pageTitle')} />
      <Navbar />
      <main className="flex items-center justify-center py-20 px-4">
        <div className="w-full max-w-md text-center">
          <div className="bg-card border border-border rounded-xl p-8 card-shadow space-y-4">
            {status === 'ready' && (
              <>
                <MailCheck className="w-12 h-12 mx-auto text-accent" />
                <h1 className="font-display text-2xl font-bold">{t('readyTitle')}</h1>
                <p className="text-muted-foreground">{t('readyDesc')}</p>
                <Button className="w-full" onClick={confirm}>{t('confirmButton')}</Button>
              </>
            )}
            {status === 'loading' && (
              <>
                <Loader2 className="w-10 h-10 animate-spin mx-auto text-accent" />
                <p className="text-muted-foreground text-sm">{t('confirming')}</p>
              </>
            )}
            {done && (
              <StatusMessage kind="status" className="space-y-4">
                <CheckCircle2 className="w-12 h-12 mx-auto text-success" />
                <h1 className="font-display text-2xl font-bold">{t(status === 'success' ? 'successTitle' : 'alreadyTitle')}</h1>
                <p className="text-muted-foreground">{t(status === 'success' ? 'successDesc' : 'alreadyDesc')}</p>
              </StatusMessage>
            )}
            {failed && (
              // Without a token this is what the page says from the start, not an answer to the button.
              <StatusMessage kind={token ? 'error' : 'text'} className="space-y-4">
                <XCircle className="w-12 h-12 mx-auto text-destructive" />
                <h1 className="font-display text-2xl font-bold text-foreground">{t(`${status}Title`)}</h1>
                <p className="text-muted-foreground">{t(`${status}Desc`)}</p>
              </StatusMessage>
            )}
            {(done || failed) && (
              <Button asChild variant="outline" className="w-full">
                <Link to={route('home', language)}>{t('toHome')}</Link>
              </Button>
            )}
          </div>
        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
