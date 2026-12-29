import { hasUnsavedChanges } from './unsavedChanges';

/**
 * Loads the parts of the app that are not in the first load, and handles a part that cannot be
 * fetched. After a deploy an open tab asks for files that no longer exist.
 *
 * Chromium remembers a failed `import()` for as long as the page is open: the same address is never
 * fetched again, only a reload helps. So the file itself is asked for, to know what to say:
 *
 * - `missing`: the site answers but the file is gone. Reload once, else "Reload the page".
 * - `offline`: the site does not answer. "Try again", also done when the connection comes back.
 * - `back`: the file is there, but this page can no longer load it. Right after a click it is reloaded
 *   like a missing one; when a message has been shown the visitor reloads with the button.
 *
 * Never a reload by itself when something may be unsaved.
 *
 * While the message is shown the promise stays pending, so the page the visitor stands on is left
 * as it is and nothing written there is lost. `ChunkStatus` and `PageLoading` show the state.
 */
export type ChunkFailure = {
  kind: 'missing' | 'offline' | 'back';
  /** Something may be unsaved: the message says to save first. */
  unsaved: boolean;
  /** New for every attempt, so that a message that was closed is shown again. */
  seq: number;
};
export type ChunkState = { loading: boolean; failure: ChunkFailure | null };

const RELOAD_KEY = 'chunk-reload';
const RELOAD_PAUSE_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 8000;

/** One part that has failed. `wake` starts a new attempt; it does nothing while one is running. */
type Failed = { kind: ChunkFailure['kind']; held: boolean; wake: () => void; abandon: () => void };

/** Lets the owner of a part ask for a new attempt while its message is shown, and also after it was closed. */
export type ChunkHandle = { retry?: () => void };

let state: ChunkState = { loading: false, failure: null };
let loadingCount = 0;
let lastSeq = 0;
const failed = new Set<Failed>();
const listeners = new Set<() => void>();

function update(next: Partial<ChunkState>) {
  const merged = { ...state, ...next };
  if (merged.loading === state.loading && merged.failure === state.failure) return;
  state = merged;
  listeners.forEach((l) => l());
}

export const getChunkState = (): ChunkState => state;

export function subscribeChunks(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const retryOffline = () => { for (const f of [...failed]) if (f.kind === 'offline') f.wake(); };

/** A new attempt for everything that failed. The message stays until there is an answer. */
export function retryChunks(): void {
  for (const f of [...failed]) f.wake();
}

/** The message was closed. A button that waits for its part gets an error, so that it can be pressed again. */
export function closeChunkMessage(): void {
  for (const f of [...failed]) if (!f.held) f.abandon();
}

/** The visitor went on to something else: what failed is no longer wanted, and is tried anew next time. */
export function abandonFailedChunks(): void {
  for (const f of [...failed]) f.abandon();
  update({ failure: null });
}

/** The address of the app's entry file, which is new in every build. */
function currentBuild(): string {
  return document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '';
}

/**
 * True if the page may reload itself now, and remembers that it did. Never twice within five minutes,
 * and at most once per build for files that are gone, so it can never loop. A connection problem is
 * not held against the build: the next deploy still gets its reload. Without sessionStorage nothing
 * can be remembered: then it never reloads by itself.
 */
export function claimReload(fileIsGone: boolean, now = Date.now()): boolean {
  try {
    const last = JSON.parse(sessionStorage.getItem(RELOAD_KEY) ?? 'null') as { at?: number; builds?: string[] } | null;
    const builds = Array.isArray(last?.builds) ? last.builds : [];
    const build = currentBuild();
    if (last && ((fileIsGone && builds.includes(build)) || now - (last.at ?? now) < RELOAD_PAUSE_MS)) return false;
    const value = JSON.stringify({ at: now, builds: fileIsGone ? [...builds, build].slice(-20) : builds });
    sessionStorage.setItem(RELOAD_KEY, value);
    return sessionStorage.getItem(RELOAD_KEY) === value;
  } catch {
    return false;
  }
}

/** Chromium and Firefox name the file in the error, Safari does not. */
const fileIn = (error: unknown) => /https?:\/\/\S+\.js\b/.exec(error instanceof Error ? error.message : '')?.[0] ?? null;

/** Why the import failed. `there` is null when the site answers but the browser did not say which file it was. */
async function diagnose(error: unknown): Promise<{ online: boolean; there: boolean | null }> {
  if (navigator.onLine === false) return { online: false, there: null };
  const file = fileIn(error);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(file ?? '/', { method: 'HEAD', cache: 'no-store', signal: abort.signal });
    if (res.status >= 500) return { online: false, there: null };
    if (!file) return { online: true, there: null };
    // A host that answers a missing file with the start page says 200 and text/html
    return { online: true, there: res.ok && /javascript/i.test(res.headers.get('content-type') ?? '') };
  } catch {
    return { online: false, there: null };
  } finally {
    clearTimeout(timer);
  }
}

// Replaced in tests: jsdom cannot reload.
export const page = { reload: () => window.location.reload() };

type Result<T> = { module: T } | { kind: ChunkFailure['kind']; unsaved: boolean };

/** `previous` is what the visitor has already been told; then the page never reloads by itself. */
async function fetchChunk<T>(importer: () => Promise<T>, previous: ChunkFailure['kind'] | null): Promise<Result<T>> {
  let error: unknown;
  try {
    return { module: await importer() };
  } catch (e) {
    console.warn('Chunk failed to load', e);
    error = e;
  }
  const { online, there } = await diagnose(error);
  if (!online) return { kind: 'offline', unsaved: hasUnsavedChanges() };
  if (there !== false) {
    // Helps only in browsers that fetch the file again.
    try {
      return { module: await importer() };
    } catch { /* remembered */ }
  }
  const unsaved = hasUnsavedChanges();
  if (previous === null && !unsaved && claimReload(there === false)) {
    page.reload();
    return new Promise<never>(() => {});
  }
  const back = there === true || (there === null && (previous === 'offline' || previous === 'back'));
  return { kind: back ? 'back' : 'missing', unsaved };
}

export async function loadChunk<T extends object>(importer: () => Promise<T>, handle?: ChunkHandle): Promise<T> {
  await null; // called while React renders, when other components must not be told about a change
  let entry: Failed | null = null;
  let abandoned = false;
  let wake = () => {};
  const finish = () => {
    if (entry) failed.delete(entry);
    entry = null;
    if (handle) handle.retry = undefined;
    if (failed.size === 0) window.removeEventListener('online', retryOffline);
  };
  for (;;) {
    update({ loading: ++loadingCount > 0 });
    let result: Result<T>;
    try {
      result = await fetchChunk(importer, entry ? (entry as Failed).kind : null);
    } finally {
      update({ loading: --loadingCount > 0 });
    }
    if (abandoned) throw new Error('Chunk abandoned');
    if ('module' in result) {
      finish();
      if (failed.size === 0) update({ failure: null });
      return result.module;
    }
    if (!entry) {
      entry = {
        kind: result.kind,
        held: !!handle,
        wake: () => wake(),
        abandon: () => { abandoned = true; finish(); wake(); },
      };
      failed.add(entry);
      window.addEventListener('online', retryOffline);
      if (handle) handle.retry = entry.wake;
    }
    entry.kind = result.kind;
    update({ failure: { ...result, seq: ++lastSeq } });
    await new Promise<void>((resolve) => { wake = resolve; });
    if (abandoned) throw new Error('Chunk abandoned');
  }
}
