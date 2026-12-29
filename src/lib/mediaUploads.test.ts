import { beforeEach, describe, expect, it, vi } from 'vitest';

type Session = { user: { id: string } } | null;
const { upload, dismiss, auth } = vi.hoisted(() => ({
  upload: vi.fn(),
  dismiss: vi.fn(),
  auth: {
    session: null as { user: { id: string } } | null,
    error: null as Error | null,
    callbacks: [] as Array<(event: string, session: { user: { id: string } } | null) => void>,
  },
}));
vi.mock('sonner', () => ({ toast: { dismiss } }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    storage: { from: () => ({ upload }) },
    auth: {
      getSession: async () => ({ data: { session: auth.error ? null : auth.session }, error: auth.error }),
      onAuthStateChange: (callback: (typeof auth.callbacks)[number]) => { auth.callbacks.push(callback); },
    },
  },
}));

import { UPLOAD_TOAST_ID, dragHasFiles, isImageFile, mediaUploads, readDrop, uniqueStamp } from './mediaUploads';
import type { UploadState } from './uploadQueue';

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const png = (name: string) => new File([PNG], name, { type: 'image/png' });
const run = (files: File[], folder: string) =>
  new Promise<UploadState>((resolve) => { mediaUploads.start(files, folder, 'anna', resolve); });
const authEvent = (event: string, session: Session) => {
  auth.session = session;
  auth.callbacks.forEach((callback) => callback(event, session));
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const leaveIsWarned = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ error: null });
  dismiss.mockClear();
  auth.session = { user: { id: 'anna' } };
  auth.error = null;
  mediaUploads.clear();
});

describe('uniqueStamp', () => {
  it('never gives the same number twice', () => {
    const stamps = Array.from({ length: 20 }, () => uniqueStamp(5));
    expect(new Set(stamps).size).toBe(20);
  });
});

describe('mediaUploads', () => {
  it('gives two files with the same name different paths and never overwrites', async () => {
    const result = await run([png('a.png'), png('a.png')], 'summer');
    expect(result.uploaded).toBe(2);
    const paths = upload.mock.calls.map(([path]) => path as string);
    expect(new Set(paths).size).toBe(2);
    for (const path of paths) expect(path).toMatch(/^summer\/\d+-a\.png$/);
    for (const [, , options] of upload.mock.calls) expect(options).toEqual({ upsert: false, cacheControl: '31536000' });
  });

  it('never uploads an image that cannot be cleaned', async () => {
    const broken = new File(['not an image'], 'gps.jpg', { type: 'image/jpeg' });
    const heic = new File(['\0\0\0\x18ftypheic\0\0\0\0'], 'iphone.heic', { type: '' });
    const result = await run([broken, heic, png('ok.png')], '');
    expect(result.failed.map((f) => [f.file.name, f.stage])).toEqual([['gps.jpg', 'prepare'], ['iphone.heic', 'prepare']]);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('reports the error from the storage', async () => {
    upload.mockResolvedValue({ error: new Error('The resource already exists') });
    const result = await run([png('a.png')], '');
    expect(result.failed[0]).toMatchObject({ stage: 'upload', error: { message: 'The resource already exists' } });
  });

  it('warns before the page is left only while uploading', async () => {
    expect(leaveIsWarned()).toBe(false);
    const done = run([png('a.png')], '');
    expect(leaveIsWarned()).toBe(true);
    await done;
    expect(leaveIsWarned()).toBe(false);
  });
});

describe('the batch belongs to one user', () => {
  const IDLE = { running: false, total: 0, uploaded: 0, failed: [] };
  const many = () => Array.from({ length: 6 }, (_, i) => png(`${i}.png`));

  /** Starts six files and stops with three uploads on their way to the storage. */
  async function startAndHold(onFinished = vi.fn()) {
    const release: Array<() => void> = [];
    upload.mockImplementation(() => new Promise((resolve) => { release.push(() => resolve({ error: null })); }));
    mediaUploads.start(many(), '', 'anna', onFinished);
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(3));
    return { onFinished, releaseAll: () => release.forEach((r) => r()) };
  }

  it.each([
    ['signing out', 'SIGNED_OUT', null],
    ['another user', 'SIGNED_IN', { user: { id: 'bo' } }],
  ])('%s during a run drops the rest', async (_name, event, session) => {
    const { onFinished, releaseAll } = await startAndHold();
    authEvent(event, session);
    expect(mediaUploads.getState()).toEqual(IDLE);
    expect(leaveIsWarned()).toBe(false);
    expect(dismiss).toHaveBeenLastCalledWith(UPLOAD_TOAST_ID);
    releaseAll();
    await settle();
    expect(upload).toHaveBeenCalledTimes(3);
    expect(mediaUploads.getState()).toEqual(IDLE);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('a dropped run that ends later does not touch the next user\'s batch', async () => {
    const { releaseAll } = await startAndHold();
    authEvent('SIGNED_IN', { user: { id: 'bo' } });
    upload.mockReset().mockResolvedValue({ error: null });
    const done = new Promise<UploadState>((resolve) => { mediaUploads.start([png('bo.png')], '', 'bo', resolve); });
    releaseAll();
    expect(await done).toMatchObject({ total: 1, uploaded: 1, failed: [] });
    await settle();
    expect(mediaUploads.getState()).toMatchObject({ total: 1, uploaded: 1 });
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('forgets the failures when the user changes, so nobody else can see or retry them', async () => {
    upload.mockResolvedValue({ error: new Error('offline') });
    await run([png('private.png')], '');
    authEvent('SIGNED_OUT', null);
    expect(mediaUploads.getState()).toEqual(IDLE);
    expect(dismiss).toHaveBeenLastCalledWith(UPLOAD_TOAST_ID);
  });

  it('refuses to retry for someone else even without an auth event', async () => {
    upload.mockResolvedValue({ error: new Error('offline') });
    await run([png('private.png')], '');
    upload.mockClear();
    expect(mediaUploads.retryFailed('bo')).toBe(false);
    expect(mediaUploads.getState()).toEqual(IDLE);
    expect(upload).not.toHaveBeenCalled();
  });

  it('checks the session right before the upload', async () => {
    auth.session = { user: { id: 'bo' } }; // no event has come
    mediaUploads.start(many(), '', 'anna');
    await settle();
    expect(upload).not.toHaveBeenCalled();
    expect(mediaUploads.getState()).toEqual(IDLE);
  });

  it('a token refresh for the same user changes nothing', async () => {
    const { onFinished, releaseAll } = await startAndHold();
    authEvent('TOKEN_REFRESHED', { user: { id: 'anna' } });
    authEvent('SIGNED_IN', { user: { id: 'anna' } });
    expect(mediaUploads.getState()).toMatchObject({ running: true, total: 6 });
    upload.mockResolvedValue({ error: null });
    releaseAll();
    await vi.waitFor(() => expect(onFinished).toHaveBeenCalledWith(expect.objectContaining({ uploaded: 6, failed: [] })));
  });

  it('a session that cannot be read is a failure to try again, not a sign-out', async () => {
    auth.error = new Error('offline');
    const result = await run([png('a.png')], '');
    expect(result.failed[0]).toMatchObject({ stage: 'upload', error: { message: 'offline' } });
    auth.error = null;
    expect(mediaUploads.retryFailed('anna')).toBe(true);
    await vi.waitFor(() => expect(mediaUploads.getState()).toMatchObject({ running: false, uploaded: 1 }));
  });
});

describe('dropped files', () => {
  const drop = (files: File[], folders: File[] = []) => ({
    files: [] as unknown as FileList,
    items: [...files, ...folders].map((file) => ({
      kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: folders.includes(file) }),
    })) as unknown as DataTransferItemList,
  });

  it('keeps images and names the rest, also a folder called .jpg', () => {
    const image = png('a.png');
    const result = readDrop(drop([image, new File([''], 'b.pdf', { type: 'application/pdf' })], [new File([''], 'trip.jpg')]));
    expect(result).toEqual({ images: [image], skipped: ['b.pdf', 'trip.jpg'] });
  });

  it('falls back to files without items', () => {
    const image = png('a.png');
    expect(readDrop({ files: [image] as unknown as FileList, items: [] as unknown as DataTransferItemList }).images).toEqual([image]);
  });

  it('recognises HEIC without a type', () => {
    expect(isImageFile(new File([''], 'IMG_1.HEIC'))).toBe(true);
    expect(isImageFile(new File([''], 'notes'))).toBe(false);
  });

  it('sees whether a drag has files', () => {
    expect(dragHasFiles({ types: ['Files'] })).toBe(true);
    expect(dragHasFiles({ types: ['text/plain'] })).toBe(false);
    expect(dragHasFiles(null)).toBe(false);
  });
});
