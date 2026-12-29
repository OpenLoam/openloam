import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useInstructorBilling, useUpdateInstructorBilling } from '@/hooks/useInstructorBilling';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { MAX_CREDIT_DAYS, parseMajorAmount } from '@/lib/instructorBilling';

import { toMajor } from '@/components/admin/fees/feeOverrides';

/**
 * Admin → Fees → Settings (moved from Settings 2026-12-12): fee per enrolment for instructors.
 * Price and terms only: whether a fee is charged is the module switch under Settings → Modules.
 * The default price is saved in admin_settings.instructor_billing (publicly readable, only price and terms);
 * own prices per instructor are edited under Avgifter → Utbildare (InstructorFeeOverride).
 * The fee applies to enrolments made after the surcharge, in courses where an instructor is charged.
 */
export function InstructorBillingSettings({ onGoToModules }: { onGoToModules: () => void }) {
  const { t } = useTranslation('admin');
  const { billing, isLoaded } = useInstructorBilling();
  const updateBilling = useUpdateInstructorBilling();

  const [fee, setFee] = useState('');
  const [currency, setCurrency] = useState('SEK');
  const [creditDays, setCreditDays] = useState('14');
  const [inclTax, setInclTax] = useState(false);
  const [saving, setSaving] = useState(false);

  const { loaded, saved } = useUnsavedForm({ fee, currency, creditDays, inclTax });
  useEffect(() => {
    if (!isLoaded) return;
    setFee(toMajor(billing.feeCents));
    setCurrency(billing.currency);
    setCreditDays(String(billing.creditDays));
    setInclTax(billing.pricesIncludeTax);
    loaded();
  }, [isLoaded, billing, loaded]);

  const feeCents = parseMajorAmount(fee);
  const days = /^\d{1,3}$/.test(creditDays.trim()) ? Number(creditDays) : NaN;
  const cur = currency.trim().toUpperCase();
  const valid = feeCents !== null && /^[A-Z]{3}$/.test(cur) && days >= 0 && days <= MAX_CREDIT_DAYS;

  const save = async () => {
    if (!valid || feeCents === null) return;
    setSaving(true);
    try {
      // The latest row keeps its `enabled`: this form never turns charging on or off.
      await updateBilling((latest) => ({ ...latest, feeCents, currency: cur, creditDays: days, pricesIncludeTax: inclTax }));
      saved();
      toast.success(t('fees.settings.saved'));
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: (e as Error).message }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('fees.settings.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('fees.settings.intro')}</p>
      </div>
      {isLoaded && (
        <p className="text-sm text-muted-foreground">
          {t(billing.enabled ? 'fees.settings.chargingOn' : 'fees.settings.chargingOff')}{' '}
          <button type="button" className="underline underline-offset-2" onClick={onGoToModules}>{t('fees.goToModules')}</button>
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="fees-amount">{t('fees.settings.fee')}</Label>
          <Input id="fees-amount" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} aria-invalid={feeCents === null} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="fees-currency">{t('fees.settings.currency')}</Label>
          <Input id="fees-currency" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="fees-credit">{t('fees.settings.creditDays')}</Label>
          <Input id="fees-credit" inputMode="numeric" value={creditDays} onChange={(e) => setCreditDays(e.target.value)} />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('fees.settings.creditDaysHint')}</p>
      <div className="flex items-start gap-3">
        <Checkbox id="fees-incl" checked={inclTax} onCheckedChange={(v) => setInclTax(v === true)} />
        <Label htmlFor="fees-incl" className="cursor-pointer">{t('fees.settings.inclTax')}</Label>
      </div>
      {!valid && <p className="text-sm text-destructive">{t('fees.settings.invalid')}</p>}
      <Button size="sm" onClick={save} disabled={!valid || saving || !isLoaded}>
        {saving && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
        {t('fees.settings.save')}
      </Button>
    </div>
  );
}
