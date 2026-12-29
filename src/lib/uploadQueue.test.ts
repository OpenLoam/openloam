import { describe, expect, it, vi } from 'vitest';
import { createUploadQueue, type UploadState } from './uploadQueue';

const file = (name: string) => new File(['x'], name, { type: 'image/png' });
const files = (n: number) => Array.from({ length: n }, (_, i) => file(`${i + 1}.png`));
const same = async (f: File) => f;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Starts something and waits for the batch to finish. */
const finish = (start: (done: (s: UploadState) => void) => boolean) =>
  new Promise<UploadState>((resolve, reject) => { if (!start(resolve)) reject(new Error('not started')); });

describe('createUploadQueue', () => {
  it('uploads at most `concurrency` at a time and prepares one at a time', async () => {
    let uploading = 0; let maxUploading = 0; let preparing = 0; let maxPreparing = 0;
    const queue = createUploadQueue({
      concurrency: 3,
      prepare: async (f) => { maxPreparing = Math.max(maxPreparing, ++preparing); await Promise.resolve(); preparing--; return f; },
      upload: async () => { maxUploading = Math.max(maxUploading, ++uploading); await tick(); uploading--; },
    });
    const result = await finish((done) => queue.start(files(10), '', done));
    expect(result).toMatchObject({ running: false, total: 10, uploaded: 10, failed: [] });
    expect(maxUploading).toBe(3);
    expect(maxPreparing).toBe(1);
  });

  it('never uploads a file that could not be prepared, and carries on with the others', async () => {
    const upload = vi.fn(async () => {});
    const queue = createUploadQueue({
      prepare: async (f) => { if (f.name === '2.png') throw new Error('cannot clean'); return f; },
      upload,
    });
    const result = await finish((done) => queue.start(files(3), 'a', done));
    expect(result.uploaded).toBe(2);
    expect(result.failed.map((f) => [f.file.name, f.stage])).toEqual([['2.png', 'prepare']]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload).not.toHaveBeenCalledWith(expect.objectContaining({ name: '2.png' }), expect.anything(), expect.anything());
  });

  it('uploads what prepare returned, not the original', async () => {
    const clean = file('clean.jpg');
    const upload = vi.fn(async () => {});
    const queue = createUploadQueue({ prepare: async () => clean, upload });
    await finish((done) => queue.start([file('gps.heic')], 'a', done));
    expect(upload).toHaveBeenCalledExactlyOnceWith(clean, 'a', expect.any(AbortSignal));
  });

  it('tries only the failed files again, in their original folder', async () => {
    let broken = true;
    const upload = vi.fn(async (f: File) => { if (broken && f.name !== '1.png') throw new Error('offline'); });
    const queue = createUploadQueue({ prepare: same, upload });
    const first = await finish((done) => queue.start(files(3), 'summer', done));
    expect(first.failed.map((f) => f.file.name)).toEqual(['2.png', '3.png']);
    expect(first.failed[0].stage).toBe('upload');

    broken = false;
    upload.mockClear();
    const second = await finish((done) => queue.retryFailed(done));
    expect(second).toMatchObject({ total: 2, uploaded: 2, failed: [] });
    expect(upload.mock.calls.map(([f, folder]: unknown[]) => [(f as File).name, folder])).toEqual([['2.png', 'summer'], ['3.png', 'summer']]);
    expect(queue.retryFailed()).toBe(false);
  });

  it('lists failures in the order the files were chosen', async () => {
    const queue = createUploadQueue({
      prepare: same,
      upload: async (f) => { if (f.name === '1.png') { await tick(); await tick(); } throw new Error('no'); },
    });
    const result = await finish((done) => queue.start(files(3), '', done));
    expect(result.failed.map((f) => f.file.name)).toEqual(['1.png', '2.png', '3.png']);
  });

  it('refuses a second batch while one is running, and an empty one', async () => {
    const queue = createUploadQueue({ prepare: same, upload: tick as () => Promise<void> });
    expect(queue.start([], '')).toBe(false);
    const done = finish((cb) => queue.start(files(1), '', cb));
    expect(queue.getState().running).toBe(true);
    expect(queue.start(files(1), '')).toBe(false);
    queue.clear();
    expect(queue.getState().running).toBe(true);
    await done;
    queue.clear();
    expect(queue.getState().total).toBe(0);
  });

  it('tells subscribers about progress and finishes once', async () => {
    const queue = createUploadQueue({ prepare: same, upload: async () => {} });
    const seen: number[] = [];
    const stop = queue.subscribe(() => seen.push(queue.getState().uploaded));
    const onFinished = vi.fn();
    await finish((done) => queue.start(files(3), '', (s) => { onFinished(); done(s); }));
    expect(seen).toEqual([0, 1, 2, 3, 3]);
    expect(onFinished).toHaveBeenCalledTimes(1);
    stop();
    await finish((done) => queue.start(files(1), '', done));
    expect(seen).toHaveLength(5);
  });

  it('reset drops what waits, and the old run never touches a new one', async () => {
    let release = () => {};
    const upload = vi.fn(async () => {});
    const queue = createUploadQueue({
      prepare: (f) => (f.name === '1.png' ? new Promise((resolve) => { release = () => resolve(f); }) : same(f)),
      upload,
    });
    const onFinished = vi.fn();
    queue.start(files(5), 'old', onFinished);
    await tick();
    queue.reset();
    expect(queue.getState()).toEqual({ running: false, total: 0, uploaded: 0, failed: [] });
    const next = finish((done) => queue.start([file('new.png')], 'new', done));
    release();
    expect(await next).toMatchObject({ total: 1, uploaded: 1, failed: [] });
    await tick();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(onFinished).not.toHaveBeenCalled();
  });
});
