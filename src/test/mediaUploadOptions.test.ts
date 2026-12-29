import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MEDIA_UPLOAD_OPTIONS } from '@/lib/mediaFolders';

const SOURCES: Record<string, string> = Object.fromEntries(
  readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => [`src/${file}`, readFileSync(`src/${file}`, 'utf8')]),
);

/** The text of each `.upload(…)` call, up to its closing parenthesis. */
function uploadCalls(source: string): string[] {
  return [...source.matchAll(/\.upload\(/g)].map(({ index }) => {
    let depth = 0;
    for (let i = index + '.upload'.length; i < source.length; i++) {
      if (source[i] === '(') depth++;
      if (source[i] === ')' && --depth === 0) return source.slice(index, i + 1);
    }
    return source.slice(index);
  });
}

describe('uploads to the media bucket', () => {
  it('may be cached for a year and never replace a file', () => {
    expect(MEDIA_UPLOAD_OPTIONS).toEqual({ cacheControl: '31536000', upsert: false });
  });

  it('every upload uses the shared options; only the folder placeholder, whose path is reused, does not', () => {
    const calls = Object.entries(SOURCES).flatMap(([file, source]) => uploadCalls(source).map((call) => ({ file, call })));
    const shared = calls.filter(({ call }) => call.includes('MEDIA_UPLOAD_OPTIONS'));
    expect(calls.filter((c) => !shared.includes(c)).map(({ file }) => file)).toEqual(['src/lib/mediaStorage.ts']);
    expect([...new Set(shared.map(({ file }) => file))].sort()).toEqual([
      'src/components/admin/courses/LessonDialog.tsx',
      'src/components/lesson/EditLessonDialog.tsx',
      'src/lib/blogExport/importer.ts',
      'src/lib/courseExport/importer.ts',
      'src/lib/instructorPages.ts',
      'src/lib/mediaUploads.ts',
    ]);
    for (const { call } of shared) expect(call).not.toMatch(/upsert: true|cacheControl/);
  });
});
