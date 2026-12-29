import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useUnsavedForm } from '@/hooks/useUnsavedForm';
import { Loader2, UserPlus } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  enrollParticipants, ManualEnrollError, MAX_ENTRIES_PER_CALL, parseEntries, summarize,
  type ManualEnrollResult, type ManualEnrollStatus,
} from '@/lib/manualEnrollment';

export interface CohortOption { id: string; label: string }

const STATUS_ORDER: ManualEnrollStatus[] = [
  'added', 'invited', 'already_enrolled', 'removed', 'checkout_pending', 'cohort_full', 'invalid', 'failed',
];

/**
 * Add participants manually. Shared by admin (Users → Course, and the shortcut in the course row under Courses) and the instructor view.
 * Paste one address per row (optionally with a name); the server enrols existing accounts and
 * invites new ones. Participants are always added for free.
 */
export function AddParticipantsDialog({ open, cohorts, defaultCohortId, onClose, onDone }: {
  open: boolean;
  cohorts: CohortOption[];
  defaultCohortId?: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation('admin');
  const [text, setText] = useState('');
  const [cohortId, setCohortId] = useState<string>('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ManualEnrollResult[] | null>(null);

  const selectedCohort = cohortId || defaultCohortId || cohorts[0]?.id || '';
  const parsed = useMemo(() => parseEntries(text), [text]);
  const tooMany = parsed.entries.length > MAX_ENTRIES_PER_CALL;

  const reset = () => { setText(''); setCohortId(''); setError(null); setResults(null); setPending(false); };
  const { guard } = useUnsavedForm({ text }, { open: open && !results });
  const close = () => guard(() => { reset(); onClose(); });

  const submit = async () => {
    if (!selectedCohort || parsed.entries.length === 0 || tooMany) return;
    setPending(true);
    setError(null);
    try {
      const res = await enrollParticipants(selectedCohort, parsed.entries);
      setResults(res);
      onDone();
    } catch (e) {
      if (e instanceof ManualEnrollError) {
        setError(t(`addParticipants.errors.${e.code}`, {
          defaultValue: t('addParticipants.errors.failed'),
          remaining: e.remaining ?? 0,
          max: MAX_ENTRIES_PER_CALL,
        }));
      } else {
        setError(t('addParticipants.errors.failed'));
      }
    } finally {
      setPending(false);
    }
  };

  const counts = results ? summarize(results) : {};
  const problems = results?.filter((r) => r.status !== 'added' && r.status !== 'invited') ?? [];
  const mailFailed = results?.filter((r) => r.mailFailed).length ?? 0;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="w-4 h-4" />
            {t('addParticipants.title')}
          </DialogTitle>
          <DialogDescription>{t('addParticipants.description')}</DialogDescription>
        </DialogHeader>

        {results ? (
          <div className="space-y-3 py-2" aria-live="polite">
            <ul className="text-sm space-y-1">
              {STATUS_ORDER.filter((s) => counts[s]).map((s) => (
                <li key={s}>{t(`addParticipants.result.${s}`, { count: counts[s] })}</li>
              ))}
            </ul>
            {mailFailed > 0 && (
              <p className="text-sm text-destructive">{t('addParticipants.mailFailed', { count: mailFailed })}</p>
            )}
            {problems.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                {problems.map((r) => (
                  <div key={`${r.email}-${r.status}`} className="flex flex-wrap justify-between gap-2 px-3 py-1.5 text-xs">
                    <span className="truncate text-foreground">{r.email || '–'}</span>
                    <span className="text-muted-foreground">{t(`addParticipants.status.${r.status}`)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4 py-2">
            {cohorts.length > 1 && (
              <div className="space-y-1.5">
                <Label htmlFor="add-participants-cohort">{t('addParticipants.cohort')}</Label>
                <select
                  id="add-participants-cohort"
                  className="w-full border border-input rounded-lg px-3 py-2 text-sm bg-card text-foreground"
                  value={selectedCohort}
                  onChange={(e) => setCohortId(e.target.value)}
                >
                  {cohorts.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="add-participants-list">{t('addParticipants.listLabel')}</Label>
              <Textarea
                id="add-participants-list"
                rows={8}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t('addParticipants.placeholder')}
                className="font-mono text-sm"
              />
              <p className="text-xs text-muted-foreground">
                {t('addParticipants.parsed', { count: parsed.entries.length })}
                {parsed.invalid.length > 0 && <> · <span className="text-destructive">{t('addParticipants.invalidLines', { count: parsed.invalid.length })}</span></>}
              </p>
              {tooMany && <p className="text-xs text-destructive">{t('addParticipants.errors.too_many', { max: MAX_ENTRIES_PER_CALL })}</p>}
            </div>
            <p className="text-xs text-muted-foreground">{t('addParticipants.freeNote')}</p>
            {cohorts.length === 0 && <p className="text-sm text-destructive">{t('addParticipants.noCohort')}</p>}
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          </div>
        )}

        <DialogFooter>
          {results ? (
            <>
              <Button variant="outline" onClick={reset}>{t('addParticipants.addMore')}</Button>
              <Button onClick={close}>{t('addParticipants.close')}</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={pending}>{t('addParticipants.cancel')}</Button>
              <Button onClick={submit} disabled={pending || !selectedCohort || parsed.entries.length === 0 || tooMany}>
                {pending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                {t('addParticipants.submit', { count: parsed.entries.length })}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
