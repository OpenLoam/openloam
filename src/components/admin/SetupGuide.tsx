import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { confirmLeave } from '@/lib/leaveGuard';
import { toast } from 'sonner';
import { Check, Circle, Loader2, Rocket } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/useAuth';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useCourseCount } from '@/hooks/useCourseCount';
import { useSetupGuide } from '@/hooks/useSetupGuide';
import { useAdminSettings } from '@/hooks/useAdminSettings';
import { useModules } from '@/hooks/useModules';
import {
  SETUP_GUIDE_KEY, SETUP_GUIDE_QUERY_KEY, SETUP_GUIDE_SNOOZE_KEY, SETUP_STEPS, doneCount,
  looksNew, serializeSetupGuide, shouldAutoOpen, stepsDone, type SetupGuideStatus, type SetupStepId,
} from '@/lib/setupGuide';
import {
  AppearanceStep, CourseStep, ModulesStep, PaymentsStep, SiteStep, type GuideTab,
} from './setup/SetupSteps';

function readSnoozed(): boolean {
  try { return sessionStorage.getItem(SETUP_GUIDE_SNOOZE_KEY) === '1'; } catch { return false; }
}
function writeSnoozed() {
  try { sessionStorage.setItem(SETUP_GUIDE_SNOOZE_KEY, '1'); } catch { /* without storage the guide only reopens on reload */ }
}

/**
 * The button in admin's header + the setup guide. The guide opens by itself the first time
 * an admin arrives here (as long as it is neither skipped nor completed) and can always be opened
 * again with the button. Instructors see neither button nor guide.
 */
export function SetupGuideLauncher({ onGoToTab }: { onGoToTab: (tab: GuideTab) => void }) {
  const { t } = useTranslation('admin');
  const { isAdmin } = useAuth();
  const { guide, isLoaded } = useSetupGuide(isAdmin);
  const [open, setOpen] = useState(false);
  const [autoChecked, setAutoChecked] = useState(false);
  const { isEnabled } = useModules();
  const coursesEnabled = isEnabled('courses');
  const { data: settings } = useAdminSettings(isAdmin);
  const { data: courseCount } = useCourseCount(isAdmin && coursesEnabled);
  const factsReady = !!settings && (!coursesEnabled || courseCount !== undefined);

  // Automatic opening happens at most once per page load, and only on a site that looks new.
  useEffect(() => {
    if (autoChecked || !isLoaded || !factsReady) return;
    setAutoChecked(true);
    const fresh = looksNew({ settings, courseCount, coursesEnabled });
    if (shouldAutoOpen({ isAdmin, isLoaded, guide, snoozed: readSnoozed(), looksNew: fresh })) setOpen(true);
  }, [autoChecked, isLoaded, factsReady, isAdmin, guide, settings, courseCount, coursesEnabled]);

  if (!isAdmin) return null;

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} aria-label={t('setupGuide.openHint')}>
        <Rocket className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
        {t('setupGuide.open')}
      </Button>
      {open && (
        <SetupGuideDialog
          onClose={() => setOpen(false)}
          onGoToTab={(tab) => { writeSnoozed(); setOpen(false); onGoToTab(tab); }}
        />
      )}
    </>
  );
}

function SetupGuideDialog({ onClose, onGoToTab }: { onClose: () => void; onGoToTab: (tab: GuideTab) => void }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const step = SETUP_STEPS[index];
  const contentRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);

  // On step change focus moves to the step's heading (not on first display; the dialog handles that itself).
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    contentRef.current?.querySelector<HTMLElement>('h3')?.focus();
  }, [index]);

  const { data: settings } = useAdminSettings();
  const { isEnabled } = useModules();
  const coursesEnabled = isEnabled('courses');
  const { isLoaded: tokensLoaded } = useDesignTokens();
  const { data: courseCount } = useCourseCount(coursesEnabled);

  const done = stepsDone({ settings, courseCount, coursesEnabled });
  const { done: doneN, total } = doneCount(done, { coursesEnabled });
  const ready = !!settings && tokensLoaded;

  const persist = async (status: SetupGuideStatus) => {
    setSaving(true);
    const { error } = await supabase.from('admin_settings').upsert({
      key: SETUP_GUIDE_KEY, value: serializeSetupGuide({ v: 1, status }), updated_at: new Date().toISOString(),
    });
    setSaving(false);
    if (error) { toast.error(t('setupGuide.saveFailed', { msg: error.message })); return; }
    queryClient.setQueryData(SETUP_GUIDE_QUERY_KEY, { v: 1, status });
    onClose();
  };

  // "Continue later" changes nothing in the database; the guide opens by itself in the next session.
  const later = () => { writeSnoozed(); onClose(); };

  // The steps have their own save buttons: warn before a step with something unsaved is left.
  const leaveStep = (leave: () => void) => confirmLeave(leave, 'setup-guide');
  const goToTab = (tab: GuideTab) => leaveStep(() => onGoToTab(tab));
  const goTo = (id: SetupStepId) => setIndex(SETUP_STEPS.indexOf(id));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) leaveStep(later); }}>
      <DialogContent className="max-w-3xl p-0 gap-0">
        <DialogHeader className="p-6 pb-4 space-y-2">
          <DialogTitle className="font-display flex items-center gap-2">
            <Rocket className="w-5 h-5" aria-hidden="true" />
            {t('setupGuide.title')}
          </DialogTitle>
          <DialogDescription>{t('setupGuide.intro')}</DialogDescription>
          <div className="flex items-center gap-3 pt-1">
            <Progress value={Math.round((doneN / total) * 100)} className="h-1.5" aria-label={t('setupGuide.progress', { done: doneN, total })} />
            <span className="text-xs text-muted-foreground whitespace-nowrap">{t('setupGuide.progress', { done: doneN, total })}</span>
          </div>
        </DialogHeader>

        <div className="grid md:grid-cols-[200px_1fr] border-t border-border">
          <nav aria-label={t('setupGuide.stepsLabel')} className="p-3 md:border-r border-border">
            <ol className="flex md:flex-col gap-1 overflow-x-auto">
              {SETUP_STEPS.map((id, i) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => { if (i !== index) leaveStep(() => setIndex(i)); }}
                    aria-current={i === index ? 'step' : undefined}
                    className={`w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-left whitespace-nowrap transition-colors ${
                      i === index ? 'bg-primary/10 text-foreground font-medium' : 'text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    {done[id]
                      ? <Check className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
                      : <Circle className="w-4 h-4 shrink-0 opacity-40" aria-hidden="true" />}
                    <span>{t(`setupGuide.steps.${id}`)}</span>
                    {done[id] && <span className="sr-only"> ({t('setupGuide.done')})</span>}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <div ref={contentRef} className="p-6 overflow-y-auto max-h-[60vh] min-h-[320px]">
            <p role="status" className="sr-only">
              {t('setupGuide.stepOf', { current: index + 1, total: SETUP_STEPS.length })}: {t(`setupGuide.steps.${step}`)}
            </p>
            <p className="text-xs uppercase tracking-wide text-muted-foreground mb-3">
              {t('setupGuide.stepOf', { current: index + 1, total: SETUP_STEPS.length })}
              {step === 'modules' && ` · ${t('setupGuide.optional')}`}
            </p>
            {!ready ? (
              <div className="flex justify-center py-10" role="status" aria-label={t('setupGuide.loading')}>
                <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <>
                {step === 'site' && <SiteStep settings={settings} />}
                {step === 'appearance' && <AppearanceStep logoUrl={settings['logo_url'] ?? ''} onGoTo={goToTab} />}
                {step === 'modules' && <ModulesStep />}
                {step === 'course' && <CourseStep courseCount={courseCount} coursesEnabled={coursesEnabled} onGoTo={goToTab} />}
                {step === 'payments' && <PaymentsStep onGoTo={goToTab} />}
                {step === 'finish' && (
                  <div className="space-y-4">
                    <div>
                      <h3 tabIndex={-1} className="font-semibold text-foreground outline-none">{t('setupGuide.finish.title')}</h3>
                      <p className="text-sm text-muted-foreground mt-0.5">{t('setupGuide.finish.desc')}</p>
                    </div>
                    <p className="text-sm">{t('setupGuide.finish.summary')}</p>
                    <ul className="space-y-1.5">
                      {SETUP_STEPS.filter((id) => id !== 'payments' && id !== 'finish' && (id !== 'course' || coursesEnabled)).map((id) => (
                        <li key={id} className="flex items-center gap-2 text-sm">
                          {done[id]
                            ? <Check className="w-4 h-4 text-primary" aria-hidden="true" />
                            : <Circle className="w-4 h-4 opacity-40" aria-hidden="true" />}
                          <span>{t(`setupGuide.steps.${id}`)}</span>
                          {done[id]
                            ? <span className="sr-only">({t('setupGuide.done')})</span>
                            : <Button variant="link" size="sm" className="h-auto p-0 ml-auto" onClick={() => goTo(id)}>{t('setupGuide.finish.open')}</Button>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <DialogFooter className="p-4 border-t border-border sm:justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={() => leaveStep(() => void persist('skipped'))} disabled={saving}>{t('setupGuide.skip')}</Button>
            <Button variant="ghost" size="sm" onClick={() => leaveStep(later)} disabled={saving}>{t('setupGuide.later')}</Button>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => leaveStep(() => setIndex((i) => Math.max(0, i - 1)))} disabled={index === 0}>
              {t('setupGuide.back')}
            </Button>
            {index < SETUP_STEPS.length - 1 ? (
              <Button onClick={() => leaveStep(() => setIndex((i) => i + 1))}>{t('setupGuide.next')}</Button>
            ) : (
              <Button onClick={() => persist('completed')} disabled={saving}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />}
                {t('setupGuide.complete')}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
