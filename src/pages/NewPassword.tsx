import { useState, useEffect } from 'react';
import { PoweredBy } from '@/components/PoweredBy';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isPasswordValid } from '@/lib/password';
import { Navbar } from '@/components/Navbar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/ui/password-input';
import { Label } from '@/components/ui/label';
import { BookOpen, Loader2, CheckCircle2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { PageTitle } from '@/components/PageTitle';
import { LoginCodePage } from '@/components/LoginCodePage';
import { useAuth } from '@/hooks/useAuth';

export default function NewPassword() {
  const { t } = useTranslation('nyttlosenord');
  const navigate = useNavigate();
  const { loading: authLoading, codeNeeded } = useAuth();
  const [ready, setReady] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The field the error is about; null when it is about neither.
  const [errorField, setErrorField] = useState<'password' | 'confirm' | null>(null);
  const { formRef, focusFirstError } = useErrorFocus();
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    // Supabase sends access_token + type=recovery in the URL hash.
    // The most reliable is to check the hash directly — no dependence on timing.
    const params = new URLSearchParams(window.location.hash.substring(1));

    if (params.get('type') === 'recovery') {
      // Valid reset link — the Supabase client sets the session automatically
      setReady(true);
      return;
    }

    // No recovery hash — check whether there is an existing session (e.g. if
    // the user reloaded the page after the token was already processed)
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setReady(true);
      } else {
        setInvalid(true);
      }
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setErrorField(null);

    if (!isPasswordValid(password)) {
      setError(t('errorTooShort'));
      setErrorField('password');
      focusFirstError();
      return;
    }
    if (password !== confirm) {
      setError(t('errorMismatch'));
      setErrorField('confirm');
      focusFirstError();
      return;
    }

    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);

    if (error) {
      setError(
        error.message === 'Auth session missing!'
          ? t('errorExpired')
          : error.message
      );
      return;
    }

    setSuccess(true);
    setTimeout(() => navigate('/login'), 3000);
  };

  // Invalid link
  if (invalid) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('title')} />
        <Navbar />
        <main className="flex items-center justify-center py-16 px-4">
          <div className="w-full max-w-md">
            <div className="bg-card border border-border rounded-xl p-8 card-shadow text-center">
              <h1 className="font-display text-2xl font-bold mb-2">{t('invalidTitle')}</h1>
              <p className="text-muted-foreground mb-6">{t('invalidDesc')}</p>
              <Button asChild>
                <Link to="/glomt-losenord">{t('requestNewLink')}</Link>
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Password changed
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
                  <CheckCircle2 className="w-6 h-6 text-success" />
                </div>
                <h1 className="font-display text-2xl font-bold mb-2">{t('successTitle')}</h1>
                <p className="text-muted-foreground mb-6">{t('successDesc')}</p>
              </StatusMessage>
              <Button asChild variant="outline">
                <Link to="/login">{t('goToLogin')}</Link>
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Loading (waiting for the hash check)
  if (!ready || authLoading) {
    return (
      <div className="min-h-screen bg-background">
        <PageTitle title={t('title')} />
        <Navbar />
        <main className="flex items-center justify-center py-16 px-4">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </main>
      </div>
    );
  }

  // The link in the email is not enough to change the password of an account with two-step login.
  if (codeNeeded) return <LoginCodePage />;

  // Form for a new password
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
              {t('passwordHint')}
            </p>

            {error && (
              <StatusMessage kind="error" boxed id="form-error">{error}</StatusMessage>
            )}

            <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="password">{t('newPassword')}</Label>
                <PasswordInput
                  id="password"
                  placeholder={t('newPasswordPlaceholder')}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  autoFocus
                  autoComplete="new-password"
                  {...fieldErrorProps(errorField === 'password', 'form-error')}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm">{t('confirmPassword')}</Label>
                <PasswordInput
                  id="confirm"
                  placeholder={t('confirmPasswordPlaceholder')}
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  required
                  autoComplete="new-password"
                  {...fieldErrorProps(errorField === 'confirm', 'form-error')}
                />
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('submit')}
              </Button>
            </form>
          </div>
        </div>
      </main>
      <PoweredBy className="container mx-auto px-4 py-8 text-center" />
    </div>
  );
}
