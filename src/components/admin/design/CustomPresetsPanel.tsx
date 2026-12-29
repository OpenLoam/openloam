import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Pencil, Trash2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useCustomPresets } from '@/hooks/useCustomPresets';
import {
  CUSTOM_PRESETS_KEY, CUSTOM_PRESETS_QUERY_KEY, MAX_CUSTOM_PRESETS, MAX_PRESET_NAME_LENGTH,
  addCustomPreset, removeCustomPreset, renameCustomPreset, serializeCustomPresets, customPresetRef,
  type CustomPreset,
} from '@/lib/customPresets';
import type { DesignTokens } from '@/lib/designTokens';
import { Section } from './controls';

/**
 * Save the current theme as a custom preset, rename and delete. Only writes
 * `admin_settings.custom_design_presets`, never `design_tokens`. Choosing a
 * preset (in PresetPicker) is handled by DesignSettings.
 */
export function CustomPresetsPanel({
  current, onSaved,
}: {
  current: DesignTokens;
  /** Called with the reference (`custom:<id>`) when a new preset has been saved, so that it becomes selected. */
  onSaved: (ref: string) => void;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { presets } = useCustomPresets();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [toDelete, setToDelete] = useState<CustomPreset | null>(null);

  const persist = async (next: CustomPreset[]): Promise<boolean> => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: CUSTOM_PRESETS_KEY, value: serializeCustomPresets(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return false; }
    queryClient.setQueryData(CUSTOM_PRESETS_QUERY_KEY, serializeCustomPresets(next));
    queryClient.invalidateQueries({ queryKey: CUSTOM_PRESETS_QUERY_KEY });
    return true;
  };

  const full = presets.length >= MAX_CUSTOM_PRESETS;

  const handleAdd = async () => {
    const id = crypto.randomUUID();
    const next = addCustomPreset(presets, name, current, id);
    if (!next) return;
    if (await persist(next)) {
      setName('');
      toast.success(t('design.customPresets.saved'));
      onSaved(customPresetRef(id));
    }
  };

  const handleRename = async (id: string) => {
    const next = renameCustomPreset(presets, id, editName);
    if (!next) return;
    if (await persist(next)) setEditId(null);
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    await persist(removeCustomPreset(presets, toDelete.id));
    setToDelete(null);
  };

  return (
    <Section title={t('design.customPresets.title')} desc={t('design.customPresets.desc')}>
      <form
        className="flex flex-wrap gap-2 items-end"
        onSubmit={(e) => { e.preventDefault(); void handleAdd(); }}
      >
        <div className="flex-1 min-w-[12rem]">
          <label htmlFor="custom-preset-name" className="text-sm font-medium block mb-1">{t('design.customPresets.nameLabel')}</label>
          <Input
            id="custom-preset-name" value={name} maxLength={MAX_PRESET_NAME_LENGTH}
            placeholder={t('design.customPresets.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={busy || full || !name.trim()}>{t('design.customPresets.saveCurrent')}</Button>
      </form>
      {full && <p className="text-sm text-muted-foreground">{t('design.customPresets.full', { max: MAX_CUSTOM_PRESETS })}</p>}

      {presets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('design.customPresets.empty')}</p>
      ) : (
        <ul className="divide-y divide-border border border-border rounded-lg">
          {presets.map((p) => (
            <li key={p.id} className="flex items-center gap-2 p-2">
              {editId === p.id ? (
                <form
                  className="flex flex-1 items-center gap-2"
                  onSubmit={(e) => { e.preventDefault(); void handleRename(p.id); }}
                >
                  <Input
                    aria-label={t('design.customPresets.nameLabel')} value={editName} autoFocus
                    maxLength={MAX_PRESET_NAME_LENGTH} onChange={(e) => setEditName(e.target.value)}
                  />
                  <Button type="submit" size="icon" variant="ghost" disabled={busy || !editName.trim()} aria-label={t('design.customPresets.rename')}>
                    <Check className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" onClick={() => setEditId(null)} aria-label={t('common.cancel')}>
                    <X className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="flex gap-1" aria-hidden="true">
                    {[p.tokens.colors.primary, p.tokens.colors.accent ?? p.tokens.colors.primary, p.tokens.colors.background ?? '#ffffff'].map((c, i) => (
                      <span key={i} className="w-4 h-4 rounded-full border border-border" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="flex-1 text-sm font-medium truncate">{p.name}</span>
                  <Button
                    type="button" size="icon" variant="ghost" disabled={busy}
                    aria-label={t('design.customPresets.renameAria', { name: p.name })}
                    onClick={() => { setEditId(p.id); setEditName(p.name); }}
                  >
                    <Pencil className="w-4 h-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button" size="icon" variant="ghost" disabled={busy}
                    aria-label={t('design.customPresets.deleteAria', { name: p.name })}
                    onClick={() => setToDelete(p)}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={toDelete !== null} onOpenChange={(o) => { if (!o) setToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('design.customPresets.deleteTitle', { name: toDelete?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>{t('design.customPresets.deleteDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()}>{t('design.customPresets.delete')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}
