import { describe, it, expect } from 'vitest';
import { countImagesMissingAlt } from './imageAlt';

describe('countImagesMissingAlt', () => {
  it('returns 0 for empty content and content without images', () => {
    expect(countImagesMissingAlt('')).toBe(0);
    expect(countImagesMissingAlt(null)).toBe(0);
    expect(countImagesMissingAlt('<p>Hej</p>')).toBe(0);
  });
  it('counts images without alt or with empty alt', () => {
    expect(countImagesMissingAlt('<img src="a.jpg">')).toBe(1);
    expect(countImagesMissingAlt('<img src="a.jpg" alt="">')).toBe(1);
    expect(countImagesMissingAlt('<img src="a.jpg" alt="   ">')).toBe(1);
  });
  it('does not count images with alt', () => {
    expect(countImagesMissingAlt('<p><img src="a.jpg" alt="En katt"></p><img src="b.jpg">')).toBe(1);
  });
  it('handles special characters in alt', () => {
    expect(countImagesMissingAlt('<img src="a.jpg" alt="Säg &quot;hej&quot; &lt;b&gt;">')).toBe(0);
  });
});
