import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus, Edit, Trash2, ExternalLink, Loader2, Copy, Sparkles, Wand2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { useLanguage } from '@/hooks/useLanguage';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useModules } from '@/hooks/useModules';
import { SYSTEM_PAGES_QUERY_KEY } from '@/hooks/useSystemPage';
import { localeFor } from '@/lib/formatDate';
import { parseDesignTokens } from '@/lib/designTokens';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { blockPagePath } from '@/lib/blocks/paths';
import { sanitizeBlocksDoc } from '@/lib/blocks/parse';
import { copySlug, duplicateBlocks } from '@/lib/blocks/duplicate';
import {
  SYSTEM_PAGE_KEYS, SYSTEM_PAGES, isSystemPageKey, systemPagePath, systemPageSlug,
  type SystemPageKey,
} from '@/lib/blocks/systemPages';
import { buildSystemTemplate, systemPageTitle } from '@/lib/blocks/systemTemplates';
import { PageEditor, type VersionSource } from './PageEditor';
import { AiDraftBadge, AiDraftsFailed } from '@/components/admin/AiDraftMark';
import { AiProposalBadge, AiProposalsFailed } from '@/components/admin/AiProposal';
import { useAiDrafts } from '@/hooks/useAiDrafts';
import { useAiProposals } from '@/hooks/useAiProposals';
import { placeProposals, type AiProposalMark } from '@/lib/aiProposals';
import { languageName, pageLanguages, type AppLanguage } from '@/lib/languages';
import { useLanguages } from '@/hooks/useLanguages';
import { useDefaultLanguage } from '@/hooks/useDefaultLanguage';

type PageRow = VersionSource & {
  id: string; status: string; title: string; updated_at: string;
  /** Campaign pages are handled in Admin → Kampanjer and are not shown here. */
  campaign_id?: string | null;
};

/**
 * Admin → Pages: the default hero, the site's system pages (the start page and
 * the module pages) and custom block pages. A system page without a block version shows
 * its built-in look; "Build with blocks" creates a draft from the page's
 * current content. Custom pages are added to the menu under Design → Menu.
 */
export function PagesTab() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { ownerName } = useSiteSettings();
  const { isEnabled } = useModules();
  const { enabled } = useLanguages();
  const { defaultLanguage } = useDefaultLanguage();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  /** A proposed version in a language that the page does not exist in. */
  const [newVersion, setNewVersion] = useState<{ mark: AiProposalMark; source: PageRow } | null>(null);
  const [toDelete, setToDelete] = useState<PageRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const { data: pages = [], isLoading } = useQuery({
    queryKey: ['admin-pages'],
    queryFn: async () => {
      // select('*') so that the list also works before the system_key migration has run.
      const { data, error } = await supabase.from('pages').select('*').order('updated_at', { ascending: false });
      if (error) throw error;
      return data as PageRow[];
    },
  });

  const { drafts: aiDrafts, failed: aiDraftsFailed } = useAiDrafts('page');

  const { proposals: aiProposals, failed: aiProposalsFailed } = useAiProposals('page');
  const { byPage: proposalsFor, versions: proposedVersions } = placeProposals(aiProposals, pages.filter((p) => !p.campaign_id));

  if (newVersion) return <PageEditor pageId={null} source={newVersion.source} proposals={[newVersion.mark]} onClose={() => setNewVersion(null)} />;
  if (editing) {
    return <PageEditor pageId={editing === 'new' ? null : editing} proposals={proposalsFor[editing]} onClose={() => setEditing(null)} />;
  }

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-pages'] });
    queryClient.invalidateQueries({ queryKey: ['block-page'] });
    queryClient.invalidateQueries({ queryKey: [SYSTEM_PAGES_QUERY_KEY] });
  };

  const remove = async () => {
    if (!toDelete) return;
    const { error } = await supabase.from('pages').delete().eq('id', toDelete.id);
    setToDelete(null);
    if (error) { toast.error(t('pages.list.deleteError', { message: error.message })); return; }
    refresh();
    toast.success(t('pages.list.deleted'));
  };

  const systemLanguages = pageLanguages(enabled, pages.filter((p) => isSystemPageKey(p.system_key)).map((p) => p.lang));
  const systemRow = (key: SystemPageKey, lang: AppLanguage) => pages.find((p) => p.system_key === key && p.lang === lang);
  const proposedSystem = (key: SystemPageKey, lang: AppLanguage) => proposedVersions.filter((v) => v.source.system_key === key && v.mark.lang === lang);
  const proposedCustom = proposedVersions.filter((v) => !isSystemPageKey(v.source.system_key));
  const customPages = pages.filter((p) => !isSystemPageKey(p.system_key) && !p.campaign_id);

  /** Creates the system page's first block version (draft) from today's content and opens it. */
  const createSystemPage = async (key: SystemPageKey, lang: AppLanguage) => {
    setBusy(`${key}-${lang}`);
    try {
      const contentPage = key === 'start' ? 'index' : key;
      const [contentRes, tokensRes] = await Promise.all([
        supabase.from('site_content').select('page, lang, key, value').in('page', key === 'start' ? ['index', 'blogg'] : [contentPage]).in('lang', [lang, 'sv']),
        supabase.from('admin_settings').select('key, value').in('key', ['design_tokens', 'primary_color']),
      ]);
      // Read error ⇒ no draft (otherwise default texts would replace the site's content).
      const readError = contentRes.error ?? tokensRes.error;
      if (readError) { toast.error(t('pages.system.readError', { message: readError.message })); return; }
      const rows = contentRes.data ?? [];
      const mapFor = (page: string, l: string) => Object.fromEntries(rows.filter((r) => r.page === page && r.lang === l).map((r) => [r.key, r.value]));
      const settings = Object.fromEntries((tokensRes.data ?? []).map((r) => [r.key, r.value]));
      const doc = buildSystemTemplate({
        key, lang,
        content: mapFor(contentPage, lang),
        svContent: mapFor(contentPage, 'sv'),
        blogSubtitle: key === 'start' ? (mapFor('blogg', lang).subtitle ?? null) : null,
        tokens: parseDesignTokens(settings.design_tokens ?? null, settings.primary_color ?? null),
        ownerName,
        isEnabled,
      });
      const { data, error } = await supabase.from('pages').insert({
        slug: systemPageSlug(key),
        lang,
        status: 'draft',
        title: systemPageTitle(key, lang),
        system_key: key,
        blocks: sanitizeBlocksDoc(doc) as unknown as Json,
      }).select('id').single();
      if (error) {
        const e = error as { code?: string; message: string };
        toast.error(e.code === '42703' || e.code === 'PGRST204' ? t('pages.system.migrationMissing') : t('pages.editor.saveError', { message: e.message }));
        return;
      }
      refresh();
      setEditing(data.id);
    } finally {
      setBusy(null);
    }
  };

  /** Copies a page (also a system page) to a new custom page as a draft and opens the copy. */
  const duplicate = async (row: PageRow) => {
    setBusy(row.id);
    try {
      const { data: full, error } = await supabase.from('pages').select('*').eq('id', row.id).single();
      if (error || !full) { toast.error(t('pages.list.duplicateError', { message: error?.message ?? '' })); return; }
      const base = isSystemPageKey(row.system_key) ? row.system_key : row.slug.replace(/-kopia(-\d+)?$/, '');
      const slug = copySlug(base, pages.filter((p) => p.lang === row.lang).map((p) => p.slug), t('pages.list.slugCopy', { lng: row.lang }));
      const { data, error: insertError } = await supabase.from('pages').insert({
        slug,
        lang: row.lang,
        status: 'draft',
        title: t('pages.list.copyTitle', { title: row.title }).slice(0, 200),
        seo_title: full.seo_title,
        seo_description: full.seo_description,
        og_image_url: full.og_image_url,
        blocks: duplicateBlocks(full.blocks) as unknown as Json,
      }).select('id').single();
      if (insertError) { toast.error(t('pages.list.duplicateError', { message: insertError.message })); return; }
      refresh();
      toast.success(t('pages.list.duplicated'));
      setEditing(data.id);
    } finally {
      setBusy(null);
    }
  };

  const fmt = new Intl.DateTimeFormat(localeFor(language), { dateStyle: 'medium', timeStyle: 'short' });
  const statusBadge = (status: string) => (
    <Badge variant={status === 'published' ? 'default' : 'secondary'}>
      {t(status === 'published' ? 'common.published' : 'common.draft')}
    </Badge>
  );
  const iconButton = (label: string, icon: React.ReactNode, onClick: () => void, opts: { danger?: boolean; disabled?: boolean } = {}) => (
    <Button
      type="button" variant="ghost" size="sm" onClick={onClick} title={label} disabled={opts.disabled}
      className={opts.danger ? 'text-destructive hover:text-destructive' : undefined}
    >
      {icon}<span className="sr-only">{label}</span>
    </Button>
  );

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">{t('pages.standardHeroMoved')}</p>

      <AiProposalsFailed failed={aiProposalsFailed} />
      {/* ── System pages ── */}
      <section className="space-y-3" aria-labelledby="system-pages-title">
        <div>
          <h2 id="system-pages-title" className="font-semibold text-lg">{t('pages.system.title')}</h2>
          <p className="text-sm text-muted-foreground max-w-2xl">{t('pages.system.desc')}</p>
        </div>
        {isLoading ? (
          <div className="py-8 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <ul className="space-y-2">
            {SYSTEM_PAGE_KEYS.map((key) => {
              const mod = SYSTEM_PAGES[key].module;
              const off = !!mod && !isEnabled(mod);
              const name = t(`pages.system.names.${key}`);
              return (
                <li key={key} className="bg-card border border-border rounded-lg px-4 py-3 grid gap-x-6 gap-y-2 md:grid-cols-[12rem_1fr]">
                  <div>
                    <span className="font-medium">{name}</span>
                    {off && <Badge variant="outline" className="ml-2">{t('pages.system.moduleOff')}</Badge>}
                    <p className="text-xs text-muted-foreground">{systemPagePath(key, defaultLanguage)}</p>
                  </div>
                  {/* As many columns as fit; more languages wrap to new rows. */}
                  <div className="grid gap-x-6 gap-y-1 grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
                  {systemLanguages.map((lang) => {
                    const row = systemRow(key, lang);
                    const label = `${name} (${lang.toUpperCase()})`;
                    return (
                      <div key={lang} className="flex items-center gap-1.5 min-h-9">
                        <Badge variant="outline" className="min-w-9 justify-center" title={languageName(lang)}>{lang.toUpperCase()}</Badge>
                        {row ? (
                          <>
                            {statusBadge(row.status)}
                            <AiProposalBadge count={proposalsFor[row.id]?.length} />
                            {iconButton(`${t('pages.list.edit')} ${label}`, <Edit className="w-4 h-4" />, () => setEditing(row.id))}
                            <Button asChild type="button" variant="ghost" size="sm" title={t('pages.editor.view')}>
                              <a href={systemPagePath(key, lang)} target="_blank" rel="noopener noreferrer">
                                <ExternalLink className="w-4 h-4" /><span className="sr-only">{t('pages.editor.view')} {label}</span>
                              </a>
                            </Button>
                            {iconButton(`${t('pages.list.duplicate')} ${label}`, <Copy className="w-4 h-4" />, () => duplicate(row), { disabled: busy !== null })}
                            {iconButton(`${t('pages.system.revert')} ${label}`, <Trash2 className="w-4 h-4" />, () => setToDelete(row), { danger: true })}
                          </>
                        ) : (
                          <>
                            <span className="text-xs text-muted-foreground">{t('pages.system.builtIn')}</span>
                            {proposedSystem(key, lang).slice(0, 1).map((v) => (
                              <Button
                                key={v.mark.id} type="button" variant="outline" size="sm" className="h-7 text-xs border-primary"
                                onClick={() => setNewVersion(v)} aria-label={`${t('aiProposals.review')}: ${label}`}
                              >
                                <Sparkles className="w-3.5 h-3.5 mr-1" aria-hidden="true" />{t('aiProposals.review')}
                              </Button>
                            ))}
                            <Button
                              type="button" variant="outline" size="sm" className="h-7 text-xs ml-auto"
                              disabled={busy !== null}
                              onClick={() => createSystemPage(key, lang)}
                              aria-label={`${t('pages.system.create')}: ${label}`}
                            >
                              {busy === `${key}-${lang}` ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Wand2 className="w-3.5 h-3.5 mr-1" />}
                              {t('pages.system.create')}
                            </Button>
                          </>
                        )}
                      </div>
                    );
                  })}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Custom pages ── */}
      <section className="space-y-3" aria-labelledby="custom-pages-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="custom-pages-title" className="font-semibold text-lg">{t('pages.list.title')}</h2>
            <p className="text-sm text-muted-foreground max-w-2xl">{t('pages.list.desc')}</p>
          </div>
          <Button type="button" onClick={() => setEditing('new')}>
            <Plus className="w-4 h-4 mr-1" /> {t('pages.list.new')}
          </Button>
        </div>

        <AiDraftsFailed failed={aiDraftsFailed} />
        {proposedCustom.length > 0 && (
          <ul className="space-y-2" aria-label={t('aiProposals.newVersions')}>
            {proposedCustom.map((v) => (
              <li key={v.mark.id} className="bg-card border border-primary rounded-lg px-4 py-3 flex flex-wrap items-center gap-3">
                <p className="flex-1 min-w-0 text-sm">
                  <span className="font-medium">{v.source.title}</span>: {t('aiProposals.newVersionOf', { language: languageName(v.mark.lang) })}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => setNewVersion(v)} aria-label={`${t('aiProposals.review')}: ${v.source.title} (${v.mark.lang.toUpperCase()})`}>
                  {t('aiProposals.review')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {isLoading ? null : customPages.length === 0 ? (
          <p className="text-sm text-muted-foreground border border-dashed border-border rounded-lg p-8 text-center">{t('pages.list.empty')}</p>
        ) : (
          <ul className="space-y-2">
            {customPages.map((p) => {
              const path = blockPagePath(p.slug, p.lang);
              return (
                <li key={p.id} className="bg-card border border-border rounded-lg px-4 py-3 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{p.title}</span>
                      {statusBadge(p.status)}
                      <Badge variant="outline">{p.lang.toUpperCase()}</Badge>
                      {p.status !== 'published' && <AiDraftBadge draft={aiDrafts[p.id]} />}
                      <AiProposalBadge count={proposalsFor[p.id]?.length} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {path} · {t('pages.list.updated', { date: fmt.format(new Date(p.updated_at)) })}
                    </p>
                  </div>
                  <Button asChild type="button" variant="ghost" size="sm">
                    <a href={path} target="_blank" rel="noopener noreferrer" title={t('pages.editor.view')}>
                      <ExternalLink className="w-4 h-4" /><span className="sr-only">{t('pages.editor.view')} {p.title}</span>
                    </a>
                  </Button>
                  {iconButton(`${t('pages.list.duplicate')} ${p.title}`, busy === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Copy className="w-4 h-4" />, () => duplicate(p), { disabled: busy !== null })}
                  {iconButton(`${t('pages.list.edit')} ${p.title}`, <Edit className="w-4 h-4" />, () => setEditing(p.id))}
                  {iconButton(`${t('pages.list.delete')} ${p.title}`, <Trash2 className="w-4 h-4" />, () => setToDelete(p), { danger: true })}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <AlertDialog open={!!toDelete} onOpenChange={(open) => { if (!open) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(isSystemPageKey(toDelete?.system_key) ? 'pages.system.revert' : 'pages.list.delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {isSystemPageKey(toDelete?.system_key)
                ? t('pages.system.confirmRevert', { page: t(`pages.system.names.${toDelete!.system_key}`), lang: toDelete!.lang.toUpperCase() })
                : t('pages.list.confirmDelete', { title: toDelete?.title ?? '' })}
              {toDelete && aiProposals.some((p) => p.itemId === toDelete.id) && ` ${t('aiProposals.deletedToo')}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={remove} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {t(isSystemPageKey(toDelete?.system_key) ? 'pages.system.revert' : 'pages.list.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
