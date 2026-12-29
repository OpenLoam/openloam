import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { useLanguage } from '@/hooks/useLanguage';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { formatCurrency } from '@/lib/formatDate';
import { readFunctionError } from '@/lib/functionError';
import { FEE_QUERY_KEYS, safeCheckoutUrl, statementAmounts } from '@/lib/instructorBilling';
import { formValuesFromProfile, validateInvoiceForm, type InvoiceFormValues } from '@/lib/invoiceOrder';
import { taxApplies, taxName } from '@/lib/taxProfile';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const EMPTY: InvoiceFormValues = { name: '', orgNr: '', address: '', email: '', reference: '' };
const KNOWN_ERRORS = [
  'nothing_to_bill', 'invalid_company_name', 'invalid_org_nr', 'invalid_address', 'invalid_email', 'invalid_reference',
  'checkout_in_progress', 'amount_too_small', 'integration_not_configured', 'platform_unavailable',
  'stripe_key_rejected',
] as const;

type Method = 'card' | 'invoice';

/**
 * The instructor sums up their fees and pays by card (Stripe Checkout) or by
 * invoice (part 1). The preview calculates like the server (statementAmounts); the server decides
 * which fees are included and the amounts. Card ⇒ the browser is sent to Stripe; the webhook
 * records the payment and the instructor comes back to `?tab=avgifter&fees=…`.
 */
export function StatementDialog({
  open, onOpenChange, billableCents, billableCount, currency, pricesIncludeTax,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  billableCents: number;
  billableCount: number;
  currency: string;
  pricesIncludeTax: boolean;
}) {
  const { t } = useTranslation('admin');
  const { user } = useAuth();
  const { language } = useLanguage();
  const { taxProfile } = useTaxProfile();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<Method>('card');
  const [values, setValues] = useState<InvoiceFormValues>(EMPTY);
  const [prefilled, setPrefilled] = useState(false);
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');

  const { guard, loaded, saved, start } = useUnsavedForm(values, { open: open && method === 'invoice' });

  const { data: profile } = useQuery({
    queryKey: ['invoice-profile', user?.id],
    enabled: !!user && open,
    queryFn: async () => {
      const { data } = await supabase.from('profiles').select('*').eq('id', user!.id).maybeSingle();
      return (data ?? null) as Record<string, unknown> | null;
    },
  });
  useEffect(() => {
    if (!profile || prefilled) return;
    const fromProfile = formValuesFromProfile(profile);
    setValues({ ...fromProfile, email: fromProfile.email || user?.email || '' });
    setPrefilled(true);
    loaded();
  }, [profile, prefilled, user?.email, loaded]);

  const errors = method === 'invoice' ? validateInvoiceForm(values, taxProfile) : {};
  const rate = taxApplies(taxProfile) ? taxProfile.rate : 0;
  const amounts = statementAmounts(billableCents, rate, pricesIncludeTax);
  const taxLabel = taxName(taxProfile, language);
  const money = (cents: number) => formatCurrency(cents, currency, language);
  const set = (k: keyof InvoiceFormValues) => (e: { target: { value: string } }) => setValues((v) => ({ ...v, [k]: e.target.value }));
  const fieldError = (k: keyof InvoiceFormValues) => (touched && errors[k] ? t(`fees.dialog.errors.${errors[k]}`) : null);

  const close = (next: boolean) => {
    if (submitting) return;
    if (next) return onOpenChange(true);
    guard(() => {
      setValues(start);
      setTouched(false);
      setServerError('');
      onOpenChange(false);
    });
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setServerError('');
    if (Object.keys(errors).length > 0) return;
    setSubmitting(true);
    try {
      const { data, error } = await supabase.functions.invoke('create-instructor-statement', {
        body: method === 'card' ? { method: 'card' } : { method: 'invoice', company: values },
      });
      if (error) {
        const { code } = await readFunctionError(error);
        setServerError((KNOWN_ERRORS as readonly string[]).includes(code) ? t(`fees.dialog.errors.${code}`) : t('fees.dialog.errors.generic'));
        if (code === 'nothing_to_bill') await Promise.all(FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
        return;
      }
      if (method === 'card') {
        const url = safeCheckoutUrl((data as { url?: unknown } | null)?.url);
        if (!url) {
          setServerError(t('fees.dialog.errors.generic'));
          return;
        }
        window.location.assign(url);
        return; // the button keeps spinning until the page changes
      }
      const total = (data as { totalCents?: number } | null)?.totalCents ?? amounts.totalCents;
      saved();
      toast.success(t('fees.dialog.created', { amount: money(total) }));
      await Promise.all(FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      setTouched(false);
      onOpenChange(false);
    } catch {
      setServerError(t('fees.dialog.errors.generic'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t('fees.dialog.title')}</DialogTitle>
            <DialogDescription>{t('fees.dialog.intro', { count: billableCount })}</DialogDescription>
          </DialogHeader>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium mb-1">{t('fees.dialog.method')}</legend>
            <RadioGroup value={method} onValueChange={(v) => { setMethod(v as Method); setServerError(''); }} className="gap-2">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="card" id="st-method-card" />
                <Label htmlFor="st-method-card" className="font-normal">{t('fees.dialog.methodCard')}</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="invoice" id="st-method-invoice" />
                <Label htmlFor="st-method-invoice" className="font-normal">{t('fees.dialog.methodInvoice')}</Label>
              </div>
            </RadioGroup>
          </fieldset>

          {method === 'invoice' && (<>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="st-name">{t('fees.dialog.companyName')}</Label>
              <Input id="st-name" value={values.name} onChange={set('name')} maxLength={200} autoComplete="organization" />
              {fieldError('name') && <p className="text-xs text-destructive">{fieldError('name')}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="st-org">{t('fees.dialog.orgNr')}</Label>
              <Input id="st-org" value={values.orgNr} onChange={set('orgNr')} maxLength={40} />
              {fieldError('orgNr') && <p className="text-xs text-destructive">{fieldError('orgNr')}</p>}
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="st-address">{t('fees.dialog.address')}</Label>
            <Textarea id="st-address" value={values.address} onChange={set('address')} maxLength={500} rows={3} autoComplete="street-address" />
            {fieldError('address') && <p className="text-xs text-destructive">{fieldError('address')}</p>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="st-email">{t('fees.dialog.email')}</Label>
              <Input id="st-email" type="email" value={values.email} onChange={set('email')} maxLength={254} />
              {fieldError('email') && <p className="text-xs text-destructive">{fieldError('email')}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="st-ref">{t('fees.dialog.reference')}</Label>
              <Input id="st-ref" value={values.reference} onChange={set('reference')} maxLength={100} />
              {fieldError('reference') && <p className="text-xs text-destructive">{fieldError('reference')}</p>}
            </div>
          </div>
          </>)}

          <dl className="text-sm space-y-1 rounded-lg bg-muted/40 p-3">
            <div className="flex justify-between"><dt className="text-muted-foreground">{t('fees.dialog.net', { tax: taxLabel })}</dt><dd>{money(amounts.netCents)}</dd></div>
            {rate > 0 && (
              <div className="flex justify-between"><dt className="text-muted-foreground">{t('fees.dialog.tax', { tax: taxLabel, rate })}</dt><dd>{money(amounts.taxCents)}</dd></div>
            )}
            <div className="flex justify-between font-semibold"><dt>{t('fees.dialog.total')}</dt><dd>{money(amounts.totalCents)}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">{t(method === 'card' ? 'fees.dialog.noteCard' : 'fees.dialog.note')}</p>

          {serverError && <p className="text-sm text-destructive" role="alert">{serverError}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)} disabled={submitting}>{t('fees.dialog.cancel')}</Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {t(method === 'card' ? 'fees.dialog.submitCard' : 'fees.dialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
