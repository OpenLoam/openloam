import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { parseMajorAmount } from '@/lib/instructorBilling';
import { FEE_OVERRIDES_QUERY_KEY, toMajor, type InstructorFeeRow } from './feeOverrides';

/** Input + save for one instructor's own fee, via the admin-only RPC set_instructor_fee. */
export function InstructorFeeOverride({ row }: { row: InstructorFeeRow }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const initial = row.instructor_fee_cents === null ? '' : toMajor(row.instructor_fee_cents);
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(initial), [initial]);
  useUnsavedGuard(value.trim() !== initial);

  const cents = value.trim() === '' ? null : parseMajorAmount(value);
  const invalid = value.trim() !== '' && cents === null;
  const label = row.name || row.email || row.id;

  const save = async () => {
    if (invalid) return;
    setBusy(true);
    const { error } = await supabase.rpc('set_instructor_fee', { p_user: row.id, p_fee_cents: cents as number });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    await queryClient.invalidateQueries({ queryKey: FEE_OVERRIDES_QUERY_KEY });
    toast.success(t('fees.settings.overrideSaved', { name: label }));
  };

  return (
    <div className="flex items-center gap-2">
      <Input
        className="w-24 h-8"
        inputMode="decimal"
        value={value}
        placeholder={t('fees.settings.overrideDefault')}
        onChange={(e) => setValue(e.target.value)}
        aria-label={t('fees.settings.overrideLabel', { name: label })}
        aria-invalid={invalid}
      />
      <Button size="sm" variant="outline" onClick={save} disabled={busy || invalid || value === initial}>
        {busy && <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />}
        {t('fees.settings.overrideSave')}
      </Button>
    </div>
  );
}
