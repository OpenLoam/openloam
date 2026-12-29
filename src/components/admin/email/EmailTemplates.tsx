import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Copy, FilePlus2, Loader2, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { cleanTranslations } from '@/lib/contentTranslations';
import { localeFor } from '@/lib/formatDate';
import {
  EMAIL_TEMPLATES_KEY, MAX_TEMPLATE_NAME_LENGTH, createEmailTemplate, deleteEmailTemplate, duplicateName,
  fetchEmailTemplates, normalizeTemplateName, updateEmailTemplate,
  type EmailTemplate, type EmailTemplateContent,
} from './templateStore';

/**
 * Templates for manual emails: save the current mail as a template, load one into the
 * form, rename, duplicate, update and delete. Admin only (RLS on email_templates).
 */
export function EmailTemplates({
  current, activeId, onApply, onActiveChange, onSaved,
}: {
  /** What the form holds right now. */
  current: EmailTemplateContent;
  /** The template that was last loaded into the form (null = none). */
  activeId: string | null;
  onApply: (template: EmailTemplate) => void;
  onActiveChange: (id: string | null) => void;
  /** The form's texts are now in a template. */
  onSaved?: () => void;
}) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [toDelete, setToDelete] = useState<EmailTemplate | null>(null);

  const { data: templates = [], isLoading, isError } = useQuery({
    queryKey: EMAIL_TEMPLATES_KEY,
    queryFn: fetchEmailTemplates,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATES_KEY });
  const failed = (e: unknown) => toast.error(t('email.templates.actionFailed', { msg: e instanceof Error ? e.message : String(e) }));
  const formEmpty = !current.subject.trim() && !current.html.trim() && !current.subject_en.trim() && !current.html_en.trim()
    && Object.keys(cleanTranslations(current.translations)).length === 0;

  const create = useMutation({
    mutationFn: ({ name, content }: { name: string; content: EmailTemplateContent }) => createEmailTemplate(name, content),
    onSuccess: () => { toast.success(t('email.templates.saved')); void refresh(); },
    onError: failed,
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<EmailTemplateContent> & { name?: string } }) => updateEmailTemplate(id, patch),
    onSuccess: () => void refresh(),
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteEmailTemplate(id),
    onSuccess: (_d, id) => {
      if (id === activeId) onActiveChange(null);
      toast.success(t('email.templates.deleted'));
      void refresh();
    },
    onError: failed,
  });

  const handleSave = () => {
    const name = normalizeTemplateName(saveName);
    if (!name) return;
    create.mutate({ name, content: current }, { onSuccess: () => { onSaved?.(); setSaveOpen(false); setSaveName(''); } });
  };

  const handleRename = (tpl: EmailTemplate) => {
    const name = normalizeTemplateName(renameValue);
    if (!name || name === tpl.name) { setRenameId(null); return; }
    update.mutate({ id: tpl.id, patch: { name } }, { onSuccess: () => setRenameId(null) });
  };

  const handleDuplicate = (tpl: EmailTemplate) => {
    create.mutate({
      name: duplicateName(tpl.name, t('common.copySuffix')),
      content: { subject: tpl.subject, subject_en: tpl.subject_en, html: tpl.html, html_en: tpl.html_en, translations: tpl.translations, email_type: tpl.email_type },
    });
  };

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(localeFor(language));

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{t('email.templates.title')}</p>
          <p className="text-xs text-muted-foreground">{t('email.templates.hint')}</p>
        </div>
        <Button size="sm" variant="outline" className="gap-1.5 shrink-0" disabled={formEmpty} onClick={() => setSaveOpen(true)}>
          <FilePlus2 className="w-3.5 h-3.5" />{t('email.templates.saveAs')}
        </Button>
      </div>

      {isLoading && <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" />{t('email.templates.loading')}</p>}
      {isError && <p className="text-xs text-destructive">{t('email.templates.loadError')}</p>}
      {!isLoading && !isError && templates.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('email.templates.empty')}</p>
      )}

      {templates.length > 0 && (
        <ul className="divide-y divide-border border border-border rounded-lg max-h-64 overflow-y-auto">
          {templates.map((tpl) => (
            <li key={tpl.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${tpl.id === activeId ? 'bg-accent/5' : ''}`}>
              {renameId === tpl.id ? (
                <>
                  <Input
                    value={renameValue}
                    maxLength={MAX_TEMPLATE_NAME_LENGTH}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleRename(tpl); if (e.key === 'Escape') setRenameId(null); }}
                    className="h-8 flex-1"
                    aria-label={t('email.templates.name')}
                    autoFocus
                  />
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleRename(tpl)} aria-label={t('common.save')}><Check className="w-4 h-4" /></Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setRenameId(null)} aria-label={t('common.cancel')}><X className="w-4 h-4" /></Button>
                </>
              ) : (
                <>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-foreground truncate">{tpl.name}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {t(`email.types.${tpl.email_type}`, { defaultValue: tpl.email_type })} · {formatDate(tpl.updated_at)}
                    </p>
                  </div>
                  <Button size="sm" variant={tpl.id === activeId ? 'default' : 'outline'} onClick={() => onApply(tpl)}>
                    {t('email.templates.use')}
                  </Button>
                  {tpl.id === activeId && (
                    <Button
                      size="icon" variant="ghost" className="h-8 w-8" disabled={formEmpty || update.isPending}
                      title={t('email.templates.updateWithCurrent')} aria-label={t('email.templates.updateWithCurrent')}
                      onClick={() => update.mutate({ id: tpl.id, patch: current }, { onSuccess: () => { onSaved?.(); toast.success(t('email.templates.updated')); } })}
                    >
                      <RefreshCw className="w-4 h-4" />
                    </Button>
                  )}
                  <Button size="icon" variant="ghost" className="h-8 w-8" title={t('email.templates.rename')} aria-label={t('email.templates.rename')}
                    onClick={() => { setRenameId(tpl.id); setRenameValue(tpl.name); }}>
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8" title={t('email.templates.duplicate')} aria-label={t('email.templates.duplicate')}
                    disabled={create.isPending} onClick={() => handleDuplicate(tpl)}>
                    <Copy className="w-4 h-4" />
                  </Button>
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" title={t('email.templates.delete')} aria-label={t('email.templates.delete')}
                    onClick={() => setToDelete(tpl)}>
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('email.templates.saveTitle')}</DialogTitle>
            <DialogDescription>{t('email.templates.saveDesc')}</DialogDescription>
          </DialogHeader>
          <Input
            value={saveName}
            maxLength={MAX_TEMPLATE_NAME_LENGTH}
            onChange={(e) => setSaveName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
            placeholder={t('email.templates.namePlaceholder')}
            aria-label={t('email.templates.name')}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={handleSave} disabled={!normalizeTemplateName(saveName) || create.isPending}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={toDelete !== null} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('email.templates.deleteTitle', { name: toDelete?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('email.templates.deleteDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (toDelete) remove.mutate(toDelete.id); setToDelete(null); }}>
              {t('email.templates.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
