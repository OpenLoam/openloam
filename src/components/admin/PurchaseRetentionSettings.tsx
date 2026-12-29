import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useLanguage } from '@/hooks/useLanguage';
import { PURCHASE_RETENTION_QUERY_KEY, usePurchaseRetention } from '@/hooks/usePurchaseRetention';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { localeFor } from '@/lib/formatDate';
import { helpTopicUrl } from '@/lib/helpLinks';
import {
  PURCHASE_MAX_YEARS, PURCHASE_MIN_YEARS, PURCHASE_RETENTION_KEY,
  dueCount, keptCount, serializePurchaseRetention, validPurchaseYears, type PurchaseCount,
} from '@/lib/purchaseRetention';


/**
 * Admin -> Settings: deletion of old purchase records. Off by default. It can only be switched on, or the
 * number of years changed while it is on, after the count for exactly that number of years has been shown.
 */
export function PurchaseRetentionSettings() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [input, setInput] = useState(String(PURCHASE_MIN_YEARS));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { loaded, saved } = useUnsavedForm({ input });

  const setting = usePurchaseRetention();
  const current = setting.purchaseRetention;
  useEffect(() => {
    if (!setting.isSuccess) return;
    setInput(String(current.years));
    loaded();
  }, [setting.isSuccess, current.years, loaded]);

  const years = /^\d+$/.test(input) ? Number(input) : NaN;
  const ok = validPurchaseYears(years);
  const preview = useQuery({
    queryKey: ['purchase-purge-preview', years],
    enabled: ok,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('preview_purchase_purge', { p_years: years });
      if (error) throw error;
      return (data ?? []) as PurchaseCount[];
    },
  });
  const lastRun = useQuery({
    queryKey: ['purchase-purge-log'],
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('purchase_purge_log').select('ran_at, result')
        .order('ran_at', { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const counts = preview.data;
  const due = counts ? dueCount(counts) : 0;
  const kept = counts ? keptCount(counts) : 0;
  const lastCount = Object.values((lastRun.data?.result ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0);
  const date = (day: string) => new Date(day.length === 10 ? `${day}T12:00:00` : day).toLocaleDateString(localeFor(language));
  const limits = { min: PURCHASE_MIN_YEARS, max: PURCHASE_MAX_YEARS };
  const changed = ok && years !== current.years;

  const save = async (enabled: boolean, newYears: number) => {
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: PURCHASE_RETENTION_KEY, value: serializePurchaseRetention({ enabled, years: newYears }), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    setAsking(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    if (newYears === years) saved();
    queryClient.setQueryData(PURCHASE_RETENTION_QUERY_KEY, { enabled, years: newYears });
    toast.success(t(enabled ? 'purchaseRetention.savedOn' : 'purchaseRetention.savedOff'));
  };

  const help = helpTopicUrl('purchase-records', language);

  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-medium text-foreground mb-0.5">{t('purchaseRetention.title')}</h4>
        <p className="text-sm text-muted-foreground">{t('purchaseRetention.intro')}</p>
        {help && <a href={help} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">{t('purchaseRetention.help')}</a>}
      </div>
      {setting.isSuccess && (
        <p className="text-sm font-medium" role="status">
          {current.enabled ? t('purchaseRetention.on', { years: current.years }) : t('purchaseRetention.off')}
        </p>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="purchase-years">{t('purchaseRetention.yearsLabel')}</Label>
        <Input
          id="purchase-years" type="number" inputMode="numeric" className="w-28"
          min={limits.min} max={limits.max} step={1} value={input} disabled={!setting.isSuccess || busy}
          aria-invalid={!ok} aria-describedby="purchase-years-hint" onChange={(e) => setInput(e.target.value)}
        />
        <p id="purchase-years-hint" className={`text-xs ${ok ? 'text-muted-foreground' : 'text-destructive'}`}>
          {ok ? t('purchaseRetention.yearsHint') : t('purchaseRetention.invalid', limits)}
        </p>
      </div>

      {ok && preview.isPending && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
      {ok && preview.isError && <p className="text-sm text-destructive" role="alert">{t('purchaseRetention.countFailed')}</p>}
      {ok && counts && (
        <div className="rounded-lg border border-border p-4 space-y-2 text-sm">
          <p className="font-medium">{due > 0 ? t('purchaseRetention.due', { years }) : t('purchaseRetention.nothingDue', { years })}</p>
          {due > 0 && (
            <ul className="space-y-1 text-muted-foreground">
              {counts.filter((r) => r.action !== 'keep' && r.row_count > 0).map((r) => (
                <li key={`${r.kind}-${r.action}`}>
                  {t(`purchaseRetention.kinds.${r.kind}_${r.action}`)}: <strong className="text-foreground">{r.row_count}</strong>
                  {r.oldest && r.newest && ` (${date(r.oldest)} – ${date(r.newest)})`}
                </li>
              ))}
            </ul>
          )}
          {kept > 0 && <p className="text-xs text-muted-foreground">{t('purchaseRetention.kept', { count: kept })}</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('purchaseRetention.effects')}</p>
      {lastRun.data && (
        <p className="text-xs text-muted-foreground">
          {t('purchaseRetention.lastRun', { date: date(lastRun.data.ran_at), count: lastCount })}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {(!current.enabled || changed) && (
          <Button size="sm" variant={current.enabled ? 'default' : 'outline'} onClick={() => setAsking(true)}
            disabled={!setting.isSuccess || busy || !ok || !preview.isSuccess || preview.isFetching}>
            {current.enabled ? t('purchaseRetention.change') : t('purchaseRetention.turnOn')}
          </Button>
        )}
        {current.enabled && (
          <Button size="sm" variant="outline" onClick={() => save(false, current.years)} disabled={busy}>
            {t('purchaseRetention.turnOff')}
          </Button>
        )}
      </div>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('purchaseRetention.askTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {due > 0 ? t('purchaseRetention.askDue', { count: due }) : t('purchaseRetention.askNothing')}{' '}
              {t('purchaseRetention.askBody', { years })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); void save(true, years); }}>
              {t('purchaseRetention.askConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
