import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { fromInvoiceOrders, KIND_COLUMN } from '@/lib/invoiceOrdersDb';
import { supabase } from '@/integrations/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { MODULES_QUERY_KEY, useModules } from '@/hooks/useModules';
import { MODULE_LIST, isAdminTabVisible } from '@/modules/registry';
import { ADMIN_START_TAB_CHOICES, DEFAULT_ADMIN_START_TAB } from '@/modules/adminStartTab';
import { InstructorFeesModuleRow } from '@/components/admin/InstructorFeesModuleRow';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { INTEGRATIONS, missingIntegrations } from '@/lib/integrations';
import {
  MODULES_KEY, serializeModuleSettings, type ModuleId, type ModuleSettings as Settings,
} from '@/modules/settings';

/**
 * Admin → Settings: a checkbox per module. A disabled module hides
 * admin tabs, menu items and public pages. Saved immediately on click.
 * The instructor fees are last in the list and have their own switch (InstructorFeesModuleRow).
 * Also the admin start view (`defaultAdminTab`), stored in the same JSON.
 * `children`: a last section in the same card (team mode, in Settings).
 */
export function ModuleSettings({ children }: { children?: ReactNode }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { settings, isLoaded } = useModules();
  const { discordGuildId, bookingUrl } = useSiteSettings();
  const [busy, setBusy] = useState(false);
  // Unpaid invoice purchases when the payments module is about to be turned off: confirm first (the Fakturor tab is hidden).
  const [unpaidInvoices, setUnpaidInvoices] = useState<number | null>(null);

  const save = async (next: Settings) => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: MODULES_KEY, value: serializeModuleSettings(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    queryClient.setQueryData(MODULES_QUERY_KEY, next);
    queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    toast.success(t('modules.saved'));
  };

  // Keep the other fields (e.g. the start view) when a module is toggled.
  const toggle = (id: ModuleId, on: boolean) => save({ ...settings, enabled: { ...settings.enabled, [id]: on } });

  const setStartTab = (tab: string) => save({
    ...settings,
    defaultAdminTab: tab === DEFAULT_ADMIN_START_TAB ? undefined : tab,
  });
  // Only tabs an admin can see with the current modules.
  const startTabChoices = ADMIN_START_TAB_CHOICES.filter(tab => isAdminTabVisible(settings.enabled, tab, { isAdmin: true }));
  const startTab = settings.defaultAdminTab ?? DEFAULT_ADMIN_START_TAB;

  const requestToggle = async (id: ModuleId, on: boolean) => {
    if (id === 'payments' && !on) {
      setBusy(true);
      // Service and course invoices (the invoice_orders view).
      // Instructor fees are not counted: they are handled under Avgifter even with the module off.
      const { count, error } = await fromInvoiceOrders()
        .select('id', { count: 'exact', head: true })
        .eq('payment_status', 'invoiced')
        .neq(KIND_COLUMN, 'instructor_fee');
      setBusy(false);
      // If the check cannot be made, turning off should neither be blocked silently nor go through without a warning.
      if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
      if ((count ?? 0) > 0) { setUnpaidInvoices(count ?? 0); return; }
    }
    await toggle(id, on);
  };

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('modules.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('modules.intro')}</p>
      </div>
      <ul className="space-y-3">
        {MODULE_LIST.map((m) => {
          const missing = missingIntegrations(m.requires, { discordGuildId, bookingUrl });
          return (
          <li key={m.id} className="flex items-start gap-3">
            <Checkbox
              id={`module-${m.id}`}
              checked={settings.enabled[m.id]}
              disabled={busy || !isLoaded}
              onCheckedChange={(v) => requestToggle(m.id, v === true)}
              className="mt-0.5"
            />
            <Label htmlFor={`module-${m.id}`} className="font-normal cursor-pointer">
              <span className="font-medium text-foreground">{t(m.labelKey)}</span>
              <span className="block text-xs text-muted-foreground">{t(m.descriptionKey)}</span>
              {missing.length > 0 && (
                <span className="block text-xs text-amber-800" data-testid={`module-requires-${m.id}`}>
                  {t('modules.requiresConfig', {
                    integrations: missing.map((id) => t(INTEGRATIONS[id].labelKey)).join(', '),
                  })}
                </span>
              )}
            </Label>
          </li>
          );
        })}
        <InstructorFeesModuleRow />
      </ul>
      <div className="border-t border-border pt-4 space-y-1.5">
        <Label htmlFor="admin-start-tab" className="font-medium text-foreground">{t('modules.startTab')}</Label>
        <p className="text-xs text-muted-foreground">{t('modules.startTabHint')}</p>
        <select
          id="admin-start-tab"
          className="border border-input rounded-lg px-2.5 py-1.5 text-sm bg-card text-foreground"
          value={startTabChoices.includes(startTab as (typeof startTabChoices)[number]) ? startTab : DEFAULT_ADMIN_START_TAB}
          disabled={busy || !isLoaded}
          onChange={e => void setStartTab(e.target.value)}
        >
          {startTabChoices.map(tab => (
            <option key={tab} value={tab}>{t(`tabs.${tab}`)}</option>
          ))}
        </select>
      </div>
      {children && <div className="border-t border-border pt-4">{children}</div>}
      <AlertDialog open={unpaidInvoices !== null} onOpenChange={(o) => { if (!o) setUnpaidInvoices(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('modules.payOffTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('modules.payOffBody', { count: unpaidInvoices ?? 0 })}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('modules.payOffCancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setUnpaidInvoices(null); void toggle('payments', false); }}>
              {t('modules.payOffConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
