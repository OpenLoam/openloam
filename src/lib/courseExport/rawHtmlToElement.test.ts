import { describe, expect, it } from 'vitest';
import { rawHtmlToElement } from './sanitize';

describe('rawHtmlToElement', () => {
  it('never sets unsanitized HTML as a child, but carries the original in data-html', () => {
    const evil = '<img src=x onerror=alert(1)><script>1</script><b>ok</b>';
    const el = rawHtmlToElement(evil);
    expect(el.innerHTML).not.toMatch(/onerror|script/i);
    expect(el.innerHTML).toContain('<b>ok</b>');
    expect(decodeURIComponent(atob(el.getAttribute('data-html')!))).toBe(evil);
  });
});
