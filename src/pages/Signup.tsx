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
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { isPasswordValid } from '@/lib/password';
import { siteConfig } from '@/config/site';
import { PrivacyPolicyDialogLink } from '@/components/PrivacyPolicyDialog';
import { TERMS_VERSION } from '@/lib/termsOfService';
import { PageTitle } from '@/components/PageTitle';

export default function Signup() {
  const navigate = useNavigate();
  const { t } = useTranslation('signup');
  const { language } = useLanguage();
  const settings = useSiteSettings();

  const TERMS_TEXT = t('termsText', { siteDomain: settings.siteDomain });
  const MARKETING_TEXT = t('marketingText');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedMarketing, setAcceptedMarketing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The field the error is about; null when it is about none of them.
  const [errorField, setErrorField] = useState<'terms' | 'password' | 'email' | null>(null);
  const { formRef, focusFirstError } = useErrorFocus();
  const showError = (message: string, field: typeof errorField = null) => {
    setError(message);
    setErrorField(field);
    focusFirstError();
  };
  const [success, setSuccess] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<CaptchaHandle>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptedTerms) {
      showError(t('errorPrivacy'), 'terms');
      return;
    }
    if (!isPasswordValid(password)) {
      showError(t('errorWeakPassword'), 'password');
      return;
    }
    setLoading(true);
    setError('');
    setErrorField(null);

    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        // The consents are logged by the database (handle_new_user) from the metadata, since there is no
        // session when email confirmation is on. A yes to marketing also gives
        // email_preferences for nyheter, marknadsforing and nykurser.
        data: {
          name,
          preferred_language: language,
          consents: {
            terms: { accepted: true, text: TERMS_TEXT, version: TERMS_VERSION },
            marketing: { accepted: acceptedMarketing, text: MARKETING_TEXT, version: 'v1.0' },
          },
        },
        captchaToken: captchaToken ?? undefined,
        // /app is open even in locked mode, so the confirmation link also works on a
        // different device than the one where the preview link was opened. If the address is not among
        // the Supabase project's allowed redirect URLs, Site URL is used as before.
        emailRedirectTo: `${window.location.origin}/app`,
      },
    });
    captchaRef.current?.reset();

    if (signUpError) {
      console.error('Supabase signUp error:', signUpError);
      const msg = signUpError.message ?? '';
      if (msg.includes('rate limit') || msg.includes('email_send_rate_limit')) {
        showError(t('errorRateLimit'));
      } else if (msg.includes('already registered') || msg.includes('already been registered')) {
        showError(t('errorAlreadyRegistered'), 'email');
      } else if (msg.includes('weak_password') || msg.includes('Password should')) {
        showError(t('errorWeakPassword'), 'password');
      } else {
        showError(t('errorGeneral') + ' (' + msg + ')');
      }
      setLoading(false);
      return;
    }

    // Admin notification about a new user (non-critical, fails silently). Only the id is sent;
    // admin-notify looks up name and email itself and requires the account to be newly created.
    if (data.user?.id) {
      fetch(`${siteConfig.supabase.url}/functions/v1/admin-notify`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${siteConfig.supabase.anonKey}`,
          'Content-Type': 'application/json',
          'apikey': siteConfig.supabase.anonKey,
        },
        body: JSON.stringify({
          type: 'new_user',
          payload: { user_id: data.user.id },
        }),
      }).catch(() => {});
    }

    setSuccess(true);
  };

  if (success) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('title')} />
        <Navbar />
        <main className="flex items-center justify-center py-16 px-4">
          <div className="w-full max-w-md">
            <div className="bg-card border border-border rounded-xl p-8 card-shadow text-center">
              <StatusMessage kind="status">
                <div className="w-12 h-12 rounded-full bg-success/10 flex items-center justify-center mx-auto mb-4">
                  <BookOpen className="w-6 h-6 text-success" />
                </div>
                <h1 className="font-display text-2xl font-bold mb-2">{t('successTitle')}</h1>
                <p className="text-muted-foreground mb-6">
                  {t('successDesc', { email })}
                </p>
              </StatusMessage>
              <Button asChild variant="outline">
                <Link to={route('login', language)}>{t('goToLogin')}</Link>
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

            <h1 className="font-display text-2xl font-bold text-foreground text-center mb-6">{t('title')}</h1>

            {error && (
              <StatusMessage kind="error" boxed id="form-error">{error}</StatusMessage>
            )}

            <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="name">{t('name')}</Label>
                <Input
                  id="name"
                  autoComplete="name"
                  type="text"
                  placeholder={t('namePlaceholder')}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                />
              </div>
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
                  {...fieldErrorProps(errorField === 'email', 'form-error')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">{t('password')}</Label>
                <PasswordInput
                  id="password"
                  autoComplete="new-password"
                  placeholder={t('passwordHint')}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  minLength={8}
                  {...fieldErrorProps(errorField === 'password', 'form-error')}
                />
              </div>

              {/* Consent checkboxes */}
              <div className="space-y-3 pt-1">
                <label className="flex items-start gap-3 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={e => setAcceptedTerms(e.target.checked)}
                    {...fieldErrorProps(errorField === 'terms', 'form-error')}
                    className="mt-0.5 h-4 w-4 rounded border-border accent-accent cursor-pointer flex-shrink-0"
                  />
                  <span className="text-sm text-muted-foreground leading-relaxed">
                    {t('termsIntro')}{' '}
                    <PrivacyPolicyDialogLink>{t('termsLink')}</PrivacyPolicyDialogLink>
                    {' '}{t('termsAnd')}{' '}
                    <a
                      href={route('terms', language)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent font-medium underline underline-offset-2 hover:no-underline"
                    >
                      {t('termsOfUseLink')}
                    </a>
                    . <span className="text-destructive">*</span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer group">
                  <input
                    type="checkbox"
                    checked={acceptedMarketing}
                    onChange={e => setAcceptedMarketing(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-border accent-accent cursor-pointer flex-shrink-0"
                  />
                  <span className="text-sm text-muted-foreground leading-relaxed">
                    {t('marketingText')}{' '}
                    <span className="text-muted-foreground">{t('optional')}</span>
                  </span>
                </label>
              </div>

              <Captcha ref={captchaRef} onToken={setCaptchaToken} language={language} />
              <Button type="submit" className="w-full" disabled={loading || (captchaEnabled && !captchaToken)}>
                {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('createAccount')}
              </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground mt-4">
              {t('haveAccount')}{' '}
              <Link to={route('login', language)} className="text-accent font-medium underline underline-offset-2 hover:no-underline">
                {t('logIn')}
              </Link>
            </p>
          </div>
        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
