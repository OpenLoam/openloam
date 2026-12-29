import { useEffect, useSyncExternalStore } from 'react';

/**
 * Whether a hero is tucked under the header on the current page. The transparent header is only
 * transparent over such a hero: on a page without one (admin, the profile, login) its light text
 * would sit on the light page background and disappear, so it stays solid there.
 *
 * Heroes that tuck under the header register themselves with `useRegisterTuckedHero(tuck)`.
 */
let count = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Registers the calling hero while it is mounted and `tuck` is true. */
export function useRegisterTuckedHero(tuck: boolean): void {
  useEffect(() => {
    if (!tuck) return;
    count += 1;
    emit();
    return () => {
      count -= 1;
      emit();
    };
  }, [tuck]);
}

/** True while at least one tucked hero is mounted. */
export function useTuckedHeroPresent(): boolean {
  return useSyncExternalStore(subscribe, () => count > 0, () => false);
}
