import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import type { AuthError } from '@supabase/supabase-js';
import { AuthenticatorCodeField } from '@/components/AuthenticatorCodeField';
import { StatusMessage } from '@/components/StatusMessage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';
import { useSiteName } from '@/hooks/useSiteName';
import { CODE_LENGTH, confirmCode, startAuthenticator, twoStepErrorKey, type NewAuthenticator } from '@/lib/twoStepLogin';

/** Adds an authenticator: a name, then the QR code and a code from the app. */
export function AuthenticatorSetup({ onDone, onCancel }: { onDone: () => Promise<void> | void; onCancel?: () => void }) {
  const { t } = useTranslation(['profil', 'login']);
  const { siteName } = useSiteName();
  const [name, setName] = useState('');
  const [setup, setSetup] = useState<NewAuthenticator | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field: boolean } | null>(null);
  const { formRef, focusFirstError } = useErrorFocus();

  const fail = (text: string, field: boolean) => {
    setError({ text, field });
    if (field) focusFirstError();
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      const { code: reason } = err as AuthError;
      fail(t(twoStepErrorKey(err as AuthError)), reason === 'mfa_verification_failed' || reason === 'mfa_factor_name_conflict');
    } finally {
      setBusy(false);
    }
  };
  const start = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { fail(t('twoStep.nameMissing'), true); return; }
    void run(async () => setSetup(await startAuthenticator(name.trim(), siteName)));
  };
  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    if (code.length !== CODE_LENGTH) { fail(t('login:twoStep.errorLength'), true); return; }
    void run(async () => { await confirmCode(setup.id, code); await onDone(); });
  };

  const errorText = error && <StatusMessage kind="error" id="two-step-error" className="text-sm">{error.text}</StatusMessage>;
  const buttons = (label: string) => (
    <div className="flex gap-2">
      <Button type="submit" size="sm" disabled={busy}>
        {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />}{label}
      </Button>
      {onCancel && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>{t('twoStep.cancel')}</Button>}
    </div>
  );

  return setup ? (
    <form key="confirm" ref={formRef} onSubmit={confirm} noValidate data-nothing-to-save className="space-y-4">
      <p className="text-sm text-foreground">{t('twoStep.scan')}</p>
      <img src={setup.qrCode} alt={t('twoStep.qrAlt')} width={192} height={192} className="bg-white p-2 rounded-lg border border-border" />
      <div className="text-sm">
        <p className="text-muted-foreground">{t('twoStep.manual')}</p>
        <code className="select-all break-all text-foreground">{setup.secret}</code>
      </div>
      <AuthenticatorCodeField id="setup-code" value={code} onChange={setCode} invalid={!!error?.field} errorId="two-step-error" />
      {errorText}
      {buttons(t('twoStep.confirm'))}
    </form>
  ) : (
    <form key="name" ref={formRef} onSubmit={start} noValidate data-nothing-to-save className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="authenticator-name">{t('twoStep.name')}</Label>
        <Input id="authenticator-name" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)}
          placeholder={t('twoStep.namePlaceholder')} {...fieldErrorProps(!!error?.field, 'two-step-error')} />
      </div>
      {errorText}
      {buttons(t('login:twoStep.continue'))}
    </form>
  );
}
