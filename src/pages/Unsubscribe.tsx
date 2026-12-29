import { useEffect, useState } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { Navbar } from '@/components/Navbar';
import { Button } from '@/components/ui/button';
import { Loader2, CheckCircle2, XCircle, Mail } from 'lucide-react';
import { StatusMessage } from '@/components/StatusMessage';
import { route } from '@/lib/routes';
import { siteConfig } from '@/config/site';
import { functionErrorText } from '@/lib/functionError';
import { PageTitle } from '@/components/PageTitle';

type Status = 'loading' | 'success' | 'deleted' | 'error' | 'invalid';

export default function Unsubscribe() {
  const { t } = useTranslation('avregistrering');
  const { language } = useLanguage();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<Status>('loading');
  const [category, setCategory] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isLead, setIsLead] = useState(false);
  const [leadToken, setLeadToken] = useState('');

  useEffect(() => {
    const token = searchParams.get('token');
    const cat = searchParams.get('category');

    if (!token || !cat) {
      setStatus('invalid');
      return;
    }

    setCategory(cat);

    const supabaseUrl  = siteConfig.supabase.url;
    const supabaseAnon = siteConfig.supabase.anonKey;
    fetch(`${supabaseUrl}/functions/v1/unsubscribe?token=${encodeURIComponent(token)}&category=${encodeURIComponent(cat)}`, {
      headers: { apikey: supabaseAnon, Authorization: `Bearer ${supabaseAnon}` },
    })
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          setStatus('success');
          if (data.is_lead) {
            setIsLead(true);
            setLeadToken(token);
          }
        } else {
          setStatus('error');
          setErrorMsg(functionErrorText(t, data) ?? t('errorTitle'));
        }
      })
      .catch(() => {
        setStatus('error');
        setErrorMsg(t('errorTitle'));
      });
  }, [searchParams, t]);

  function handleDelete() {
    const supabaseUrl  = siteConfig.supabase.url;
    const supabaseAnon = siteConfig.supabase.anonKey;
    fetch(`${supabaseUrl}/functions/v1/unsubscribe?token=${encodeURIComponent(leadToken)}`, {
      method: 'DELETE',
      headers: { apikey: supabaseAnon, Authorization: `Bearer ${supabaseAnon}` },
    })
      .then(res => res.json())
      .then(data => {
        if (data.deleted) setStatus('deleted');
        else { setStatus('error'); setErrorMsg(functionErrorText(t, data) ?? t('errorTitle')); }
      })
      .catch(() => { setStatus('error'); setErrorMsg(t('errorTitle')); });
  }

  const categoryLabel = t(`cat_${category}`, { defaultValue: category });

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('pageTitle')} />
      <Navbar />
      <main className="flex items-center justify-center py-20 px-4">
        <div className="w-full max-w-md text-center">

          {status === 'loading' && (
            <div className="space-y-3">
              <Loader2 className="w-10 h-10 animate-spin mx-auto text-accent" />
              <p className="text-muted-foreground text-sm">{t('processing')}</p>
            </div>
          )}

          {status === 'success' && (
            <div className="bg-card border border-border rounded-xl p-8 card-shadow space-y-4">
              <StatusMessage kind="status" className="space-y-4">
                <CheckCircle2 className="w-12 h-12 mx-auto text-success" />
                <h1 className="font-display text-2xl font-bold">{t('successTitle')}</h1>
                <p className="text-muted-foreground">
                  {t('successDesc', { category: categoryLabel })}
                </p>
              </StatusMessage>
              <div className="pt-2 space-y-2">
                {!isLead && (
                  <Button asChild variant="outline" className="w-full gap-2">
                    <Link to={route('appProfile', language)}>
                      <Mail className="w-4 h-4" />
                      {t('manageAll')}
                    </Link>
                  </Button>
                )}
                {isLead && (
                  <Button variant="outline" className="w-full text-destructive border-destructive hover:bg-destructive/10" onClick={handleDelete}>
                    {t('deleteMyData')}
                  </Button>
                )}
                <Button asChild variant="ghost" className="w-full">
                  <Link to={route('home', language)}>{t('toHome')}</Link>
                </Button>
              </div>
            </div>
          )}

          {status === 'deleted' && (
            <div className="bg-card border border-border rounded-xl p-8 card-shadow space-y-4">
              <StatusMessage kind="status" className="space-y-4">
                <CheckCircle2 className="w-12 h-12 mx-auto text-success" />
                <h1 className="font-display text-2xl font-bold">{t('deletedTitle')}</h1>
                <p className="text-muted-foreground">{t('deletedDesc')}</p>
              </StatusMessage>
              <Button asChild variant="ghost" className="w-full">
                <Link to={route('home', language)}>{t('toHome')}</Link>
              </Button>
            </div>
          )}

          {status === 'error' && (
            <div className="bg-card border border-border rounded-xl p-8 card-shadow space-y-4">
              <StatusMessage kind="error" className="space-y-4">
                <XCircle className="w-12 h-12 mx-auto" />
                <h1 className="font-display text-2xl font-bold text-foreground">{t('errorTitle')}</h1>
                <p className="text-muted-foreground">{errorMsg}</p>
              </StatusMessage>
              <Button asChild variant="outline" className="w-full">
                <Link to={route('home', language)}>{t('toHome')}</Link>
              </Button>
            </div>
          )}

          {status === 'invalid' && (
            <div className="bg-card border border-border rounded-xl p-8 card-shadow space-y-4">
              <XCircle className="w-12 h-12 mx-auto text-muted-foreground" />
              <h1 className="font-display text-2xl font-bold">{t('invalidTitle')}</h1>
              <p className="text-muted-foreground">{t('invalidDesc')}</p>
              <Button asChild variant="outline" className="w-full gap-2">
                <Link to={route('appProfile', language)}>
                  <Mail className="w-4 h-4" />
                  {t('myEmailSettings')}
                </Link>
              </Button>
            </div>
          )}

        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
