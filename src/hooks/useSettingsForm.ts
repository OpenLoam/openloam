import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAdminSettings } from '@/hooks/useAdminSettings';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { saveAdminSettings } from '@/lib/privateSettings';

/**
 * A card with text fields from `admin_settings`, saved with its own button. It holds and saves only what has been
 * changed, so saving one card never undoes unsaved or newer values in another. `name`: see `useUnsavedGuard`.
 */
export function useSettingsForm<K extends string>(keys: readonly K[], name?: string) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { data: settings } = useAdminSettings();
  const [edits, setEdits] = useState<Partial<Record<K, string>>>({});
  const [saving, setSaving] = useState(false);

  const value = (key: K) => edits[key] ?? settings?.[key] ?? '';
  const changed = settings ? keys.filter((key) => value(key).trim() !== (settings[key] ?? '').trim()) : [];
  const dirty = changed.length > 0;
  useUnsavedGuard(dirty, name);

  const save = async () => {
    setSaving(true);
    const values = Object.fromEntries(changed.map((key) => [key, value(key).trim()])) as Record<string, string>;
    const error = await saveAdminSettings(values);
    setSaving(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    // Known at once, so that the card does not count as unsaved until it has been fetched again.
    queryClient.setQueryData<Record<string, string>>(['admin-settings'], (old) => ({ ...old, ...values }));
    // What was typed while saving is still an edit.
    setEdits((now) => Object.fromEntries(
      Object.entries<string | undefined>(now).filter(([key, v]) => v?.trim() !== values[key]),
    ) as typeof now);
    void queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    void queryClient.invalidateQueries({ queryKey: ['site-settings'] });
    toast.success(t('common.saved'));
  };

  return {
    ready: !!settings, dirty, saving, save, value,
    set: (key: K, next: string) => setEdits((now) => ({ ...now, [key]: next })),
  };
}
export type SettingsForm<K extends string> = ReturnType<typeof useSettingsForm<K>>;
