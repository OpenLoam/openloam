import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { discordCheckRows, runDiscordCheck, type CheckState } from '@/lib/discordCheck';
import { helpTopicUrl } from '@/lib/helpLinks';

const SYMBOL: Record<CheckState, string> = { ok: '✓', fail: '✗', unknown: '?', info: 'i' };
const SYMBOL_CLASS: Record<CheckState, string> = {
  ok: 'text-green-800',
  fail: 'text-destructive',
  unknown: 'text-amber-900',
  info: 'text-muted-foreground',
};

/**
 * Admin → Connections, in the Discord card: asks edge function `discord-check` what is
 * wrong with the bot's setup. The state is written out in text, not only as symbol and color.
 */
export function DiscordCheck() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const help = helpTopicUrl('discord', language);
  const check = useMutation({ mutationFn: runDiscordCheck });

  return (
    <div className="space-y-2 pt-1">
      <Button type="button" variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending}>
        {check.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
        {check.isPending ? t('discordCheck.checking') : t('discordCheck.button')}
      </Button>
      <p className="text-xs text-muted-foreground">{t('discordCheck.hint')}</p>
      <div role="status" className="space-y-2 text-sm">
        {check.isError && (
          <p className="text-destructive">
            {t(check.error.message === 'integration_not_configured'
              ? 'discordCheck.errors.integration_not_configured'
              : 'discordCheck.errors.generic')}
          </p>
        )}
        {check.data?.incomplete && <p className="text-amber-900">{t(`discordCheck.incomplete.${check.data.incomplete}`)}</p>}
        {check.data && (
          <ul className="space-y-1.5" aria-label={t('discordCheck.resultTitle')}>
            {discordCheckRows(check.data).map((row) => (
              <li key={row.key} data-state={row.state} className="flex gap-2">
                <span aria-hidden="true" className={`w-3 shrink-0 text-center font-bold ${SYMBOL_CLASS[row.state]}`}>
                  {SYMBOL[row.state]}
                </span>
                <span>
                  <span className={`font-medium ${SYMBOL_CLASS[row.state]}`}>{t(`discordCheck.state.${row.state}`)}:</span>{' '}
                  {t(`discordCheck.${row.key}`, row.params)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {help && (check.data || check.isError) && (
        <a href={help} target="_blank" rel="noopener noreferrer" className="text-sm underline hover:text-foreground">
          {t('discordCheck.help')}
        </a>
      )}
    </div>
  );
}
