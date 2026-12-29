import { useContext, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { UNSAFE_NavigationContext as NavigationContext, parsePath, useLocation, type Navigator, type To } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { answerLeave, confirmLeave, currentLeaveRequest, hasUnsavedForms, leavesView, subscribeToLeaveRequest } from '@/lib/leaveGuard';
import { forgetTypedInput } from '@/lib/unsavedChanges';

/** The position React Router keeps in every history entry it makes. */
const historyIndex = (): number | null => {
  const idx: unknown = window.history.state?.idx;
  return typeof idx === 'number' ? idx : null;
};

/**
 * Asks before unsaved changes are lost. Sits just inside `<BrowserRouter>`, which has no blocker of its
 * own (`useBlocker` needs a data router):
 *
 * - `<Link>` and `navigate()` take the router's navigator from context, so they get one that asks first.
 * - Back and forward have already changed the address when we hear of them. The step is hidden from the router
 *   and taken back, so that the address matches the page again, and taken anew after "Discard changes".
 */
export function LeaveGuard({ children }: { children: ReactNode }) {
  const navigation = useContext(NavigationContext);
  const location = useLocation();
  const shown = useRef(location);
  shown.current = location;
  const index = useRef<number | null>(null);

  const guarded = useMemo(() => {
    const { navigator } = navigation;
    const ask = (method: 'push' | 'replace'): Navigator['push'] => (to: To, state, options) => {
      const go = () => {
        navigator[method](to, state, options);
        index.current = historyIndex() ?? index.current;
      };
      if (leavesView(shown.current, typeof to === 'string' ? parsePath(to) : to)) confirmLeave(go);
      else go();
    };
    // Not a copy: the history object has getters that must stay live.
    const asking: Navigator = Object.create(navigator, {
      push: { value: ask('push') }, replace: { value: ask('replace') },
    });
    return { ...navigation, navigator: asking };
  }, [navigation]);

  useLayoutEffect(() => {
    index.current = historyIndex();
    let takingBack: number | null = null; // the step that was hidden, while the address is on its way back
    const onPopState = (e: PopStateEvent) => {
      const to = historyIndex();
      if (takingBack !== null && to !== null && index.current !== null) {
        e.stopImmediatePropagation();
        // The user went another step meanwhile: keep going until the address is right.
        if (to !== index.current) { window.history.go(index.current - to); return; }
        const step = takingBack;
        takingBack = null;
        confirmLeave(() => window.history.go(step));
        return;
      }
      const stop = hasUnsavedForms() && to !== null && index.current !== null && to !== index.current
        && leavesView(shown.current, window.location);
      if (!stop) { index.current = to ?? index.current; return; }
      e.stopImmediatePropagation();
      takingBack = to - index.current;
      window.history.go(-takingBack);
    };
    // Before the router's own listener: capture, and a child's effect runs first.
    window.addEventListener('popstate', onPopState, true);
    return () => window.removeEventListener('popstate', onPopState, true);
  }, []);

  return (
    <NavigationContext.Provider value={guarded}>
      {children}
      <LeaveQuestion />
    </NavigationContext.Provider>
  );
}

/**
 * Back to where the user was. A menu that has closed gives the focus to its button, and among tabs the chosen one
 * gets it: a tab that gets the focus is chosen, which would ask again.
 */
function returnFocus(from: HTMLElement | null) {
  const menuButton = from?.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  const chosenTab = from?.closest('[role="tablist"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  const target = menuButton ? document.getElementById(menuButton) : chosenTab ?? from;
  if (target?.isConnected) target.focus();
}

function LeaveQuestion() {
  const { t } = useTranslation('common');
  const request = useSyncExternalStore(subscribeToLeaveRequest, currentLeaveRequest);
  const focus = useRef<HTMLElement | null>(null);
  if (request) focus.current = request.focus;
  const discard = () => {
    // Nothing is left to protect from the reload that fetches a new version of the site.
    if (request?.everything) forgetTypedInput();
    answerLeave(true);
  };
  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => { if (!open) answerLeave(false); }}>
      <AlertDialogContent onCloseAutoFocus={(e) => { e.preventDefault(); returnFocus(focus.current); }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('unsaved.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('unsaved.text')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {/* Radix puts the focus on the cancel button, and Escape chooses it. */}
          <AlertDialogCancel>{t('unsaved.keep')}</AlertDialogCancel>
          <Button variant="destructive" onClick={discard}>{t('unsaved.discard')}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
