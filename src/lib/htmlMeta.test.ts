import { describe, it, expect } from 'vitest';
import { applyHtmlMeta, buildHtmlMetaValues } from './htmlMeta';

describe('htmlMeta', () => {
  it('gives neutral defaults without env', () => {
    const v = buildHtmlMetaValues({});
    expect(v.SITE_NAME).toBe('My Coaching Platform');
    expect(v.SITE_URL).toBe('https://example.com');
    expect(v.OG_IMAGE_URL).toBe('https://example.com/og-default.png');
    expect(v.FAVICON_URL).toBe('/favicon.svg');
    expect(v.SITE_DESCRIPTION).toBe('My Coaching Platform');
  });

  it('uses env and removes the trailing slash', () => {
    const v = buildHtmlMetaValues({
      VITE_SITE_NAME: 'Zen',
      VITE_SITE_URL: 'https://zen.se/',
      VITE_SITE_TAGLINE: 'Kurser',
      VITE_OWNER_NAME: 'Anna',
    });
    expect(v).toMatchObject({
      SITE_NAME: 'Zen',
      SITE_URL: 'https://zen.se',
      SITE_DESCRIPTION: 'Kurser',
      OWNER_NAME: 'Anna',
      OG_IMAGE_URL: 'https://zen.se/og-default.png',
    });
  });

  it('VITE_FAVICON_URL has precedence', () => {
    expect(buildHtmlMetaValues({ VITE_FAVICON_URL: 'https://cdn.x/f.ico' }).FAVICON_URL).toBe('https://cdn.x/f.ico');
  });

  it('VITE_OG_IMAGE_URL takes precedence', () => {
    expect(buildHtmlMetaValues({ VITE_OG_IMAGE_URL: 'https://cdn.x/o.png' }).OG_IMAGE_URL).toBe('https://cdn.x/o.png');
  });

  it('escapes HTML in values and leaves unknown placeholders', () => {
    const out = applyHtmlMeta('<meta content="{{SITE_NAME}}"><i>{{OKAND}}</i>', {
      VITE_SITE_NAME: 'A "B" <c>',
    });
    expect(out).toBe('<meta content="A &quot;B&quot; &lt;c&gt;"><i>{{OKAND}}</i>');
  });

  it('HTML_LANG follows VITE_DEFAULT_LANGUAGE, only sv/en, otherwise en', () => {
    expect(buildHtmlMetaValues({}).HTML_LANG).toBe('en');
    expect(buildHtmlMetaValues({ VITE_DEFAULT_LANGUAGE: 'sv' }).HTML_LANG).toBe('sv');
    expect(buildHtmlMetaValues({ VITE_DEFAULT_LANGUAGE: ' sv-SE ' }).HTML_LANG).toBe('sv');
    expect(buildHtmlMetaValues({ VITE_DEFAULT_LANGUAGE: 'xx' }).HTML_LANG).toBe('en');
    expect(applyHtmlMeta('<html lang="{{HTML_LANG}}">', { VITE_DEFAULT_LANGUAGE: '"><x' })).toBe('<html lang="en">');
  });

  it('replaces all occurrences', () => {
    expect(applyHtmlMeta('{{SITE_NAME}}|{{SITE_NAME}}', {})).toBe('My Coaching Platform|My Coaching Platform');
  });
});

describe('htmlMeta demo mode', () => {
  const html = '<html><head><title>{{SITE_NAME}}</title>\n</head><body></body></html>';

  it('adds noindex only with VITE_DEMO_MODE=true', () => {
    expect(applyHtmlMeta(html, { VITE_DEMO_MODE: 'true' })).toContain('<meta name="robots" content="noindex, nofollow" />');
  });

  it('leaves html untouched without the flag or with another value', () => {
    expect(applyHtmlMeta(html, {})).not.toContain('robots');
    expect(applyHtmlMeta(html, { VITE_DEMO_MODE: 'false' })).not.toContain('robots');
    expect(applyHtmlMeta(html, { VITE_DEMO_MODE: '1' })).not.toContain('robots');
  });
});
