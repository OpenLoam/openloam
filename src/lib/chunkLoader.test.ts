import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  abandonFailedChunks, claimReload, closeChunkMessage, getChunkState, loadChunk, page, retryChunks, type ChunkHandle,
} from './chunkLoader';
import { forgetTypedInput, registerUnsaved } from './unsavedChanges';
import { chromiumImport, site } from '@/test/chromiumImport';

const HOUR = 60 * 60 * 1000;
const kind = (value: string) => vi.waitFor(() => expect(getChunkState().failure?.kind).toBe(value));
const nextFailure = async (action: () => void) => {
  const seq = getChunkState().failure?.seq ?? 0;
  action();
  await vi.waitFor(() => expect(getChunkState().failure?.seq).toBeGreaterThan(seq));
};
const entryScript = (src: string) => { document.head.innerHTML = `<script type="module" src="${src}"></script>`; };
const broken = () => { const f = chromiumImport({ ok: 1 }); f.there = false; return f; };
const start = (importer: () => Promise<object>, handle?: ChunkHandle) => {
  const load = loadChunk(importer, handle);
  load.catch(() => {});
  return load;
};

let answer: 'down' | 'there' | 'gone' | 'startpage';
let reload: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  sessionStorage.clear();
  forgetTypedInput();
  entryScript('/assets/index-a.js');
  answer = 'gone';
  vi.stubGlobal('fetch', vi.fn(site(() => answer)));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  reload = vi.spyOn(page, 'reload').mockImplementation(() => {});
});
afterEach(() => {
  abandonFailedChunks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.innerHTML = '';
});

describe('loadChunk', () => {
  it('returns the module and says that something is loading meanwhile', async () => {
    const load = loadChunk(() => new Promise<object>((r) => { setTimeout(() => r({ default: 1 }), 80); }));
    await vi.waitFor(() => expect(getChunkState().loading).toBe(true));
    await expect(load).resolves.toEqual({ default: 1 });
    expect(getChunkState()).toEqual({ loading: false, failure: null });
  });

  it.each(['gone', 'startpage'] as const)('a file that is gone (%s) reloads the page once, then gives the message', async (how) => {
    answer = how;
    start(broken().importer);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(getChunkState().failure).toBeNull();
    start(broken().importer); // after the reload, still missing
    await kind('missing');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads with unsaved changes', async () => {
    const saved = registerUnsaved();
    start(broken().importer);
    await kind('missing');
    saved();
    expect(getChunkState().failure?.unsaved).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it('without a connection: a message, and nothing is remembered', async () => {
    answer = 'down';
    start(broken().importer);
    await kind('offline');
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    ['the button', () => retryChunks()],
    ['the browser saying that it is online', () => { window.dispatchEvent(new Event('online')); }],
  ])('says that the connection is back after %s, without reloading by itself', async (_name, action) => {
    answer = 'down';
    const file = broken();
    start(file.importer);
    await kind('offline');
    await nextFailure(() => retryChunks()); // still down
    expect(getChunkState().failure?.kind).toBe('offline');
    answer = 'there';
    file.there = true;
    action();
    await kind('back');
    expect(file.fetches).toBe(1); // the browser never asked again
    expect(reload).not.toHaveBeenCalled();
  });

  it('says that the file is gone if a deploy came while the connection was down', async () => {
    answer = 'down';
    start(broken().importer);
    await kind('offline');
    answer = 'gone';
    retryChunks();
    await kind('missing');
    expect(reload).not.toHaveBeenCalled();
  });

  it('opens the part in a browser that does fetch the file again', async () => {
    answer = 'down';
    let there = false;
    const load = start(async () => { if (!there) throw new TypeError('Importing a module script failed.'); return { ok: 1 }; });
    await kind('offline');
    there = true;
    answer = 'there';
    retryChunks();
    await expect(load).resolves.toEqual({ ok: 1 });
    expect(getChunkState().failure).toBeNull();
  });

  it('a connection problem does not use up the reload that the next deploy needs', async () => {
    answer = 'there';
    start(broken().importer); // failed, but the file answers now
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    start(broken().importer); // not twice in a row
    await kind('back');
    expect(reload).toHaveBeenCalledTimes(1);
    abandonFailedChunks();
    vi.setSystemTime(Date.now() + HOUR);
    answer = 'gone';
    start(broken().importer);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
    vi.useRealTimers();
  });

  it('gives a new message for every new attempt', async () => {
    const saved = registerUnsaved();
    const handle: ChunkHandle = {};
    start(broken().importer, handle);
    await kind('missing');
    closeChunkMessage();
    await nextFailure(() => handle.retry?.());
    saved();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a button that waits gets an error when the message is closed', async () => {
    answer = 'down';
    const load = start(broken().importer);
    await kind('offline');
    closeChunkMessage();
    await expect(load).rejects.toThrow('abandoned');
  });

  it('what failed is given up when the visitor goes elsewhere, also in the middle of an attempt', async () => {
    answer = 'down';
    const load = start(broken().importer, {});
    await kind('offline');
    retryChunks();
    abandonFailedChunks();
    await expect(load).rejects.toThrow('abandoned');
    expect(getChunkState().failure).toBeNull();
  });
});

describe('claimReload', () => {
  it('allows one reload per build for files that are gone, and never two close together', () => {
    expect(claimReload(true, 0)).toBe(true);
    expect(claimReload(true, 1000)).toBe(false);
    entryScript('/assets/index-b.js'); // the reload fetched a new build, which also fails
    expect(claimReload(true, 2000)).toBe(false);
    expect(claimReload(true, HOUR)).toBe(true); // a later deploy
    entryScript('/assets/index-a.js');
    expect(claimReload(true, 3 * HOUR)).toBe(false);
  });

  it('a connection problem only starts the five-minute pause', () => {
    expect(claimReload(false, 0)).toBe(true);
    expect(claimReload(false, 1000)).toBe(false);
    expect(claimReload(true, 1000)).toBe(false);
    expect(claimReload(true, HOUR)).toBe(true);
  });

  it('never reloads when it cannot remember that it did', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(claimReload(true)).toBe(false);
  });

  it('broken stored data does not open for a loop', () => {
    sessionStorage.setItem('chunk-reload', '{');
    expect(claimReload(true)).toBe(false);
  });
});
