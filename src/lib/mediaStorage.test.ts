import { beforeEach, describe, expect, it, vi } from 'vitest';

type Entry = { name: string; id: string | null };
const tree = new Map<string, Entry[]>();
const listCalls: Array<{ folder: string; offset: number }> = [];
const removeCalls: string[][] = [];

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    storage: {
      from: () => ({
        list: async (folder: string, opts: { limit: number; offset?: number }) => {
          const offset = opts.offset ?? 0;
          listCalls.push({ folder, offset });
          return { data: (tree.get(folder) ?? []).slice(offset, offset + opts.limit), error: null };
        },
        remove: async (paths: string[]) => {
          removeCalls.push(paths);
          return { error: null };
        },
      }),
    },
  },
}));

import { collectPaths, countFiles, removeFolder } from './mediaStorage';

const file = (name: string): Entry => ({ name, id: `id-${name}` });
const dir = (name: string): Entry => ({ name, id: null });

beforeEach(() => {
  tree.clear();
  listCalls.length = 0;
  removeCalls.length = 0;
});

describe('mediaStorage', () => {
  it('collects paths recursively', async () => {
    tree.set('a', [file('1.png'), dir('b')]);
    tree.set('a/b', [file('2.png'), file('.emptyFolderPlaceholder')]);
    expect((await collectPaths('a')).sort()).toEqual(['a/1.png', 'a/b/.emptyFolderPlaceholder', 'a/b/2.png']);
  });

  it('counts files without placeholders', async () => {
    tree.set('a', [file('1.png'), dir('b'), file('.emptyFolderPlaceholder')]);
    tree.set('a/b', [file('2.png'), file('.emptyFolderPlaceholder')]);
    expect(await countFiles('a')).toBe(2);
  });

  it('pages through a folder with more than 1000 entries', async () => {
    tree.set('big', Array.from({ length: 2300 }, (_, i) => file(`f${i}.png`)));
    expect(await collectPaths('big')).toHaveLength(2300);
    expect(listCalls.map((c) => c.offset)).toEqual([0, 1000, 2000]);
  });

  it('asks for one more page when a page is exactly full', async () => {
    tree.set('x', Array.from({ length: 1000 }, (_, i) => file(`f${i}.png`)));
    expect(await collectPaths('x')).toHaveLength(1000);
    expect(listCalls.map((c) => c.offset)).toEqual([0, 1000]);
  });

  it('removes in batches of 100', async () => {
    tree.set('big', Array.from({ length: 250 }, (_, i) => file(`f${i}.png`)));
    await removeFolder('big');
    expect(removeCalls.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(removeCalls[0][0]).toBe('big/f0.png');
  });

  it('does nothing for an empty folder', async () => {
    await removeFolder('none');
    expect(removeCalls).toEqual([]);
  });
});
