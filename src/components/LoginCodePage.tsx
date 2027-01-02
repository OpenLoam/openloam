import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import type { AuthError } from '@supabase/supabase-js';
import { AuthenticatorCodeField } from '@/components/AuthenticatorCodeField';
import { Navbar } from '@/components/Navbar';
import { PageTitle } from '@/components/PageTitle';
import { StatusMessage } from '@/components/StatusMessage';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useErrorFocus } from '@/hooks/useErrorFocus';
import { CODE_LENGTH, confirmCode, fetchAuthenticators, twoStepErrorKey } from '@/lib/twoStepLogin';

/**
 * The second step of the login, shown in the place of a protected page until the code is entered
 * (`codeNeeded` in AuthContext). When it is, AuthContext hears of the new session and the page appears.
 */
export function LoginCodePage() {
  const { t } = useTranslation('login');
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field: boolean } | null>(null);
  const { formRef, focusFirstError } = useErrorFocus();
  const { data: authenticators, isError, refetch } = useQuery({
    queryKey: ['authenticators', user?.id], queryFn: fetchAuthenticators, staleTime: 0,
  });
  const factorId = chosen ?? authenticators?.[0]?.id;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factorId) return;
    setError(null);
    if (code.length !== CODE_LENGTH) {
      setError({ text: t('twoStep.errorLength'), field: true });
      focusFirstError();
      return;
    }
    setBusy(true);
    try {
      await confirmCode(factorId, code);
      // What was read before the code was read without the rights.
      await queryClient.invalidateQueries();
    } catch (err) {
      const wrong = (err as AuthError).code === 'mfa_verification_failed';
      setError({ text: t(twoStepErrorKey(err as AuthError)), field: wrong });
      setCode('');
      if (wrong) focusFirstError();
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('twoStep.title')} />
      <Navbar />
      <main className="flex items-center justify-center py-16 px-4">
        <div className="w-full max-w-md bg-card border border-border rounded-xl p-8 card-shadow">
          <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center mx-auto mb-6">
            <ShieldCheck className="w-5 h-5 text-accent-foreground" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-bold text-foreground text-center mb-1">{t('twoStep.title')}</h1>
          <p className="text-muted-foreground text-sm text-center mb-6">{t('twoStep.intro')}</p>

          {error && <StatusMessage kind="error" boxed id="code-error">{error.text}</StatusMessage>}
          {isError ? (
            <>
              <StatusMessage kind="error" boxed>{t('twoStep.errorGeneral')}</StatusMessage>
              <Button className="w-full" onClick={() => refetch()}>{t('twoStep.tryAgain')}</Button>
            </>
          ) : (
            <form ref={formRef} onSubmit={submit} noValidate data-nothing-to-save className="space-y-4">
              {authenticators && authenticators.length > 1 && (
                <div role="group" aria-labelledby="authenticator-label" className="space-y-1.5">
                  <p id="authenticator-label" className="text-sm font-medium">{t('twoStep.which')}</p>
                  <div className="flex flex-wrap gap-2">
                    {authenticators.map((a) => (
                      <Button key={a.id} type="button" size="sm" variant="outline" aria-pressed={a.id === factorId}
                        className={a.id === factorId ? 'border-primary' : undefined} onClick={() => setChosen(a.id)}>
                        {a.id === factorId && <Check className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />}
                        {a.name || t('twoStep.unnamed')}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <AuthenticatorCodeField id="login-code" value={code} onChange={setCode} invalid={!!error?.field} errorId="code-error" autoFocus />
              <Button type="submit" className="w-full" disabled={busy || !factorId}>
                {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                {t('twoStep.continue')}
              </Button>
            </form>
          )}
          <p className="text-sm text-muted-foreground mt-6">{t('twoStep.lost')}</p>
          <Button variant="link" className="px-0 text-foreground underline" onClick={() => signOut()}>{t('twoStep.logOut')}</Button>
        </div>
      </main>
    </div>
  );
}
