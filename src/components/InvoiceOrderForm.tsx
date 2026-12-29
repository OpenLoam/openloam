import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, FileText } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { formatCurrency } from '@/lib/formatDate';
import { taxApplies, taxName } from '@/lib/taxProfile';
import {
  formValuesFromProfile, invoiceAmounts, KNOWN_INVOICE_ERRORS, submitInvoiceOrder, validateInvoiceForm,
  type InvoiceFormValues, type InvoiceTarget,
} from '@/lib/invoiceOrder';
import { functionErrorText } from '@/lib/functionError';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { StatusMessage } from '@/components/StatusMessage';
import { fieldErrorProps, useErrorFocus } from '@/hooks/useErrorFocus';

type Props = {
  /** Service, or course with cohort (and purchase type). */
  target: InvoiceTarget;
  /** Net amount (in the smallest unit, öre/cent, excl. tax) after any coupon, calculated by the page; the server recalculates. */
  netCents: number;
  currency: string;
  couponCode?: string;
  onOrdered: () => void;
  /** Off when something is missing before the order (e.g. no cohort selected). */
  disabled?: boolean;
};

const EMPTY: InvoiceFormValues = { name: '', orgNr: '', address: '', email: '', reference: '' };

/**
 * "Pay by invoice" for company purchases of services and courses. Requires login (the page only shows the purchase form then),
 * prefilled from the profile; the server saves the changes back. The amounts here are display only: the server
 * calculates price, coupon and tax itself.
 */
export function InvoiceOrderForm({ target, netCents, currency, couponCode, onOrdered, disabled }: Props) {
  const { t } = useTranslation('tjanstsida');
  const { user } = useAuth();
  const { language } = useLanguage();
  const { taxProfile } = useTaxProfile();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<InvoiceFormValues>(EMPTY);
  const [domestic, setDomestic] = useState(false);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const { formRef, focusFirstError } = useErrorFocus();

  const { data: profile } = useQuery({
    queryKey: ['invoice-profile', user?.id],
    enabled: !!user && open,
    queryFn: async () => {
      // select('*'): the new columns are not in the generated types yet.
      const { data } = await supabase.from('profiles').select('*').eq('id', user!.id).maybeSingle();
      return (data ?? null) as Record<string, unknown> | null;
    },
  });
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (!profile || prefilled) return;
    const fromProfile = formValuesFromProfile(profile);
    setValues({ ...fromProfile, email: fromProfile.email || user?.email || '' });
    setPrefilled(true);
  }, [profile, prefilled, user?.email]);

  const countryName = useMemo(() => {
    try { return new Intl.DisplayNames([language], { type: 'region' }).of(taxProfile.country) ?? taxProfile.country; }
    catch { return taxProfile.country; }
  }, [language, taxProfile.country]);

  const errors = validateInvoiceForm(values, taxProfile);
  const amounts = invoiceAmounts(netCents, taxProfile);
  const set = (k: keyof InvoiceFormValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const fieldError = (k: keyof InvoiceFormValues) => (touched && errors[k] ? t(`invoiceErrors.${errors[k]}`) : null);

  // Read out with the field, which gets the focus: several alerts at once would drown each other.
  const errorText = (k: keyof InvoiceFormValues) => fieldError(k) && (
    <StatusMessage kind="text" id={`inv-${k}-error`} className="text-xs text-destructive">{fieldError(k)}</StatusMessage>
  );
  const invalid = (k: keyof InvoiceFormValues) => fieldErrorProps(!!fieldError(k), `inv-${k}-error`);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setServerError('');
    if (Object.keys(errors).length > 0 || !domestic) { focusFirstError(); return; }
    setSubmitting(true);
    try {
      const res = await submitInvoiceOrder({ target, couponCode, values });
      if (res.ok) { onOrdered(); return; }
      setServerError((KNOWN_INVOICE_ERRORS as readonly string[]).includes(res.error)
        ? t(`invoiceErrors.${res.error}`, { country: countryName })
        : (res.status < 500 && functionErrorText(t, res.body)) || t('invoiceErrors.generic'));
    } catch {
      setServerError(t('invoiceErrors.generic'));
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <Button type="button" size="lg" variant="outline" onClick={() => setOpen(true)} disabled={netCents <= 0 || disabled}>
        <FileText className="w-4 h-4 mr-2" />
        {t('payWithInvoice')}
      </Button>
    );
  }

  const taxLabel = taxName(taxProfile, language);
  return (
    <form ref={formRef} onSubmit={submit} className="rounded-lg border border-border p-5 space-y-4" noValidate>
      <div>
        <h3 className="font-display text-lg font-semibold text-foreground">{t('invoiceTitle')}</h3>
        <p className="text-sm text-muted-foreground">{t(target.kind === 'course' ? 'invoiceIntroCourse' : 'invoiceIntro')}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="inv-name">{t('invoiceCompanyName')}</Label>
          <Input id="inv-name" value={values.name} onChange={set('name')} {...invalid('name')} maxLength={200} autoComplete="organization" />
          {errorText('name')}
        </div>
        <div className="space-y-1">
          <Label htmlFor="inv-org">{t('invoiceOrgNr')}</Label>
          <Input id="inv-org" value={values.orgNr} onChange={set('orgNr')} {...invalid('orgNr')} maxLength={40} />
          {errorText('orgNr')}
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="inv-address">{t('invoiceAddress')}</Label>
        <Textarea id="inv-address" value={values.address} onChange={set('address')} {...invalid('address')} maxLength={500} rows={3} autoComplete="street-address" />
        {errorText('address')}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="inv-email">{t('invoiceEmail')}</Label>
          <Input id="inv-email" type="email" autoComplete="email" value={values.email} onChange={set('email')} {...invalid('email')} maxLength={254} />
          {errorText('email')}
        </div>
        <div className="space-y-1">
          <Label htmlFor="inv-ref">{t('invoiceReference')}</Label>
          <Input id="inv-ref" value={values.reference} onChange={set('reference')} {...invalid('reference')} maxLength={100} />
          {errorText('reference')}
        </div>
      </div>

      <div className="flex items-start gap-2">
        <Checkbox id="inv-domestic" checked={domestic} onCheckedChange={(c) => setDomestic(c === true)} className="mt-0.5" {...fieldErrorProps(touched && !domestic, 'inv-domestic-error')} />
        <Label htmlFor="inv-domestic" className="text-sm font-normal leading-snug">
          {t('invoiceDomestic', { country: countryName })}
        </Label>
      </div>
      {touched && !domestic && <StatusMessage kind="text" id="inv-domestic-error" className="text-xs text-destructive">{t('invoiceErrors.domestic', { country: countryName })}</StatusMessage>}

      <dl className="text-sm space-y-1">
        <div className="flex justify-between"><dt className="text-muted-foreground">{t('invoiceNet', { tax: taxLabel })}</dt>
          <dd>{formatCurrency(amounts.netCents, currency, language)}</dd></div>
        {taxApplies(taxProfile) && (
          <div className="flex justify-between"><dt className="text-muted-foreground">{t('invoiceTax', { tax: taxLabel, rate: amounts.taxRate })}</dt>
            <dd>{formatCurrency(amounts.taxCents, currency, language)}</dd></div>
        )}
        <div className="flex justify-between font-semibold"><dt>{t('invoiceTotal')}</dt>
          <dd>{formatCurrency(amounts.grossCents, currency, language)}</dd></div>
      </dl>

      {serverError && <StatusMessage kind="error" className="text-sm">{serverError}</StatusMessage>}
      <div className="flex gap-2">
        <Button type="submit" disabled={submitting}>
          {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          {submitting ? t('invoiceSubmitting') : t('invoiceSubmit')}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={submitting}>{t('invoiceCancel')}</Button>
      </div>
    </form>
  );
}
