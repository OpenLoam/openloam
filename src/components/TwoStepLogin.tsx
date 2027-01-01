import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import type { AuthError } from '@supabase/supabase-js';
import { AuthenticatorCodeField } from '@/components/AuthenticatorCodeField';
import { StatusMessage } from '@/components/StatusMessage';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteName } from '@/hooks/useSiteName';
import { formatDate } from '@/lib/formatDate';
import {
  CODE_LENGTH, MAX_AUTHENTICATORS, confirmCode, fetchAuthenticators, removeAuthenticator, startAuthenticator, twoStepErrorKey,
  type NewAuthenticator,
} from '@/lib/twoStepLogin';

/**
 * In the profile: turn on two-step login and look after the authenticators. Offered to admins and instructors,
 * and shown to anyone else who already has one, so that it can be removed.
 */
export function TwoStepLogin() {
  const { t } = useTranslation(['profil', 'login']);
  const { user, canManageCourses, twoStepAvailable } = useAuth();
  const { language } = useLanguage();
  const { siteName } = useSiteName();
  const queryClient = useQueryClient();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [setup, setSetup] = useState<NewAuthenticator | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field: boolean } | null>(null);
  const [done, setDone] = useState('');
  const { formRef, focusFirstError } = useErrorFocus();

  const has = !!user?.factors?.some((f) => f.status === 'verified');
  const shown = twoStepAvailable && (canManageCourses || has);
  const queryKey = ['authenticators', user?.id];
  const { data: authenticators, isError } = useQuery({ queryKey, queryFn: fetchAuthenticators, enabled: shown });
  if (!shown) return null;

  const fail = (text: string, field: boolean) => {
    setError({ text, field });
    if (field) focusFirstError();
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setDone('');
    try {
      await action();
    } catch (err) {
      const { code: reason } = err as AuthError;
      fail(t(twoStepErrorKey(err as AuthError)), reason === 'mfa_verification_failed' || reason === 'mfa_factor_name_conflict');
    } finally {
      setBusy(false);
    }
  };
  const close = () => { setNaming(false); setSetup(null); setCode(''); setName(''); setError(null); };

  const start = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { fail(t('twoStep.nameMissing'), true); return; }
    void run(async () => { setSetup(await startAuthenticator(name.trim(), siteName)); setNaming(false); });
  };
  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    if (code.length !== CODE_LENGTH) { fail(t('login:twoStep.errorLength'), true); return; }
    const first = !authenticators?.length;
    void run(async () => {
      await confirmCode(setup.id, code);
      close();
      setDone(t(first ? 'twoStep.turnedOn' : 'twoStep.added'));
      await queryClient.invalidateQueries({ queryKey });
    });
  };
  const remove = (id: string) => void run(async () => {
    await removeAuthenticator(id);
    setDone(t('twoStep.removed'));
    await queryClient.invalidateQueries({ queryKey });
  });

  const count = authenticators?.length ?? 0;
  const errorText = error && <StatusMessage kind="error" id="two-step-error" className="text-sm">{error.text}</StatusMessage>;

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
                    <Button variant="ghost" size="icon" disabled={busy} aria-label={`${t('twoStep.remove')}: ${label}`}>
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
      {count === 1 && !setup && !naming && <p className="text-sm text-foreground mb-3">{t('twoStep.addSpare')}</p>}

      {setup ? (
        <form key="confirm" ref={formRef} onSubmit={confirm} noValidate data-nothing-to-save className="space-y-4">
          <p className="text-sm text-foreground">{t('twoStep.scan')}</p>
          <img src={setup.qrCode} alt={t('twoStep.qrAlt')} width={192} height={192} className="bg-white p-2 rounded-lg border border-border" />
          <div className="text-sm">
            <p className="text-muted-foreground">{t('twoStep.manual')}</p>
            <code className="select-all break-all text-foreground">{setup.secret}</code>
          </div>
          <AuthenticatorCodeField id="setup-code" value={code} onChange={setCode} invalid={!!error?.field} errorId="two-step-error" />
          {errorText}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />}{t('twoStep.confirm')}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={close}>{t('twoStep.cancel')}</Button>
          </div>
        </form>
      ) : naming ? (
        <form key="name" ref={formRef} onSubmit={start} noValidate data-nothing-to-save className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="authenticator-name">{t('twoStep.name')}</Label>
            <Input id="authenticator-name" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)}
              placeholder={t('twoStep.namePlaceholder')} {...fieldErrorProps(!!error?.field, 'two-step-error')} />
          </div>
          {errorText}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />}{t('login:twoStep.continue')}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={close}>{t('twoStep.cancel')}</Button>
          </div>
        </form>
      ) : (
        <>
          {errorText}
          {authenticators && count < MAX_AUTHENTICATORS && (
            <Button size="sm" variant={count ? 'outline' : 'default'} disabled={busy} onClick={() => { setDone(''); setError(null); setNaming(true); }}>
              {t(count ? 'twoStep.addAnother' : 'twoStep.turnOn')}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
