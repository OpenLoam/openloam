import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm, useUnsavedGuard } from '@/hooks/useUnsavedForm';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLanguage } from '@/hooks/useLanguage';
import { useLanguages } from '@/hooks/useLanguages';
import { baseLanguage } from '@/lib/contentTranslations';
import { supabase } from '@/integrations/supabase/client';
import { localeFor } from '@/lib/formatDate';
import type { Course } from '@/components/admin/types';
import {
  AUTOMATIONS_KEY, AUTOMATION_LIMIT_KEY, TRIGGERS, automationProblem, createExample, deleteAutomation, fetchAutomations,
  parseDailyLimit, saveAutomation, saveDailyLimit, setAutomationEnabled, splitOffset, toOffsetHours,
  type Automation, type AutomationInput, type DelayUnit, type Trigger,
} from './automationStore';
import { EMAIL_TEMPLATES_KEY, fetchEmailTemplates } from './templateStore';

const SELECT = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';
const EMPTY: AutomationInput = { name: '', trigger_type: 'enrolled', offset_hours: 72, course_id: null, event_id: null, template_id: '' };

/** Admin → Email: rules that send a template by themselves. Everything starts switched off. */
export function EmailAutomations({ courses }: { courses: Course[] }) {
  const { t } = useTranslation('admin');
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<{ id: string | null; input: AutomationInput } | null>(null);
  const [toDelete, setToDelete] = useState<Automation | null>(null);
  const [toEnable, setToEnable] = useState<Automation | null>(null);
  const [limit, setLimit] = useState<string | null>(null);

  const { enabled: languages } = useLanguages();
  const { data, isLoading, isError } = useQuery({ queryKey: AUTOMATIONS_KEY, queryFn: fetchAutomations });
  const { data: templates = [] } = useQuery({ queryKey: EMAIL_TEMPLATES_KEY, queryFn: fetchEmailTemplates });
  const { data: events = [] } = useQuery({
    queryKey: [...AUTOMATIONS_KEY, 'events'],
    queryFn: async () => (await supabase.from('events').select('id, title').order('start_time', { ascending: false })).data ?? [],
  });
  const { data: savedLimit } = useQuery({
    queryKey: [...AUTOMATIONS_KEY, 'limit'],
    queryFn: async () => parseDailyLimit((await supabase.from('admin_settings').select('value').eq('key', AUTOMATION_LIMIT_KEY).maybeSingle()).data?.value),
  });

  const rules = data?.rules ?? [];
  const firstStats = data?.stats.values().next().value;
  const atLimit = !!firstStats && firstStats.used_today >= firstStats.daily_limit && [...(data?.stats.values() ?? [])].some((s) => s.waiting > 0);

  const change = useMutation({
    mutationFn: ({ run }: { run: () => Promise<void>; done: string }) => run(),
    onSuccess: (_d, { done }) => {
      toast.success(t(`email.automations.${done}`));
      setEdit(null); setToDelete(null); setToEnable(null); setLimit(null);
      void queryClient.invalidateQueries({ queryKey: AUTOMATIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: EMAIL_TEMPLATES_KEY });
    },
    onError: (e) => toast.error(t('email.automations.failed', { msg: e instanceof Error ? e.message : String(e) })),
  });

  const when = (a: AutomationInput) => {
    const { value, unit } = splitOffset(a.offset_hours);
    if (value === 0) return t(`email.automations.whenNow.${a.trigger_type}`);
    return t(`email.automations.when.${a.trigger_type}`, { time: t(`email.automations.${unit}`, { count: value }) });
  };
  const target = (a: AutomationInput) => {
    if (a.trigger_type === 'before_event') return a.event_id ? events.find((e) => e.id === a.event_id)?.title ?? '–' : t('email.automations.allEvents');
    return a.course_id ? courses.find((c) => c.id === a.course_id)?.title ?? '–' : t('email.automations.allCourses');
  };

  const { guard, loaded } = useUnsavedForm(edit?.input, { open: !!edit });
  const openEdit = (next: NonNullable<typeof edit>) => { setEdit(next); loaded(); };
  useUnsavedGuard(limit !== null && savedLimit !== undefined && limit !== String(savedLimit));

  const problem = edit ? automationProblem(edit.input) : null;
  const patch = (p: Partial<AutomationInput>) => setEdit((e) => (e ? { ...e, input: { ...e.input, ...p } } : e));
  const unused = TRIGGERS.filter((x) => !rules.some((r) => r.trigger_type === x));

  return (
    <div className="bg-card border border-border rounded-xl card-shadow p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-foreground">{t('email.automations.title')}</h3>
          <p className="text-sm text-muted-foreground">{t('email.automations.intro')}</p>
        </div>
        <Button size="sm" variant="outline" disabled={isError || templates.length === 0} onClick={() => openEdit({ id: null, input: { ...EMPTY, template_id: templates[0]?.id ?? '' } })}>
          <Plus className="w-4 h-4 mr-1" /> {t('email.automations.new')}
        </Button>
      </div>

      {isLoading && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
      {isError && <p className="text-sm text-destructive" role="alert">{t('email.automations.loadError')}</p>}
      {atLimit && (
        <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" aria-hidden="true" />
          {t('email.automations.limitReached', { limit: firstStats!.daily_limit })}
        </p>
      )}

      {rules.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {rules.map((a) => {
            const s = data?.stats.get(a.id);
            return (
              <li key={a.id} className="flex items-center gap-3 py-3">
                <Switch
                  checked={a.enabled}
                  disabled={change.isPending}
                  aria-label={t('email.automations.toggle', { name: a.name })}
                  onCheckedChange={(on) => (on ? setToEnable(a) : change.mutate({ run: () => setAutomationEnabled(a.id, false), done: 'switchedOff' }))}
                />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-sm truncate">{a.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {when(a)} · {target(a)} · {t('email.automations.usesTemplate', { name: templates.find((x) => x.id === a.template_id)?.name ?? '–' })}
                  </p>
                  {s && (s.sent > 0 || s.waiting > 0 || s.failed > 0) && (
                    <p className="text-xs text-muted-foreground">
                      {t('email.automations.sent', { count: Number(s.sent) })}
                      {s.last_sent_at && ` (${new Date(s.last_sent_at).toLocaleDateString(localeFor(language))})`}
                      {s.waiting > 0 && ` · ${t('email.automations.waiting', { count: Number(s.waiting) })}`}
                      {s.failed > 0 && <span className="text-destructive"> · {t('email.automations.failedCount', { count: Number(s.failed) })}</span>}
                    </p>
                  )}
                </div>
                <Button size="icon" variant="ghost" aria-label={t('email.automations.edit', { name: a.name })} onClick={() => openEdit({ id: a.id, input: a })}><Pencil className="w-4 h-4" /></Button>
                <Button size="icon" variant="ghost" className="text-destructive" aria-label={t('email.automations.remove', { name: a.name })} onClick={() => setToDelete(a)}><Trash2 className="w-4 h-4" /></Button>
              </li>
            );
          })}
        </ul>
      )}

      {data && unused.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('email.automations.examplesHint')}</p>
          <div className="flex flex-wrap gap-2">
            {unused.map((x) => (
              <Button key={x} size="sm" variant="secondary" disabled={change.isPending}
                onClick={() => change.mutate({ run: () => createExample(x, t(`email.automations.exampleNames.${x}`), baseLanguage(languages)), done: 'exampleCreated' })}>
                <Plus className="w-4 h-4 mr-1" /> {t(`email.automations.exampleNames.${x}`)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {data && savedLimit !== undefined && (
        <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
          <div className="space-y-1.5">
            <Label htmlFor="automation-limit">{t('email.automations.dailyLimit')}</Label>
            <Input id="automation-limit" type="number" min={0} max={10000} className="w-28" value={limit ?? String(savedLimit)} onChange={(e) => setLimit(e.target.value)} />
          </div>
          {limit !== null && limit !== String(savedLimit) && (
            <Button size="sm" disabled={!/^\d{1,5}$/.test(limit) || Number(limit) > 10000 || change.isPending} onClick={() => change.mutate({ run: () => saveDailyLimit(Number(limit)), done: 'limitSaved' })}>{t('common.save')}</Button>
          )}
          <p className="basis-full text-xs text-muted-foreground">
            {t('email.automations.dailyLimitHint')} {firstStats && t('email.automations.usedToday', { count: firstStats.used_today })}
          </p>
        </div>
      )}

      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) guard(() => setEdit(null)); }}>
        {edit && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t(edit.id ? 'email.automations.editTitle' : 'email.automations.newTitle')}</DialogTitle>
              <DialogDescription>{t('email.automations.dialogHint')}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="auto-name">{t('email.automations.name')}</Label>
                <Input id="auto-name" maxLength={120} value={edit.input.name} onChange={(e) => patch({ name: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="auto-trigger">{t('email.automations.trigger')}</Label>
                <select id="auto-trigger" className={SELECT} value={edit.input.trigger_type} onChange={(e) => patch({ trigger_type: e.target.value as Trigger })}>
                  {TRIGGERS.map((x) => <option key={x} value={x}>{t(`email.automations.triggers.${x}`)}</option>)}
                </select>
              </div>
              <OffsetField key={edit.id ?? 'new'} hours={edit.input.offset_hours} before={edit.input.trigger_type === 'before_event'} onChange={(offset_hours) => patch({ offset_hours })} />
              {edit.input.trigger_type === 'before_event' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="auto-event">{t('email.automations.event')}</Label>
                  <select id="auto-event" className={SELECT} value={edit.input.event_id ?? ''} onChange={(e) => patch({ event_id: e.target.value || null })}>
                    <option value="">{t('email.automations.allEvents')}</option>
                    {events.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                  </select>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="auto-course">{t('email.automations.course')}</Label>
                  <select id="auto-course" className={SELECT} value={edit.input.course_id ?? ''} onChange={(e) => patch({ course_id: e.target.value || null })}>
                    <option value="">{t('email.automations.allCourses')}</option>
                    {courses.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
                  </select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="auto-template">{t('email.automations.template')}</Label>
                <select id="auto-template" className={SELECT} value={edit.input.template_id} onChange={(e) => patch({ template_id: e.target.value })}>
                  {templates.map((x) => <option key={x.id} value={x.id}>{x.name} ({t(`email.types.${x.email_type}`)})</option>)}
                </select>
                <p className="text-xs text-muted-foreground">{t('email.automations.templateHint')}</p>
              </div>
              {problem && <p className="text-xs text-destructive" role="alert">{t(`email.automations.errors.${problem}`)}</p>}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => guard(() => setEdit(null))}>{t('common.cancel')}</Button>
              <Button disabled={!!problem || change.isPending} onClick={() => change.mutate({ run: () => saveAutomation(edit.id, edit.input), done: 'savedToast' })}>{t('common.save')}</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Confirm open={!!toEnable} title={t('email.automations.enableTitle')} text={toEnable ? t('email.automations.enableText', { when: when(toEnable), target: target(toEnable) }) : ''}
        action={t('email.automations.enableAction')} onClose={() => setToEnable(null)}
        onConfirm={() => toEnable && change.mutate({ run: () => setAutomationEnabled(toEnable.id, true), done: 'switchedOn' })} />
      <Confirm open={!!toDelete} title={t('email.automations.deleteTitle')} text={t('email.automations.deleteText', { name: toDelete?.name ?? '' })}
        action={t('common.delete')} onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && change.mutate({ run: () => deleteAutomation(toDelete.id), done: 'deleted' })} />
    </div>
  );
}

function OffsetField({ hours, before, onChange }: { hours: number; before: boolean; onChange: (hours: number) => void }) {
  const { t } = useTranslation('admin');
  const [state, setState] = useState<{ value: number; unit: DelayUnit }>(() => splitOffset(hours));
  const set = (next: { value: number; unit: DelayUnit }) => { setState(next); onChange(toOffsetHours(next.value, next.unit)); };
  return (
    <div className="space-y-1.5">
      <Label htmlFor="auto-offset">{t(before ? 'email.automations.offsetBefore' : 'email.automations.offsetAfter')}</Label>
      <div className="flex gap-2">
        <Input id="auto-offset" type="number" min={0} className="w-24" value={Number.isNaN(state.value) ? '' : state.value} onChange={(e) => set({ ...state, value: e.target.valueAsNumber })} />
        <select aria-label={t('email.automations.unit')} className={`${SELECT} w-32`} value={state.unit} onChange={(e) => set({ ...state, unit: e.target.value as DelayUnit })}>
          <option value="hours">{t('email.automations.unitHours')}</option>
          <option value="days">{t('email.automations.unitDays')}</option>
        </select>
      </div>
    </div>
  );
}

function Confirm({ open, title, text, action, onClose, onConfirm }: { open: boolean; title: string; text: string; action: string; onClose: () => void; onConfirm: () => void }) {
  const { t } = useTranslation('admin');
  return (
    <AlertDialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
