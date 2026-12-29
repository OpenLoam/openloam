import { useRef, useState } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Navbar } from '@/components/Navbar';
import { siteConfig } from '@/config/site';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BookOpen, Loader2, CheckCircle2, ArrowLeft } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Captcha, captchaEnabled, type CaptchaHandle } from '@/components/Captcha';
import { StatusMessage } from '@/components/StatusMessage';
import { useLanguage } from '@/hooks/useLanguage';
import { PageTitle } from '@/components/PageTitle';

export default function ForgotPassword() {
  const { t } = useTranslation('glomdlosenord');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const { language } = useLanguage();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<CaptchaHandle>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${siteConfig.url}/nytt-losenord`,
      captchaToken: captchaToken ?? undefined,
    });
    captchaRef.current?.reset();

    setLoading(false);

    if (error) {
      setError(t('error'));
      return;
    }

    // Always show success (prevents user enumeration)
    setSent(true);
  };

  if (sent) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('title')} />
        <Navbar />
        <main className="flex items-center justify-center py-16 px-4">
          <div className="w-full max-w-md">
            <div className="bg-card border border-border rounded-xl p-8 card-shadow text-center">
              <StatusMessage kind="status">
                <div className="w-12 h-12 rounded-full bg-success/10 flex items-center justify-center mx-auto mb-4">
                  <CheckCircle2 className="w-6 h-6 text-success" />
                </div>
                <h1 className="font-display text-2xl font-bold mb-2">{t('successTitle')}</h1>
                <p className="text-muted-foreground mb-6">
                  {t('successDesc', { email })}
                </p>
              </StatusMessage>
              <Button asChild variant="outline">
                <Link to="/login">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  {t('backToLogin')}
                </Link>
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('title')} />
      <Navbar />
      <main className="flex items-center justify-center py-16 px-4">
        <div className="w-full max-w-md">
          <div className="bg-card border border-border rounded-xl p-8 card-shadow">
            <div className="flex justify-center mb-6">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <BookOpen className="w-5 h-5 text-accent-foreground" />
              </div>
            </div>

            <h1 className="font-display text-2xl font-bold text-foreground text-center mb-1">
              {t('title')}
            </h1>
            <p className="text-muted-foreground text-sm text-center mb-6">
              {t('desc')}
            </p>

            {error && (
              <StatusMessage kind="error" boxed>{error}</StatusMessage>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">{t('email')}</Label>
                <Input
                  id="email"
                  autoComplete="email"
                  type="email"
                  placeholder={t('emailPlaceholder')}
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  required
                  autoFocus
                />
              </div>

              <Captcha ref={captchaRef} onToken={setCaptchaToken} language={language} />
              <Button type="submit" className="w-full" disabled={loading || (captchaEnabled && !captchaToken)}>
                {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('submit')}
              </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground mt-6">
              <Link to="/login" className="text-accent font-medium hover:underline inline-flex items-center gap-1">
                <ArrowLeft className="w-3.5 h-3.5" />
                {t('backToLogin')}
              </Link>
            </p>
          </div>
        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
