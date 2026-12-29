import { hasUnsavedForms } from './leaveGuard';

/**
 * Whether something on the page may be unsaved. Used before the app reloads itself: a reload
 * must never throw away what someone has written.
 *
 * Three sources:
 * - forms that ask before they are left (`useUnsavedForm`/`useUnsavedGuard`, src/lib/leaveGuard.ts),
 * - other things that know register with `useUnsavedChanges(dirty)` (src/hooks/useUnsavedChanges.ts), and
 * - for all other forms: something was typed or chosen since the page was opened. That says "maybe" too
 *   often (also after a save), which is the safe direction.
 *
 * Work that a reload would cut off (an import, a copy made in several steps) is wrapped in `untilDone`.
 *
 * A form whose input is not worth keeping (login) opts out of the last one with
 * `data-nothing-to-save`.
 */
const dirtyForms = new Set<symbol>();
let touched = false;

/** Registers a form with unsaved changes. Returns the function that removes it. */
export function registerUnsaved(): () => void {
  const key = Symbol('unsaved');
  dirtyForms.add(key);
  return () => { dirtyForms.delete(key); };
}

export function hasUnsavedChanges(): boolean {
  return dirtyForms.size > 0 || hasUnsavedForms() || touched;
}

/** Something was written or chosen in a way that fires no `input` event (the text editor). */
export function noteInput(): void {
  touched = true;
}

/** Counts as unsaved until the work is done, also when the visitor has left the tab that started it. */
export async function untilDone<T>(work: Promise<T>): Promise<T> {
  const done = registerUnsaved();
  try {
    return await work;
  } finally {
    done();
  }
}

/** A new page was opened: what was typed on the previous one is gone or saved. */
export function forgetTypedInput(): void {
  touched = false;
}

// Choices that never fire `input`: Radix switches and lists, and buttons in dialogs, forms and editors.
const CHOICE = '[role="switch"],[role="checkbox"],[role="radio"],[role="option"],[role="slider"]';
const EDITING = '[role="dialog"],[role="alertdialog"],form,[contenteditable="true"]';

function onInput(e: Event) {
  if (e.target instanceof Element && e.target.closest('[data-nothing-to-save]')) return;
  touched = true;
}

function onClick(e: Event) {
  if (!(e.target instanceof Element) || e.target.closest('[data-nothing-to-save]')) return;
  if (e.target.closest(CHOICE) || (e.target.closest('button') && e.target.closest(EDITING))) touched = true;
}

/** Starts listening. Capture phase, so that a handler that stops the event does not hide it. */
export function watchTypedInput(target: Document = document): () => void {
  target.addEventListener('input', onInput, true);
  target.addEventListener('change', onInput, true);
  target.addEventListener('drop', onInput, true);
  target.addEventListener('click', onClick, true);
  return () => {
    target.removeEventListener('input', onInput, true);
    target.removeEventListener('change', onInput, true);
    target.removeEventListener('drop', onInput, true);
    target.removeEventListener('click', onClick, true);
  };
}
