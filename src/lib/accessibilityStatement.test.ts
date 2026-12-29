import { describe, it, expect } from 'vitest';
import { buildAccessibilityHtml, accessibilityTitle, ACCESSIBILITY_TEMPLATE_DATE } from './accessibilityStatement';
import svAcc from '@/i18n/locales/sv/accessibility.json';
import enAcc from '@/i18n/locales/en/accessibility.json';

describe('buildAccessibilityHtml', () => {
  it('names the operator and gives a way to report shortcomings', () => {
    const html = buildAccessibilityHtml({ lang: 'sv', ownerName: 'Firma AB', contactEmail: 'a@b.test' });
    expect(html).toContain('Firma AB vill att webbplatsen');
    expect(html).toContain('<a href="mailto:a@b.test">a@b.test</a>');
    expect(html).toContain('href="/sv/contact"');
    expect(html).toContain('https://www.pts.se');
  });

  it('links the English contact route in English', () => {
    expect(buildAccessibilityHtml({ lang: 'en', ownerName: 'Co', contactEmail: '' })).toContain('href="/en/contact"');
  });

  it('escapes site settings and leaves the email line out when there is no address', () => {
    const html = buildAccessibilityHtml({ lang: 'en', ownerName: 'A & <B>', contactEmail: '' });
    expect(html).toContain('A &amp; &lt;B&gt;');
    expect(html).not.toContain('<B>');
    expect(html).not.toContain('mailto:');
    const xss = buildAccessibilityHtml({ lang: 'en', ownerName: 'x', contactEmail: '"><script>' });
    expect(xss).not.toContain('<script>');
  });

  it('has no unresolved placeholders and a formatted date in both languages', () => {
    for (const lang of ['sv', 'en'] as const) {
      const html = buildAccessibilityHtml({ lang, ownerName: 'X', contactEmail: 'a@b.test' });
      expect(html).not.toContain('{{');
      expect(html).toContain('2026');
      expect(html).not.toContain(ACCESSIBILITY_TEMPLATE_DATE);
    }
    expect(buildAccessibilityHtml({ lang: 'sv', ownerName: 'X', contactEmail: '', date: '2027-01-05' })).toContain('5 januari 2027');
  });

  it('has the same keys in sv and en and titles for both', () => {
    expect(Object.keys(svAcc).sort()).toEqual(Object.keys(enAcc).sort());
    expect(accessibilityTitle('sv')).toBe('Tillgänglighetsredogörelse');
    expect(accessibilityTitle('en')).toBe('Accessibility Statement');
  });
});
