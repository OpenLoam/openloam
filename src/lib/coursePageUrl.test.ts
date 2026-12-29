import { describe, it, expect } from 'vitest';
import { coursePageUrl } from './coursePageUrl';

describe('coursePageUrl', () => {
  it('builds the public course URL in the given language', () => {
    expect(coursePageUrl('https://example.com', 'seo-basics', 'sv')).toBe('https://example.com/sv/courses/seo-basics');
    expect(coursePageUrl('https://example.com', 'seo-basics', 'en')).toBe('https://example.com/en/courses/seo-basics');
  });
});
