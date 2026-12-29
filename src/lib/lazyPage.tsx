import { createElement, type ComponentType, type ReactElement } from 'react';
import { loadChunk, type ChunkHandle } from './chunkLoader';

/** Changes with every navigation, also to the same address, but not when the page is drawn again. */
const navigation = () => `${window.location.href} ${(window.history.state as { key?: string } | null)?.key ?? ''}`;

export type LazyComponent<P extends object> = ComponentType<P> & { preload: () => Promise<unknown> };

/**
 * A component that is fetched when it is first shown (or earlier, with `preload()`), like `React.lazy`
 * but every attempt to open it counts: while it has failed, a new click on a link to it, or `preload()` in
 * a click handler, tries again and shows the message again. Needs a `<Suspense>` above it.
 */
export function lazyPart<P extends object>(importer: () => Promise<{ default: ComponentType<P> }>): LazyComponent<P> {
  let loaded: ComponentType<P> | null = null;
  let promise: Promise<unknown> | null = null;
  let openedAt = '';
  const handle: ChunkHandle = {};
  const load = () => {
    if (promise) return promise;
    openedAt = navigation();
    promise = loadChunk(importer, handle).then(
      (m) => { loaded = m.default; },
      (error: unknown) => { promise = null; throw error; },
    );
    return promise;
  };
  const preload = () => {
    handle.retry?.();
    return load();
  };
  function LazyPart(props: P): ReactElement {
    if (!loaded) {
      if (promise && navigation() !== openedAt) {
        openedAt = navigation();
        handle.retry?.();
      }
      throw load(); // Suspense waits for a thrown promise
    }
    return createElement(loaded, props);
  }
  LazyPart.preload = preload;
  return LazyPart;
}

/** A page in `src/routes.tsx`. The `<Suspense>` in `App.tsx` shows the header while it is fetched. */
export const lazyPage = (importer: () => Promise<{ default: ComponentType }>) => lazyPart(importer);
