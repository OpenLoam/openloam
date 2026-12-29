import { useRef, useState } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import { Navbar } from '@/components/Navbar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';
import { BookOpen, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Captcha, captchaEnabled, type CaptchaHandle } from '@/components/Captcha';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { PageTitle } from '@/components/PageTitle';

export default function Login() {
  const navigate = useNavigate();
  const { t } = useTranslation('login');
  const { language } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [wrongCredentials, setWrongCredentials] = useState(false);
  const { formRef, focusFirstError } = useErrorFocus();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<CaptchaHandle>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setWrongCredentials(false);
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken: captchaToken ?? undefined },
    });
    captchaRef.current?.reset();
    if (error) {
      const wrong = error.message === 'Invalid login credentials';
      setError(wrong ? t('errorMsg') : error.message);
      setWrongCredentials(wrong);
      focusFirstError();
      setLoading(false);
    } else {
      navigate('/app');
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('logIn')} />
      <Navbar />
      <main className="flex items-center justify-center py-16 px-4">
        <div className="w-full max-w-md">
          <div className="bg-card border border-border rounded-xl p-8 card-shadow">
            <div className="flex justify-center mb-6">
              <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center">
                <BookOpen className="w-5 h-5 text-accent-foreground" />
              </div>
            </div>

            <h1 className="font-display text-2xl font-bold text-foreground text-center mb-1">{t('title')}</h1>
            <p className="text-muted-foreground text-sm text-center mb-6">{t('subtitle')}</p>

            {error && (
              <StatusMessage kind="error" boxed id="form-error">{error}</StatusMessage>
            )}

            <form ref={formRef} onSubmit={handleSubmit} data-nothing-to-save className="space-y-4">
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
                  {...fieldErrorProps(wrongCredentials, 'form-error')}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">{t('password')}</Label>
                  <Link
                    to={route('forgotPassword', language)}
                    className="text-xs text-accent hover:underline"
                  >
                    {t('forgotPassword')}
                  </Link>
                </div>
                <PasswordInput
                  id="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  {...fieldErrorProps(wrongCredentials, 'form-error')}
                />
              </div>

              <Captcha ref={captchaRef} onToken={setCaptchaToken} language={language} />
              <Button type="submit" className="w-full" disabled={loading || (captchaEnabled && !captchaToken)}>
                {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('logIn')}
              </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground mt-6">
              {t('noAccount')}{' '}
              <Link to={route('signup', language)} className="text-accent font-medium underline underline-offset-2 hover:no-underline">
                {t('createFreeAccount')}
              </Link>
            </p>
          </div>
        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
