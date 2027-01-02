import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { AuthenticatorSetup } from '@/components/AuthenticatorSetup';
import { Navbar } from '@/components/Navbar';
import { PageTitle } from '@/components/PageTitle';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';

/**
 * Shown in the place of a protected page when the person's role requires two-step login and they have not set
 * it up (`setupNeeded` in AuthContext). Once it is confirmed, AuthContext hears of it and the page appears.
 */
export function LoginSetupPage() {
  const { t } = useTranslation('login');
  const { signOut } = useAuth();
  const queryClient = useQueryClient();
  return (
    <div className="min-h-screen bg-background">
      <PageTitle title={t('twoStep.setupTitle')} />
      <Navbar />
      <main className="flex items-center justify-center py-16 px-4">
        <div className="w-full max-w-md bg-card border border-border rounded-xl p-8 card-shadow">
          <div className="w-10 h-10 rounded-lg bg-accent flex items-center justify-center mx-auto mb-6">
            <ShieldCheck className="w-5 h-5 text-accent-foreground" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-bold text-foreground text-center mb-1">{t('twoStep.setupTitle')}</h1>
          <p className="text-muted-foreground text-sm text-center mb-6">{t('twoStep.setupIntro')}</p>
          <AuthenticatorSetup onDone={() => queryClient.invalidateQueries()} />
          <Button variant="link" className="px-0 mt-4 text-foreground underline" onClick={() => signOut()}>{t('twoStep.logOut')}</Button>
        </div>
      </main>
    </div>
  );
}
