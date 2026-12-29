import { describe, expect, it } from 'vitest';
import {
  baseFolder, breadcrumbs, canOpenFolder, createFolderError, folderDepth, instructorIdOf,
  isSafeFolderPath, joinPath, parentPath, sanitizeFolderName, uploadPath,
} from './mediaFolders';

const UID = 'a0000000-0000-4000-8000-000000000002';
const OTHER = 'a0000000-0000-4000-8000-000000000003';
const admin = { isAdmin: true, userId: 'x' };
const instructor = { isAdmin: false, userId: UID };

describe('sanitizeFolderName', () => {
  it('keeps letters, digits, - and _', () => {
    expect(sanitizeFolderName('Kurs_1-bilder')).toBe('Kurs_1-bilder');
  });
  it('turns spaces into dashes and removes diacritics', () => {
    expect(sanitizeFolderName('  Mina bilder åäö ')).toBe('Mina-bilder-aao');
  });
  it('removes slashes, dots and control characters', () => {
    expect(sanitizeFolderName('../a/b\u0000\n.c')).toBe('ab-c');
  });
  it('returns null when nothing is left', () => {
    expect(sanitizeFolderName('...')).toBeNull();
    expect(sanitizeFolderName('   ')).toBeNull();
  });
  it('limits the length', () => {
    expect(sanitizeFolderName('a'.repeat(200))).toHaveLength(50);
  });
});

describe('paths', () => {
  it('joins and splits', () => {
    expect(joinPath('a/b', '', 'c')).toBe('a/b/c');
    expect(parentPath('a/b/c')).toBe('a/b');
    expect(parentPath('a')).toBe('');
  });
  it('accepts only safe paths', () => {
    expect(isSafeFolderPath('')).toBe(true);
    expect(isSafeFolderPath(`instructors/${UID}/a`)).toBe(true);
    for (const bad of ['..', 'a/../b', '/a', 'a/', 'a//b', 'a b', 'a/.hidden', 'å']) {
      expect(isSafeFolderPath(bad)).toBe(false);
    }
  });
  it('finds the instructor id', () => {
    expect(instructorIdOf(`instructors/${UID}/x`)).toBe(UID);
    expect(instructorIdOf('instructors/not-a-uuid')).toBeNull();
    expect(instructorIdOf('imports/a')).toBeNull();
  });
  it('builds upload paths', () => {
    expect(uploadPath('', 'a b.png', 1)).toBe('1-a_b.png');
    expect(uploadPath(`instructors/${UID}`, 'a.png', 1)).toBe(`instructors/${UID}/1-a.png`);
  });
});

describe('access', () => {
  it('starts in the instructor folder, admin in the root', () => {
    expect(baseFolder(admin)).toBe('');
    expect(baseFolder(instructor)).toBe(`instructors/${UID}`);
  });
  it('lets an instructor open only the own folder and below', () => {
    expect(canOpenFolder(`instructors/${UID}`, instructor)).toBe(true);
    expect(canOpenFolder(`instructors/${UID}/a/b`, instructor)).toBe(true);
    expect(canOpenFolder('', instructor)).toBe(false);
    expect(canOpenFolder('instructors', instructor)).toBe(false);
    expect(canOpenFolder(`instructors/${OTHER}`, instructor)).toBe(false);
    expect(canOpenFolder(`instructors/${UID}/../x`, instructor)).toBe(false);
    expect(canOpenFolder(`instructors/${UID}x`, instructor)).toBe(false);
  });
  it('lets admin open everything safe', () => {
    expect(canOpenFolder(`instructors/${OTHER}/a`, admin)).toBe(true);
    expect(canOpenFolder('a/../b', admin)).toBe(false);
  });
  it('counts depth from the base', () => {
    expect(folderDepth('a/b')).toBe(2);
    expect(folderDepth(`instructors/${UID}`)).toBe(0);
    expect(folderDepth(`instructors/${UID}/a/b`)).toBe(2);
  });
});

describe('createFolderError', () => {
  it('allows up to three levels', () => {
    expect(createFolderError('', 'a', admin)).toBeNull();
    expect(createFolderError('a/b', 'c', admin)).toBeNull();
    expect(createFolderError('a/b/c', 'd', admin)).toBe('too_deep');
    expect(createFolderError(`instructors/${UID}/a/b`, 'c', instructor)).toBeNull();
    expect(createFolderError(`instructors/${UID}/a/b/c`, 'd', instructor)).toBe('too_deep');
  });
  it('rejects invalid names', () => {
    expect(createFolderError('', null, admin)).toBe('invalid_name');
    expect(createFolderError('', 'a/b', admin)).toBe('invalid_name');
    expect(createFolderError('', '..', admin)).toBe('invalid_name');
  });
  it('keeps instructors outside the own folder', () => {
    expect(createFolderError('', 'a', instructor)).toBe('not_allowed');
    expect(createFolderError(`instructors/${OTHER}`, 'a', instructor)).toBe('not_allowed');
  });
  it('reserves the instructors folder and its direct level', () => {
    expect(createFolderError('', 'instructors', admin)).toBe('reserved');
    expect(createFolderError('instructors', 'a', admin)).toBe('not_allowed');
  });
});

describe('breadcrumbs', () => {
  it('starts at the base', () => {
    expect(breadcrumbs(`instructors/${UID}/a/b`, instructor).map(c => c.path)).toEqual([
      `instructors/${UID}`, `instructors/${UID}/a`, `instructors/${UID}/a/b`,
    ]);
    expect(breadcrumbs('a/b', admin).map(c => c.path)).toEqual(['', 'a', 'a/b']);
  });
});
