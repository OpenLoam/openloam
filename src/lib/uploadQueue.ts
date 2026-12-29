/**
 * Upload queue for the media library: a few uploads at a time, one failure never stops the
 * others, and the failed ones can be tried again. Knows nothing about React, Supabase or images: the
 * two steps are injected.
 *
 * - `prepare` (clean/convert the image) runs for one file at a time, since a decoded photo can take
 *   hundreds of MB. If it throws, `upload` is never called for that file.
 * - `upload` runs for at most `concurrency` files at a time.
 * - Each file keeps the folder that was open when it was chosen, also when tried again.
 * - `reset` drops everything that waits. What the dropped run does afterwards never changes the state.
 */
export interface UploadJob {
  id: number;
  file: File;
  folder: string;
}

export interface FailedUpload extends UploadJob {
  /** 'prepare' = the file could not be cleaned, 'upload' = the storage refused it or the network failed. */
  stage: 'prepare' | 'upload';
  error: unknown;
}

export interface UploadState {
  running: boolean;
  total: number;
  uploaded: number;
  failed: FailedUpload[];
}

export interface UploadQueueOptions {
  prepare: (file: File) => Promise<File>;
  /** `signal` is aborted by `reset()`: check it after waiting for anything before the real upload. */
  upload: (file: File, folder: string, signal: AbortSignal) => Promise<void>;
  concurrency?: number;
}

export type FinishedCallback = (result: UploadState) => void;

const IDLE: UploadState = { running: false, total: 0, uploaded: 0, failed: [] };

export function createUploadQueue({ prepare, upload, concurrency = 3 }: UploadQueueOptions) {
  let state = IDLE;
  let nextId = 1;
  let preparing: Promise<unknown> = Promise.resolve();
  let current = new AbortController();
  const listeners = new Set<() => void>();

  const setState = (patch: Partial<UploadState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };

  const prepareInTurn = (file: File, signal: AbortSignal): Promise<File> => {
    const result = preparing.then(() => {
      signal.throwIfAborted();
      return prepare(file);
    });
    preparing = result.catch(() => undefined);
    return result;
  };

  const runJob = async (job: UploadJob, signal: AbortSignal) => {
    let stage: FailedUpload['stage'] = 'prepare';
    try {
      const clean = await prepareInTurn(job.file, signal);
      signal.throwIfAborted();
      stage = 'upload';
      await upload(clean, job.folder, signal);
      if (signal.aborted) return;
      setState({ uploaded: state.uploaded + 1 });
    } catch (error) {
      if (signal.aborted) return;
      setState({ failed: [...state.failed, { ...job, stage, error }] });
    }
  };

  const run = async (jobs: UploadJob[], onFinished?: FinishedCallback) => {
    current = new AbortController();
    const { signal } = current;
    setState({ running: true, total: jobs.length, uploaded: 0, failed: [] });
    const waiting = [...jobs];
    const worker = async () => {
      for (let job = waiting.shift(); job && !signal.aborted; job = waiting.shift()) await runJob(job, signal);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
    if (signal.aborted) return;
    // The order the user chose, not the order in which they happened to fail
    setState({ running: false, failed: [...state.failed].sort((a, b) => a.id - b.id) });
    onFinished?.(state);
  };

  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** Starts a batch. False (and nothing happens) if one is already running or there are no files. */
    start: (files: File[], folder: string, onFinished?: FinishedCallback): boolean => {
      if (state.running || files.length === 0) return false;
      void run(files.map((file) => ({ id: nextId++, file, folder })), onFinished);
      return true;
    },
    /** Tries the failed files again, each in its original folder. */
    retryFailed: (onFinished?: FinishedCallback): boolean => {
      if (state.running || state.failed.length === 0) return false;
      void run(state.failed.map(({ id, file, folder }) => ({ id, file, folder })), onFinished);
      return true;
    },
    /** Drops the waiting files and forgets everything. `onFinished` is not called for the dropped batch. */
    reset: () => {
      current.abort();
      setState(IDLE);
    },
    /** Forgets the result of the last batch. */
    clear: () => { if (!state.running) setState(IDLE); },
  };
}

export type UploadQueue = ReturnType<typeof createUploadQueue>;
