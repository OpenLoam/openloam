import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, SlidersHorizontal } from 'lucide-react';
import { TaxProfileSettings } from '@/components/admin/TaxProfileSettings';
import { StripeConnectSettings } from '@/components/admin/StripeConnectSettings';
import { useTaxProfile } from '@/hooks/useTaxProfile';
import { useStripeConnection } from '@/hooks/useStripeConnection';
import { useLanguage } from '@/hooks/useLanguage';
import { parseStripeReturn } from '@/lib/stripeConnection';
import { contentLang } from '@/lib/languages';

/**
 * Admin → Payments: the settings that govern selling (tax profile and Stripe Connect), moved
 * here from Settings (2026-12-12). Collapsed by default so the daily payment list stays on top;
 * the summary line shows the current tax and connection status.
 *
 * A native <details> keeps its children mounted while closed: StripeConnectSettings reads the
 * return parameter (`?stripe=…`) on mount, and the section opens by itself on that return.
 */
export function PaymentSettingsSection() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const { taxProfile } = useTaxProfile();
  const { state: connection } = useStripeConnection();
  const [open, setOpen] = useState(() =>
    typeof window !== 'undefined' && parseStripeReturn(window.location.search) !== null);

  const taxName = contentLang(language) === 'en' ? taxProfile.name.en : taxProfile.name.sv;
  const taxSummary = !taxProfile.registered || taxProfile.rate === 0
    ? t('paymentSettings.noTax')
    : t(taxProfile.pricesIncludeTax ? 'paymentSettings.taxIncl' : 'paymentSettings.taxExcl',
      { name: taxName, rate: taxProfile.rate.toLocaleString(contentLang(language) === 'en' ? 'en-GB' : 'sv-SE') });
  const parts = [taxSummary];
  if (connection.platformConfigured) {
    parts.push(t(connection.status === 'connected' ? 'paymentSettings.stripeConnected' : 'paymentSettings.stripeNotConnected'));
  }

  return (
    <details
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="group bg-card border border-border rounded-xl card-shadow"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <SlidersHorizontal className="w-4 h-4 shrink-0 text-accent" />
        <span className="font-semibold text-foreground">{t('paymentSettings.title')}</span>
        <span className="ml-auto text-sm text-muted-foreground text-right">{parts.join(' · ')}</span>
      </summary>
      <div className="max-w-lg space-y-6 px-4 pb-4">
        <TaxProfileSettings />
        <StripeConnectSettings />
      </div>
    </details>
  );
}
