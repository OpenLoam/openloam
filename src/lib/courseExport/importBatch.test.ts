import { describe, expect, it } from 'vitest';
import { importBatchPath } from './importer';
import { mediaUploadPrefix } from '../mediaFolders';

const UID = 'a0000000-0000-4000-8000-000000000002';

describe('importBatchPath', () => {
  it('keeps imports/<time> in the root for admin', () => {
    expect(importBatchPath(mediaUploadPrefix({ isAdmin: true, userId: UID }), 5)).toBe('imports/5');
  });
  it('puts an instructor import inside the own media folder', () => {
    expect(importBatchPath(mediaUploadPrefix({ isAdmin: false, userId: UID }), 5)).toBe(`instructors/${UID}/imports/5`);
  });
  it('falls back to the root without a user (the upload is then refused by RLS)', () => {
    expect(mediaUploadPrefix({ isAdmin: false, userId: null })).toBe('');
  });
});
