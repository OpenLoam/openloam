import { describe, expect, it } from 'vitest';
import { ALLOWED_EXTENSIONS } from '@/lib/courseExport/assets';
import { IMAGE_EXTENSIONS } from '@/lib/blogExport/images';
import { IMAGE_TYPES } from '../../supabase/functions/blog-import-fetch-image/logic';

// The edge function blog-import-fetch-image has its own copy of the image types.
describe('blog-import-fetch-image: image types in sync', () => {
  it('is the image selection from ALLOWED_EXTENSIONS and the same as the blog import', () => {
    const images = Object.fromEntries(Object.entries(ALLOWED_EXTENSIONS).filter(([, m]) => m.startsWith('image/')));
    expect(IMAGE_TYPES).toEqual(images);
    expect(IMAGE_TYPES).toEqual(IMAGE_EXTENSIONS);
  });
  it('never lets svg or html through', () => {
    expect(Object.keys(IMAGE_TYPES)).not.toContain('svg');
    expect(Object.values(IMAGE_TYPES).some((m) => /svg|html/.test(m))).toBe(false);
  });
});
