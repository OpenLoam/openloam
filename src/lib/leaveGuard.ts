import { pathWithoutLang } from '@/lib/routes';
import { sameJson } from '@/lib/undoHistory';

/**
 * Which forms hold unsaved changes, and the question that is asked before they are left.
 *
 * Forms register with `useUnsavedForm`/`useUnsavedGuard` (src/hooks/useUnsavedForm.ts). Whatever would
 * throw a form away goes through `confirmLeave`. Links, navigate(), back and forward do so by themselves
 * (src/components/LeaveGuard.tsx, which also shows the question).
 */
export type UnsavedForm = { name?: string };
export type LeaveRequest = {
  leave: () => void;
  forms: UnsavedForm[];
  /** The whole page or tab goes, not just one form. */
  everything: boolean;
  /** Where the focus was, to go back to. */
  focus: HTMLElement | null;
};

const forms = new Set<UnsavedForm>();
/** Discarded, but still on screen until the page or tab has changed. */
const discarded = new Set<UnsavedForm>();
let request: LeaveRequest | null = null;
const listeners = new Set<() => void>();

/** `only`: one form, or the forms with that name. */
const unsaved = (only?: UnsavedForm | string) =>
  [...forms].filter((f) => !discarded.has(f) && (only === undefined || f === only || f.name === only));

function setRequest(next: LeaveRequest | null) {
  request = next;
  listeners.forEach((l) => l());
}

const warnBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };

/** The browser's own question is only there while something is unsaved. */
function updateUnloadWarning() {
  if (unsaved().length > 0) window.addEventListener('beforeunload', warnBeforeUnload);
  else window.removeEventListener('beforeunload', warnBeforeUnload);
}

/** Still being used after "Discard" (the page could not be changed): the forms count again. */
function undoDiscard() {
  document.removeEventListener('pointerdown', undoDiscard, true);
  document.removeEventListener('keydown', undoDiscard, true);
  discarded.clear();
  updateUnloadWarning();
}

/** Registers a form with unsaved changes. Returns the function that removes it. */
export function registerUnsavedForm(form: UnsavedForm = {}): () => void {
  forms.add(form);
  updateUnloadWarning();
  return () => {
    forms.delete(form);
    discarded.delete(form);
    updateUnloadWarning();
    // Saved (or gone) while the question was open: there is nothing left to ask about.
    const open = request;
    if (open?.forms.includes(form)) {
      queueMicrotask(() => {
        if (request !== open || open.forms.some((f) => forms.has(f))) return;
        setRequest(null);
        confirmLeave(open.leave);
      });
    }
  };
}

export const hasUnsavedForms = (): boolean => unsaved().length > 0;

/**
 * Runs `leave` at once when nothing is unsaved, otherwise only if the user chooses to discard.
 * `only`: when not everything on screen is lost, the form (or the name of the forms) that is.
 */
export function confirmLeave(leave: () => void, only?: UnsavedForm | string): void {
  const lost = unsaved(only);
  if (lost.length === 0) return leave();
  const active = document.activeElement;
  setRequest({ leave, forms: lost, everything: only === undefined, focus: request?.focus ?? (active instanceof HTMLElement ? active : null) });
}

export function answerLeave(discard: boolean): void {
  const answered = request;
  if (!answered) return;
  setRequest(null);
  if (!discard) return;
  // One question is enough, also when leaving takes several steps (signing out, then going to the start page).
  answered.forms.forEach((f) => { if (forms.has(f)) discarded.add(f); });
  document.addEventListener('pointerdown', undoDiscard, true);
  document.addEventListener('keydown', undoDiscard, true);
  updateUnloadWarning();
  answered.leave();
}

export const currentLeaveRequest = () => request;
export function subscribeToLeaveRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Empty in any way that is saved the same: null, spaces, the editor's empty paragraph, an empty list. */
function clean(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/^(\s|<p><\/p>)+$/, '').trim() || undefined;
  if (Array.isArray(value)) return value.length > 0 ? value.map(clean) : undefined;
  if (value && typeof value === 'object') {
    const kept = Object.entries(value).map(([k, v]) => [k, clean(v)] as const).filter(([, v]) => v !== undefined);
    return kept.length > 0 ? Object.fromEntries(kept) : undefined;
  }
  return value ?? undefined;
}

/** Whether two sets of form values would be saved as the same thing. */
export const sameFormValues = (a: unknown, b: unknown): boolean => sameJson(clean(a), clean(b));

type Place = { pathname?: string; search?: string };

/** Whether going to `to` replaces what is on screen: another page, or another tab or post in admin (?tab=, ?edit=). */
export function leavesView(from: Place, to: Place): boolean {
  // The same page in another language keeps what has been typed.
  if (to.pathname && pathWithoutLang(to.pathname) !== pathWithoutLang(from.pathname ?? '')) return true;
  const [before, after] = [from, to].map((p) => new URLSearchParams(p.search));
  return ['tab', 'edit'].some((key) => after.has(key) && after.get(key) !== before.get(key));
}
