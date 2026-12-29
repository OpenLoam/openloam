import { MAX_TEMPLATE_NAME_LENGTH, cleanTemplateContent, duplicateName, normalizeTemplateName } from './templateStore';

describe('email templates', () => {
  it('normalizes names: trims and cuts to the maximum length', () => {
    expect(normalizeTemplateName('  Välkomst  ')).toBe('Välkomst');
    expect(normalizeTemplateName('x'.repeat(500))).toHaveLength(MAX_TEMPLATE_NAME_LENGTH);
  });

  it('a duplicated name gets a suffix and stays within the limit', () => {
    expect(duplicateName('Nyhetsbrev', '(kopia)')).toBe('Nyhetsbrev (kopia)');
    expect(duplicateName('x'.repeat(200), '(kopia)').length).toBeLessThanOrEqual(MAX_TEMPLATE_NAME_LENGTH);
    expect(duplicateName('x'.repeat(200), '(kopia)').endsWith('(kopia)')).toBe(true);
  });

  it('sanitizes HTML on save but keeps placeholders', () => {
    const out = cleanTemplateContent({
      subject: '  Hej {{first_name}} ', subject_en: '', email_type: 'nyheter',
      html: '<p>Hej {{first_name}}</p><script>alert(1)</script><img src=x onerror="alert(1)">',
      html_en: '',
    });
    expect(out.subject).toBe('Hej {{first_name}}');
    expect(out.html).toContain('{{first_name}}');
    expect(out.html).not.toContain('script');
    expect(out.html).not.toContain('onerror');
  });
});
