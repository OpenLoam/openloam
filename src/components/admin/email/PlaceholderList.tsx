import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { PLACEHOLDER_KEYS, placeholderToken, type PlaceholderKey } from '@/lib/emailPlaceholders';

/** The placeholders that can be used in a message; a click copies one. */
export function PlaceholderList({ keys = PLACEHOLDER_KEYS }: { keys?: readonly PlaceholderKey[] }) {
  const { t } = useTranslation('admin');
  const copy = (token: string) => {
    void navigator.clipboard?.writeText(token).then(() => toast.success(t('email.placeholders.copied', { token })));
  };
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
      <p className="text-xs font-medium text-foreground">{t('email.placeholders.title')}</p>
      <p className="text-xs text-muted-foreground">{t('email.placeholders.hint', { example: placeholderToken('first_name') })}</p>
      <ul className="grid gap-1 sm:grid-cols-2">
        {keys.map(key => (
          <li key={key} className="flex items-start gap-2 text-xs">
            <button
              type="button"
              onClick={() => copy(placeholderToken(key))}
              title={t('email.placeholders.copy')}
              className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground hover:bg-accent/10"
            >
              {placeholderToken(key)}
            </button>
            <span className="text-muted-foreground">{t(`email.placeholders.keys.${key}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
