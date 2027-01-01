import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { SegRadio } from '@/components/admin/design/controls';
import { StatusMessage } from '@/components/StatusMessage';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { formatDateShort } from '@/lib/formatDate';
import { functionErrorText, readFunctionError } from '@/lib/functionError';
import { route } from '@/lib/routes';
import {
  TWO_STEP_LEVELS, TWO_STEP_POLICY_KEY, TWO_STEP_ROLES, TWO_STEP_STATUS_KEY, fetchTwoStepPeople, fetchTwoStepPolicy,
  saveTwoStepPolicy, withoutRequired, type TwoStepPerson, type TwoStepPolicy,
} from '@/lib/twoStepAdmin';

const CARD = 'bg-card border border-border rounded-xl card-shadow p-6';

/** Admin → Settings: which roles can or must use two-step login, who has it, and a reset for lost authenticators. */
export function TwoStepSettings() {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const { data: saved, isError } = useQuery({ queryKey: TWO_STEP_POLICY_KEY, queryFn: fetchTwoStepPolicy, retry: false });
  const { data: people, isError: peopleFailed } = useQuery({
    queryKey: TWO_STEP_STATUS_KEY, queryFn: fetchTwoStepPeople, enabled: !!saved, retry: false,
  });
  const [form, setForm] = useState<TwoStepPolicy | null>(null);
  const [busy, setBusy] = useState(false);
  const { loaded, saved: markSaved } = useUnsavedForm({ form });
  useEffect(() => {
    if (!saved) return;
    setForm(saved);
    loaded();
  }, [saved, loaded]);

  if (saved === null) return null;
  if (isError) return <div className={CARD}><StatusMessage kind="error" className="text-sm">{t('twoStep.loadFailed')}</StatusMessage></div>;
  if (!form) return null;

  const missing = withoutRequired(people ?? [], form);
  const save = async () => {
    setBusy(true);
    const error = await saveTwoStepPolicy(form);
    setBusy(false);
    if (error) {
      toast.error(error.hint === 'two_step_own_first' ? t('twoStep.ownFirst') : t('common.saveFailed', { msg: error.message }));
      return;
    }
    markSaved();
    queryClient.setQueryData(TWO_STEP_POLICY_KEY, form);
    toast.success(t('twoStep.saved'));
  };

  return (
    <div className={`${CARD} space-y-5`}>
      <div>
        <h3 className="font-semibold text-foreground mb-0.5">{t('twoStep.title')}</h3>
        <p className="text-sm text-muted-foreground">
          {t('twoStep.intro')} <Link to={route('appProfile', language)} className="underline text-foreground">{t('twoStep.own')}</Link>
        </p>
      </div>
      {TWO_STEP_ROLES.map((role) => (
        <div key={role} className="space-y-1.5">
          <p id={`two-step-${role}`} className="text-sm font-medium text-foreground">{t(`twoStep.roles.${role}`)}</p>
          <SegRadio labelledBy={`two-step-${role}`} value={form[role]} onChange={(v) => setForm({ ...form, [role]: v })}
            options={TWO_STEP_LEVELS[role].map((v) => ({ v, label: t(`twoStep.levels.${v}`) }))} />
        </div>
      ))}
      <p className="text-xs text-muted-foreground">{t('twoStep.hint')}</p>
      {missing.length > 0 && (
        <StatusMessage kind="text" className="text-sm">
          {t('twoStep.missing', { names: missing.map((p) => p.name || p.email).join(', ') })}
        </StatusMessage>
      )}
      <Button size="sm" onClick={save} disabled={busy}>
        {busy && <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" aria-hidden="true" />}{t('twoStep.save')}
      </Button>

      <div className="border-t border-border pt-5">
        <h4 className="font-medium text-foreground mb-2">{t('twoStep.people')}</h4>
        {peopleFailed && <StatusMessage kind="error" className="text-sm">{t('twoStep.loadFailed')}</StatusMessage>}
        <ul className="divide-y divide-border">{people?.map((p) => <PersonRow key={p.user_id} person={p} />)}</ul>
      </div>
    </div>
  );
}

function PersonRow({ person }: { person: TwoStepPerson }) {
  const { t } = useTranslation(['admin', 'common']);
  const { user } = useAuth();
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const name = person.name || person.email;
  const roles = [person.is_admin && t('twoStep.role.admin'), person.is_instructor && t('twoStep.role.instructor')].filter(Boolean).join(', ');

  const reset = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('reset-two-step-login', { body: { userId: person.user_id } });
    setBusy(false);
    if (error) {
      const { payload } = await readFunctionError(error);
      toast.error(functionErrorText(t, payload) ?? t('twoStep.resetFailed'));
    } else if (data?.mailed) toast.success(t('twoStep.resetDone', { name }));
    else toast.warning(t('twoStep.resetNoMail', { name, email: person.email }));
    await queryClient.invalidateQueries({ queryKey: TWO_STEP_STATUS_KEY });
  };

  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground break-words">{name}{roles && <span className="font-normal text-muted-foreground"> · {roles}</span>}</p>
        {person.name && <p className="text-xs text-muted-foreground break-all">{person.email}</p>}
        <p className="text-xs text-muted-foreground">
          {person.authenticators > 0 ? t('twoStep.on', { count: person.authenticators }) : t('twoStep.off')}
          {person.last_reset_at && ` · ${person.last_reset_by
            ? t('twoStep.lastResetBy', { date: formatDateShort(new Date(person.last_reset_at), language), name: person.last_reset_by })
            : t('twoStep.lastReset', { date: formatDateShort(new Date(person.last_reset_at), language) })}`}
        </p>
      </div>
      {person.authenticators > 0 && person.user_id !== user?.id && (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" disabled={busy} aria-label={`${t('twoStep.reset')}: ${name}`}>{t('twoStep.reset')}</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('twoStep.resetTitle', { name })}</AlertDialogTitle>
              <AlertDialogDescription>{t('twoStep.resetText')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('twoStep.cancel')}</AlertDialogCancel>
              <AlertDialogAction onClick={reset}>{t('twoStep.reset')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </li>
  );
}
