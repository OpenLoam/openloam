import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { applyDesignChanges } from '@/lib/designProposals';
import { presetSwatches } from '@/lib/designPresets';
import type { DesignTokens } from '@/lib/designTokens';
import { localeFor } from '@/lib/formatDate';
import { DESIGN_PROPOSALS_QUERY, deleteDesignProposal, fetchDesignProposals } from './designAiStore';
import { Section } from './controls';

/**
 * AI design over MCP: proposals from the admin's own AI client. Its keys are under
 * Admin → Connections (AiKeysSettings).
 * "Try" only fills in the form; nothing changes for visitors until the theme is saved as usual.
 */
export function DesignAiPanel({ current, onTry }: { current: DesignTokens; onTry: (tokens: DesignTokens) => void }) {
  const { t, i18n } = useTranslation('admin');
  const queryClient = useQueryClient();
  const proposals = useQuery({ queryKey: DESIGN_PROPOSALS_QUERY, queryFn: fetchDesignProposals });
  const [busy, setBusy] = useState(false);
  const date = (iso: string) => new Date(iso).toLocaleDateString(localeFor(i18n.language));

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await deleteDesignProposal(id);
      await queryClient.invalidateQueries({ queryKey: DESIGN_PROPOSALS_QUERY });
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('design.ai.title')} desc={t('design.ai.desc')}>
      {proposals.isError && <p role="alert" className="text-sm text-destructive">{t('design.ai.loadFailed')}</p>}

      {proposals.data?.length === 0 && <p className="text-sm text-muted-foreground">{t('design.ai.empty')}</p>}
      {!!proposals.data?.length && (
        <ul className="divide-y divide-border border border-border rounded-lg" aria-label={t('design.ai.proposals')}>
          {proposals.data.map((p) => {
            const tokens = applyDesignChanges(current, p.changes);
            return (
              <li key={p.id} className="flex items-start gap-3 p-3">
                <span className="flex gap-1 mt-0.5" aria-hidden="true">
                  {presetSwatches(tokens).map((c, i) => (
                    <span key={i} className="w-4 h-4 rounded-full border border-border" style={{ background: c }} />
                  ))}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium break-words">{p.name}</p>
                  {p.note && <p className="text-sm text-muted-foreground whitespace-pre-line break-words">{p.note}</p>}
                  <p className="text-xs text-muted-foreground mt-0.5">{date(p.created_at)}</p>
                </div>
                <Button type="button" size="sm" variant="outline" aria-label={t('design.ai.tryAria', { name: p.name })}
                  onClick={() => { onTry(tokens); toast.success(t('design.ai.tried', { name: p.name })); }}>
                  {t('design.ai.try')}
                </Button>
                <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label={t('design.ai.deleteAria', { name: p.name })}
                  onClick={() => void remove(p.id)}>
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-sm text-muted-foreground">{t('design.ai.keysMoved')}</p>
    </Section>
  );
}
