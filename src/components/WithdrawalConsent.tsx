import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { useLanguage } from '@/hooks/useLanguage';
import { route } from '@/lib/routes';
import type { ConsentKind } from '@/lib/withdrawalConsent';

interface Props {
  kind: ConsentKind;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

/** Required checkbox next to the buy button: consent to immediate delivery and the right of withdrawal. */
export function WithdrawalConsent({ kind, checked, onChange, disabled }: Props) {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  const id = useId();
  return (
    <div className="flex items-start gap-2 text-sm text-muted-foreground max-w-prose">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5"
      />
      <label htmlFor={id} className="leading-snug cursor-pointer">
        {t(`withdrawalConsent.${kind}`)}{' '}
        <a href={route('terms', language)} target="_blank" rel="noopener noreferrer" className="underline hover:text-foreground">
          {t('withdrawalConsent.terms')}
        </a>
      </label>
    </div>
  );
}
