import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { RETENTION_QUERY_KEY, useRetention } from '@/hooks/useRetention';
import { RETENTION_KEY, RETENTION_MAX_MONTHS, RETENTION_MIN_MONTHS, serializeRetention } from '@/lib/retention';
import { RETENTION } from '@/lib/privacyPolicy';

const valid = (s: string) => /^\d+$/.test(s) && Number(s) >= RETENTION_MIN_MONTHS && Number(s) <= RETENTION_MAX_MONTHS;

/** Admin -> Settings: retention periods for leads and mail logs. Saved in admin_settings.retention. */
export function RetentionSettings() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { retention, isLoaded } = useRetention();
  const [leads, setLeads] = useState(String(retention.leadsMonths));
  const [logs, setLogs] = useState(String(retention.logsMonths));
  const [busy, setBusy] = useState(false);

  const { loaded, saved } = useUnsavedForm({ leads, logs });
  useEffect(() => {
    if (!isLoaded) return;
    setLeads(String(retention.leadsMonths));
    setLogs(String(retention.logsMonths));
    loaded();
  }, [isLoaded, retention.leadsMonths, retention.logsMonths, loaded]);

  const ok = valid(leads) && valid(logs);
  const limits = { min: RETENTION_MIN_MONTHS, max: RETENTION_MAX_MONTHS };

  const save = async () => {
    if (!ok) return;
    const next = { leadsMonths: Number(leads), logsMonths: Number(logs) };
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: RETENTION_KEY, value: serializeRetention(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    saved();
    queryClient.setQueryData(RETENTION_QUERY_KEY, { v: 1, ...next });
    toast.success(t('retention.saved'));
  };

  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-medium text-foreground mb-0.5">{t('retention.title')}</h4>
        <p className="text-sm text-muted-foreground">{t('retention.intro')}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="retention-leads">{t('retention.leadsLabel')}</Label>
        <Input
          id="retention-leads" type="number" inputMode="numeric" className="w-28"
          min={limits.min} max={limits.max} step={1} value={leads} disabled={!isLoaded || busy}
          aria-invalid={!valid(leads)} aria-describedby="retention-leads-hint"
          onChange={(e) => setLeads(e.target.value)}
        />
        <p id="retention-leads-hint" className="text-xs text-muted-foreground">{t('retention.leadsHint')}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="retention-logs">{t('retention.logsLabel')}</Label>
        <Input
          id="retention-logs" type="number" inputMode="numeric" className="w-28"
          min={limits.min} max={limits.max} step={1} value={logs} disabled={!isLoaded || busy}
          aria-invalid={!valid(logs)} aria-describedby="retention-logs-hint"
          onChange={(e) => setLogs(e.target.value)}
        />
        <p id="retention-logs-hint" className="text-xs text-muted-foreground">{t('retention.logsHint')}</p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('retention.fixed', { eventMonths: RETENTION.eventMonths, bookingYears: RETENTION.bookingYears })}
      </p>
      <p className={`text-xs ${ok ? 'text-muted-foreground' : 'text-destructive'}`} role={ok ? undefined : 'alert'}>
        {ok ? t('retention.range', limits) : t('retention.invalid', limits)}
      </p>
      <Button size="sm" onClick={save} disabled={!isLoaded || busy || !ok}>
        {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
        {t('retention.save')}
      </Button>
    </div>
  );
}
