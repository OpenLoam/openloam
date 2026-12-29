import { describe, expect, it } from 'vitest';
import { COURSE_SCHEMAS } from './schema';

describe('courseV1: default values for missing sub-objects', () => {
  it('fills in nested default values when the objects are omitted', () => {
    const d = COURSE_SCHEMAS[1].parse({
      title: 'T',
      slug: 't',
      modules: [{ title: 'M', lessons: [{ title: 'L', slug: 'l', type: 'text' }] }],
    });
    expect(d.pricing.isFree).toBe(true);
    expect(d.pricing.priceCents).toBe(0);
    expect(d.pricing.coachingCalUrl).toBe('');
    const lesson = d.modules[0].lessons[0];
    expect(lesson.reflection.enabled).toBe(false);
    expect(lesson.attachments).toEqual([]);
  });
});
