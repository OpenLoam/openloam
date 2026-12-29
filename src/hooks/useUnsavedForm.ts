import { useCallback, useEffect, useState } from 'react';
import { confirmLeave, registerUnsavedForm, sameFormValues, type UnsavedForm } from '@/lib/leaveGuard';

/** Runs `leave` (close the dialog, change tab) at once, or after "Discard changes" when something is unsaved. */
export type LeaveForm = (leave: () => void) => void;

/**
 * For a form that knows by itself whether it has unsaved changes. Warns before it is lost.
 * `name` is for `confirmLeave(leave, name)` in a parent that takes away only this form.
 */
export function useUnsavedGuard(dirty: boolean, name?: string): LeaveForm {
  const [form] = useState<UnsavedForm>(() => ({ name }));
  useEffect(() => (dirty ? registerUnsavedForm(form) : undefined), [dirty, form]);
  return useCallback((leave) => confirmLeave(leave, form), [form]);
}

/**
 * For all other forms: compares the values with the ones that were loaded or last saved.
 *
 * - `loaded()`: call it together with the setters that fill the form. Those values become the starting point.
 * - `saved()`: call it after a successful save when the form stays open. The values from the render that
 *   started the save count as saved, so what was typed meanwhile is still unsaved.
 * - `guard(leave)`: every way to close the form goes through it.
 * - `start`: the values to go back to, for a form that keeps its text while it is closed.
 * - `open`: false while the form is not shown.
 */
export function useUnsavedForm<T>(values: T, { open = true, name }: { open?: boolean; name?: string } = {}) {
  const [fills, setFills] = useState(0);
  const [start, setStart] = useState({ values, fills: 0 });
  // The render after `loaded()` has the new values: they are the starting point, before anything is compared.
  const filled = start.fills === fills ? start : { values, fills };
  if (filled !== start) setStart(filled);

  const dirty = open && !sameFormValues(values, filled.values);
  const guard = useUnsavedGuard(dirty, name);
  const loaded = useCallback(() => setFills((n) => n + 1), []);
  const saved = () => setStart((s) => ({ ...s, values }));
  return { dirty, guard, loaded, saved, start: filled.values };
}
