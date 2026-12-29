import { describe, expect, it, vi } from 'vitest';
import { fetchRemoteImages, remoteCandidates, REMOTE_BATCH_SIZE } from './remoteImages';

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));

describe('remoteCandidates', () => {
  it('only http(s) and image extensions, without duplicates', () => {
    expect(
      remoteCandidates([
        'https://old.example/a.png',
        'https://old.example/a.png',
        'http://old.example/b.jpg',
        'ftp://old.example/c.png',
        'data:image/png;base64,AA',
        'https://old.example/d.svg',
        'not a url',
      ]),
    ).toEqual(['https://old.example/a.png', 'http://old.example/b.jpg']);
  });
});

describe('fetchRemoteImages', () => {
  it('splits into batches and decodes bytes', async () => {
    const urls = Array.from({ length: REMOTE_BATCH_SIZE + 2 }, (_, i) => `https://old.example/${i}.png`);
    const invoke = vi.fn(async (batch: string[]) => ({
      data: { results: batch.map((url) => ({ url, ok: true, mime: 'image/png', ext: 'png', data: b64([1, 2, 3]) })) },
      error: null,
    }));
    const res = await fetchRemoteImages(urls, invoke);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(res.unavailable).toBe(false);
    expect(res.images.size).toBe(urls.length);
    expect([...res.images.get(urls[0])!.bytes]).toEqual([1, 2, 3]);
  });

  it('the function is missing or turned off ⇒ unavailable, no images', async () => {
    const res = await fetchRemoteImages(['https://old.example/a.png'], async () => ({ data: null, error: new Error('503') }));
    expect(res).toEqual({ images: new Map(), unavailable: true });
    const thrown = await fetchRemoteImages(['https://old.example/a.png'], async () => {
      throw new Error('network');
    });
    expect(thrown.unavailable).toBe(true);
  });

  it('ignores failed, unknown and wrongly typed responses', async () => {
    const res = await fetchRemoteImages(['https://old.example/a.png', 'https://old.example/b.png'], async () => ({
      data: {
        results: [
          { url: 'https://old.example/a.png', ok: false, error: 'blocked_address' },
          { url: 'https://other.example/x.png', ok: true, mime: 'image/png', ext: 'png', data: b64([1]) },
          { url: 'https://old.example/b.png', ok: true, mime: 'image/svg+xml', ext: 'svg', data: b64([1]) },
        ],
      },
      error: null,
    }));
    expect(res.images.size).toBe(0);
    expect(res.unavailable).toBe(false);
  });
});
