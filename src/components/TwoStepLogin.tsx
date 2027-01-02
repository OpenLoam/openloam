import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import type { AuthError } from '@supabase/supabase-js';
import { AuthenticatorSetup } from '@/components/AuthenticatorSetup';
import { StatusMessage } from '@/components/StatusMessage';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { formatDate } from '@/lib/formatDate';
import { MAX_AUTHENTICATORS, fetchAuthenticators, removeAuthenticator, twoStepErrorKey } from '@/lib/twoStepLogin';

/**
 * In the profile: turn on two-step login and look after the authenticators. Offered to the roles that may use
 * it, and shown to anyone else who already has one, so that it can be removed.
 */
export function TwoStepLogin() {
  const { t } = useTranslation(['profil', 'login']);
  const { user, twoStepAvailable, twoStepRequired } = useAuth();
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const has = !!user?.factors?.some((f) => f.status === 'verified');
  const shown = twoStepAvailable || has;
  const queryKey = ['authenticators', user?.id];
  const { data: authenticators, isError } = useQuery({ queryKey, queryFn: fetchAuthenticators, enabled: shown });
  if (!shown) return null;

  const remove = async (id: string) => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      await removeAuthenticator(id);
      setDone(t('twoStep.removed'));
      await queryClient.invalidateQueries({ queryKey });
    } catch (err) {
      setError(t(twoStepErrorKey(err as AuthError)));
    } finally {
      setBusy(false);
    }
  };

  const count = authenticators?.length ?? 0;
  const locked = twoStepRequired && count === 1;

  return (
    <section className="bg-card rounded-xl border border-border p-6 card-shadow mb-5">
      <div className="flex items-center gap-2 mb-2">
        <ShieldCheck className="w-4 h-4 text-accent" aria-hidden="true" />
        <h2 className="font-semibold text-foreground text-base">{t('twoStep.title')}</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-4">{t('twoStep.intro')}</p>

      {isError && <StatusMessage kind="error" className="text-sm">{t('twoStep.loadFailed')}</StatusMessage>}
      {count > 0 && (
        <ul className="divide-y divide-border border-y border-border mb-4">
          {authenticators!.map((a) => {
            const label = a.name || t('login:twoStep.unnamed');
            return (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground break-words">{label}</p>
                  <p className="text-xs text-muted-foreground">{t('twoStep.addedOn', { date: formatDate(new Date(a.createdAt), language) })}</p>
                </div>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button variant="ghost" size="icon" disabled={busy || locked} aria-label={`${t('twoStep.remove')}: ${label}`}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t('twoStep.removeTitle', { name: label })}</AlertDialogTitle>
                      <AlertDialogDescription>{t(count === 1 ? 'twoStep.removeLast' : 'twoStep.removeOne')}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>{t('twoStep.cancel')}</AlertDialogCancel>
                      <AlertDialogAction onClick={() => remove(a.id)}>{t('twoStep.remove')}</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </li>
            );
          })}
        </ul>
      )}
      {done && <StatusMessage kind="status" className="text-sm text-success mb-3">{done}</StatusMessage>}
      {count === 1 && !adding && <p className="text-sm text-foreground mb-3">{t(locked ? 'twoStep.addSpareRequired' : 'twoStep.addSpare')}</p>}

      {adding ? (
        <AuthenticatorSetup onCancel={() => setAdding(false)} onDone={async () => {
          setAdding(false);
          setDone(t(count ? 'twoStep.added' : 'twoStep.turnedOn'));
          await queryClient.invalidateQueries({ queryKey });
        }} />
      ) : (
        <>
          {error && <StatusMessage kind="error" className="text-sm mb-3">{error}</StatusMessage>}
          {authenticators && count < MAX_AUTHENTICATORS && (
            <Button size="sm" variant={count ? 'outline' : 'default'} disabled={busy} onClick={() => { setDone(''); setError(''); setAdding(true); }}>
              {t(count ? 'twoStep.addAnother' : 'twoStep.turnOn')}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
