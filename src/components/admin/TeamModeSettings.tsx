import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { TEAM_MODE_QUERY_KEY, useTeamMode } from '@/hooks/useTeamMode';
import { useInstructors, useSetInstructor } from '@/hooks/useInstructors';
import { TEAM_MODE_KEY, instructorsLeftWhenDisabling, serializeTeamMode, type TeamMode } from '@/lib/teamMode';

/**
 * Admin → Settings: team mode. The instructor fee lives on the Fees tab. Off ⇒ the instructor controls are hidden in admin.
 * If it is turned off while instructors remain, a warning is shown: they keep their permissions in
 * the database until the role is withdrawn (hiding, not access control).
 */
export function TeamModeSettings() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const { teamMode, isLoaded } = useTeamMode();
  const { data } = useInstructors(true);
  const setInstructor = useSetInstructor();
  const [busy, setBusy] = useState(false);
  const count = data?.instructors.length ?? 0;
  const warnCount = instructorsLeftWhenDisabling(teamMode.enabled, count);

  const toggle = async (on: boolean) => {
    const next: TeamMode = { v: 1, enabled: on };
    setBusy(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: TEAM_MODE_KEY, value: serializeTeamMode(next), updated_at: new Date().toISOString(),
    });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    queryClient.setQueryData(TEAM_MODE_QUERY_KEY, next);
    toast.success(t('teamMode.saved'));
  };

  const revokeAll = async () => {
    if (!data) return;
    setBusy(true);
    try {
      for (const p of data.instructors) await setInstructor(p.id, false);
      toast.success(t('teamMode.revoked', { count: data.instructors.length }));
    } catch (e) {
      toast.error(t('common.saveFailed', { msg: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-medium text-foreground mb-0.5">{t('teamMode.title')}</h4>
        <p className="text-sm text-muted-foreground">{t('teamMode.intro')}</p>
      </div>
      <div className="flex items-start gap-3">
        <Checkbox
          id="team-mode"
          checked={teamMode.enabled}
          disabled={!isLoaded || busy}
          onCheckedChange={(v) => toggle(v === true)}
        />
        <div>
          <Label htmlFor="team-mode" className="cursor-pointer">{t('teamMode.label')}</Label>
          <p className="text-xs text-muted-foreground">{t('teamMode.hint')}</p>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('teamMode.feesHint')}</p>
      {warnCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3" role="alert">
          <p className="text-sm text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            {t('teamMode.warning', { count: warnCount })}
          </p>
          <Button size="sm" variant="outline" onClick={revokeAll} disabled={busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />}
            {t('teamMode.revokeAll')}
          </Button>
        </div>
      )}
    </div>
  );
}
