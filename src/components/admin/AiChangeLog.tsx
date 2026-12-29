import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/hooks/useLanguage';
import { localeFor } from '@/lib/formatDate';
import { AI_LOG_LENGTH, fetchAiChanges } from '@/lib/aiDrafts';
import { AI_KEYS_QUERY, type AiKey } from '@/lib/aiKeys';

/** What the AI keys have changed: which key, what and when. */
export function AiChangeLog({ keys }: { keys: AiKey[] }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { data, isError } = useQuery({ queryKey: [...AI_KEYS_QUERY, 'changes'], queryFn: fetchAiChanges, retry: false });
  if (isError) return <p role="alert" className="text-sm text-destructive">{t('aiDrafts.logFailed')}</p>;
  if (!data) return null;
  const when = new Intl.DateTimeFormat(localeFor(language), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <details className="border border-border rounded-lg p-3">
      <summary className="text-sm font-medium cursor-pointer">{t('aiDrafts.log')}</summary>
      {data.length === 0 ? <p className="text-sm text-muted-foreground mt-3">{t('aiDrafts.logEmpty')}</p> : (
        <>
          <ul className="mt-3 space-y-2" aria-label={t('aiDrafts.log')}>
            {data.map((c) => (
              <li key={c.id} className="text-sm">
                <p className="break-words">{t(`aiDrafts.actions.${c.action}.${c.kind}`)}: {c.title ?? t('aiDrafts.deleted')}</p>
                <p className="text-xs text-muted-foreground">
                  {when.format(new Date(c.at))} · {keys.some((k) => k.id === c.keyId) ? c.keyName : t('aiDrafts.removedKey', { name: c.keyName })}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground mt-3">{t('aiDrafts.logHint', { max: AI_LOG_LENGTH })}</p>
        </>
      )}
    </details>
  );
}
