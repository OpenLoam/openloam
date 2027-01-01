import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fieldErrorProps } from '@/hooks/useErrorFocus';
import { cleanCode } from '@/lib/twoStepLogin';

/** The field for the six digits from the authenticator app. */
export function AuthenticatorCodeField({ id, value, onChange, invalid, errorId, autoFocus }: {
  id: string;
  value: string;
  onChange: (code: string) => void;
  invalid: boolean;
  errorId: string;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation('login');
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t('twoStep.code')}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(cleanCode(e.target.value))}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus={autoFocus}
        className="font-mono text-lg tracking-widest"
        required
        {...fieldErrorProps(invalid, errorId)}
      />
    </div>
  );
}
