import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Loader2, Plus, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { INSTRUCTORS_QUERY_KEY, type InstructorLink, type InstructorProfile } from '@/hooks/useInstructors';
import { COURSE_PAYERS_QUERY_KEY, setCoursePayer } from '@/lib/coursePayers';
import { FEE_QUERY_KEYS } from '@/lib/instructorBilling';

/**
 * Admin (team mode on): which instructors run the course. Adds and removes
 * rows in course_instructors (only admin has a write policy). Only people with the
 * instructor role can be chosen; the role is handed out in the Users tab.
 *
 * With the per-enrolment fee on, admin also picks which of the course's instructors pay
 * (`payerIds`; `undefined` = the fee is off or the payer table does not exist yet ⇒ no choice).
 * Several can pay, each the full fee. The database refuses a payer who is not linked and removes
 * the payer when the instructor is unlinked. Used under Courses and under Fees → Courses.
 */
export function CourseInstructorsSection({
  courseId, instructors, links, payerIds, compact = false,
}: {
  courseId: string;
  instructors: InstructorProfile[];
  links: InstructorLink[];
  payerIds?: ReadonlySet<string>;
  /** No heading and no top margin (inside the Fees tab's course table). */
  compact?: boolean;
}) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);

  const linkedIds = new Set(links.filter(l => l.course_id === courseId).map(l => l.user_id));
  const linked = instructors.filter(p => linkedIds.has(p.id));
  const available = instructors.filter(p => !linkedIds.has(p.id));
  const label = (p: InstructorProfile) => p.name || p.email || p.id;

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: INSTRUCTORS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: ['admin-courses'] }),
    queryClient.invalidateQueries({ queryKey: COURSE_PAYERS_QUERY_KEY }),
  ]);

  const add = async () => {
    if (!pick) return;
    setBusy(true);
    const { error } = await supabase.from('course_instructors').insert({ course_id: courseId, user_id: pick });
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    setPick('');
    await refresh();
  };

  const setPayer = async (userId: string, on: boolean) => {
    setBusy(true);
    const res = await setCoursePayer(courseId, userId, on);
    setBusy(false);
    if (res.ok === false) {
      toast.error(res.reason === 'not_linked' ? t('fees.billedNotInstructor') : t('common.saveFailed', { msg: res.message }));
      return;
    }
    // Adding a payer can create fees afterwards (backfill trigger).
    await Promise.all([refresh(), ...FEE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey }))]);
  };

  const remove = async (userId: string) => {
    setBusy(true);
    const { error } = await supabase.from('course_instructors').delete().eq('course_id', courseId).eq('user_id', userId);
    setBusy(false);
    if (error) { toast.error(t('common.saveFailed', { msg: error.message })); return; }
    await refresh();
  };

  return (
    <div className={compact ? '' : 'mt-6'}>
      {!compact && <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-2">{t('instructor.sectionTitle')}</h4>}
      {linked.length === 0 ? (
        <p className="text-sm text-muted-foreground mb-2">{t('instructor.noneOnCourse')}</p>
      ) : (
        <ul className="flex flex-wrap gap-2 mb-2">
          {linked.map(p => (
            <li key={p.id} className="inline-flex items-center gap-1 rounded-full bg-accent/10 text-accent text-xs px-2.5 py-1">
              {label(p)}
              <button
                type="button"
                onClick={() => remove(p.id)}
                disabled={busy}
                title={t('instructor.remove', { name: label(p) })}
                aria-label={t('instructor.remove', { name: label(p) })}
                className="hover:text-destructive"
              >
                <X className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {available.length > 0 ? (
        <div className="flex items-center gap-2">
          <select
            className="border border-input rounded-lg px-2.5 py-1.5 text-sm bg-card text-foreground"
            value={pick}
            onChange={e => setPick(e.target.value)}
            aria-label={t('instructor.pick')}
          >
            <option value="">{t('instructor.pick')}</option>
            {available.map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}
          </select>
          <Button size="sm" variant="outline" onClick={add} disabled={!pick || busy}>
            {busy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1" />}
            {t('instructor.add')}
          </Button>
        </div>
      ) : instructors.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('instructor.noInstructorsHint')}</p>
      )}
      {payerIds !== undefined && linked.length > 0 && (
        <fieldset className="mt-3 space-y-1.5">
          <legend className="text-sm font-medium text-foreground">{t('fees.payersLabel')}</legend>
          {linked.map(p => (
            <div key={p.id} className="flex items-center gap-2">
              <Checkbox
                id={`payer-${courseId}-${p.id}`}
                checked={payerIds.has(p.id)}
                disabled={busy}
                onCheckedChange={(v) => setPayer(p.id, v === true)}
              />
              <label htmlFor={`payer-${courseId}-${p.id}`} className="text-sm cursor-pointer">{label(p)}</label>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">{t('fees.payersHint')}</p>
        </fieldset>
      )}
    </div>
  );
}
