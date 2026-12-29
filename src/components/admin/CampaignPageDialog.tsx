import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Edit, Loader2, Trash2, Wand2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { sanitizeBlocksDoc } from '@/lib/blocks/parse';
import { buildCampaignTemplate, campaignPageSlug } from '@/lib/blocks/campaignPages';
import { CAMPAIGN_PAGES_ADMIN_KEY, isMissingColumn } from '@/lib/campaignPagesAdmin';
import { localized, withTranslations } from '@/lib/contentTranslations';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { useLanguages } from '@/hooks/useLanguages';

type CampaignPageListRow = { id: string; lang: string; status: string; updated_at: string };


/**
 * The campaign's block pages, one per language: "Build with blocks" creates a draft
 * from the campaign's fields and opens it in the page builder's editor (`onEdit`).
 */
export function CampaignPageDialog({ campaign, onClose, onEdit }: {
  campaign: { id: string; name: string; slug: string } | null;
  onClose: () => void;
  onEdit: (pageId: string) => void;
}) {
  const { t } = useTranslation('kampanj');
  const queryClient = useQueryClient();
  const { enabled } = useLanguages();
  const [busy, setBusy] = useState<string | null>(null);

  const { data: rows = [], isLoading, error } = useQuery({
    queryKey: [CAMPAIGN_PAGES_ADMIN_KEY, campaign?.id],
    enabled: !!campaign,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pages')
        .select('id, lang, status, updated_at')
        .filter('campaign_id', 'eq', campaign!.id);
      if (error) throw error;
      return (data ?? []) as CampaignPageListRow[];
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: [CAMPAIGN_PAGES_ADMIN_KEY] });
    queryClient.invalidateQueries({ queryKey: ['campaign-pages'] });
  };

  const build = async (lang: AppLanguage) => {
    if (!campaign) return;
    setBusy(lang);
    try {
      const { data: c, error: readError } = await withTranslations<{ id: string; slug: string; title: string; title_en: string | null }>(
        (column) => supabase.from('campaigns').select(`id, slug, title, title_en${column}`).eq('id', campaign.id).single());
      if (readError || !c) { toast.error(t('admin.page.buildError', { message: readError?.message ?? '' })); return; }
      const title = localized(c, 'title', lang).trim() || campaign.name;
      const { data, error: insertError } = await supabase.from('pages').insert({
        slug: campaignPageSlug(c.slug, c.id),
        lang,
        status: 'draft',
        title,
        campaign_id: c.id,
        blocks: sanitizeBlocksDoc(buildCampaignTemplate()) as unknown as Json,
      }).select('id').single();
      if (insertError) {
        toast.error(isMissingColumn(insertError) ? t('admin.page.migrationMissing') : t('admin.page.buildError', { message: insertError.message }));
        return;
      }
      refresh();
      onEdit(data.id);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (row: CampaignPageListRow) => {
    const lang = languageName(row.lang);
    if (!window.confirm(t('admin.page.confirmRemove', { lang }))) return;
    setBusy(row.id);
    const { error } = await supabase.from('pages').delete().eq('id', row.id);
    setBusy(null);
    if (error) { toast.error(t('admin.page.buildError', { message: error.message })); return; }
    refresh();
    toast.success(t('admin.page.removed'));
  };

  return (
    <Dialog open={!!campaign} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('admin.page.title', { name: campaign?.name ?? '' })}</DialogTitle>
          <DialogDescription>{t('admin.page.intro')}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <div className="flex justify-center py-6"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
        ) : error ? (
          <p className="text-sm text-destructive">
            {isMissingColumn(error as { code?: string }) ? t('admin.page.migrationMissing') : t('admin.page.buildError', { message: (error as Error).message })}
          </p>
        ) : (
          <ul className="divide-y border rounded-lg">
            {pageLanguages(enabled, rows.map((r) => r.lang)).map((lang) => {
              const row = rows.find((r) => r.lang === lang);
              return (
                <li key={lang} className="flex items-center gap-3 px-4 py-3">
                  <span className="font-medium text-sm w-24">{languageName(lang)}</span>
                  {row ? (
                    <Badge variant={row.status === 'published' ? 'default' : 'secondary'}>
                      {t(row.status === 'published' ? 'admin.page.published' : 'admin.page.draft')}
                    </Badge>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t('admin.page.none')}</span>
                  )}
                  <div className="ml-auto flex gap-1">
                    {row ? (
                      <>
                        <Button size="sm" variant="outline" className="gap-1" onClick={() => onEdit(row.id)}>
                          <Edit className="w-3.5 h-3.5" /> {t('admin.page.edit')}
                        </Button>
                        <Button size="icon" variant="ghost" className="w-8 h-8 text-destructive hover:text-destructive"
                          disabled={busy === row.id} onClick={() => remove(row)} title={t('admin.page.remove')}>
                          <Trash2 className="w-3.5 h-3.5" /><span className="sr-only">{t('admin.page.remove')}</span>
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" className="gap-1" disabled={busy === lang} onClick={() => build(lang)}>
                        {busy === lang ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                        {t('admin.page.build')}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
