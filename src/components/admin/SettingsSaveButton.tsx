import { useTranslation } from 'react-i18next';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** The save button of a card built with `useSettingsForm`. */
export function SettingsSaveButton({ form, label }: { form: { dirty: boolean; saving: boolean; save: () => Promise<void> }; label?: string }) {
  const { t } = useTranslation('admin');
  return (
    <Button type="button" onClick={() => void form.save()} disabled={!form.dirty || form.saving}>
      {form.saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" /> : <Check className="w-4 h-4 mr-2" aria-hidden="true" />}
      {label ?? t('common.save')}
    </Button>
  );
}
