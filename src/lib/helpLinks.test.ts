import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HELP_TOPICS, TAB_HELP, buildSupportMailto, helpLang, helpTopicForTab, helpTopicUrl, helpUrl,
  type SupportMailLabels,
} from './helpLinks';

vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [
    { code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true },
    { code: 'es', name: 'Español', locale: 'es-ES', help: true, missingHelp: ['discord'] },
  ],
}));

const labels: SupportMailLabels = {
  subject: 'Supportärende', intro: 'Beskriv', site: 'Sajt', tab: 'Flik', browser: 'Webbläsare', language: 'Språk',
};

describe('the registry', () => {
  it('every tab points to a known topic', () => {
    for (const topic of Object.values(TAB_HELP)) expect(HELP_TOPICS).toContain(topic);
  });
  it('every topic has a text in English', () => {
    for (const topic of HELP_TOPICS) expect(existsSync(resolve(__dirname, `../../docs/help/en/${topic}.md`)), topic).toBe(true);
  });
  it('unknown tab gives no topic, also prototype names', () => {
    expect(helpTopicForTab('omdomen')).toBeNull();
    expect(helpTopicForTab('constructor')).toBeNull();
    expect(helpTopicForTab('kurser')).toBe('create-course');
    expect(helpTopicForTab('media')).toBe('media-library');
  });
});

describe('helpUrl', () => {
  const base = 'https://help.example.com';
  it('helpTopicUrl links straight to a topic without its own tab', () => {
    expect(helpTopicUrl('discord', 'sv', base)).toBe('https://help.example.com/sv/discord');
    expect(helpTopicUrl('discord', 'en', undefined)).toBeNull();
    expect(helpTopicUrl('discord', 'en', 'http://help.example.com')).toBeNull();
  });
  it('builds <base>/<language>/<topic>', () => {
    expect(helpUrl('kurser', 'sv', base)).toBe('https://help.example.com/sv/create-course');
    expect(helpUrl('design', 'en', base)).toBe('https://help.example.com/en/design-and-menu');
  });
  it('unknown language gives English and a trailing slash is removed', () => {
    expect(helpLang('sv-SE')).toBe('sv');
    expect(helpLang('xx')).toBe('en');
  });
  it('a page the pack lacks is linked in English', () => {
    expect(helpTopicUrl('discord', 'es', base)).toBe('https://help.example.com/en/discord');
    expect(helpTopicUrl('create-course', 'es', base)).toBe('https://help.example.com/es/create-course');
    expect(helpUrl('kurser', 'xx', `${base}//`)).toBe('https://help.example.com/en/create-course');
  });
  it('missing base ⇒ null', () => {
    expect(helpUrl('kurser', 'sv', '')).toBeNull();
    expect(helpUrl('kurser', 'sv', undefined)).toBeNull();
  });
  it('requires https', () => {
    expect(helpUrl('kurser', 'sv', 'http://help.example.com')).toBeNull();
    expect(helpUrl('kurser', 'sv', '/hjalp')).toBeNull();
    expect(helpUrl('kurser', 'sv', 'javascript:alert(1)')).toBeNull();
  });
  it('tab without a help page ⇒ null', () => {
    expect(helpUrl('omdomen', 'sv', base)).toBeNull();
  });
});

describe('buildSupportMailto', () => {
  const input = {
    email: 'support@example.com', siteUrl: 'https://min.sajt.se', tab: 'kurser',
    userAgent: 'TestBrowser/1.0', language: 'sv', labels,
  };
  it('fills in topic and site, tab, browser and language', () => {
    const url = buildSupportMailto(input)!;
    expect(url.startsWith('mailto:support@example.com?subject=')).toBe(true);
    const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    expect(params.get('subject')).toBe('Supportärende');
    const body = params.get('body')!;
    expect(body).toContain('Sajt: https://min.sajt.se');
    expect(body).toContain('Flik: kurser');
    expect(body).toContain('Webbläsare: TestBrowser/1.0');
    expect(body).toContain('Språk: sv');
  });
  it('missing or invalid address ⇒ null', () => {
    expect(buildSupportMailto({ ...input, email: '' })).toBeNull();
    expect(buildSupportMailto({ ...input, email: undefined })).toBeNull();
    expect(buildSupportMailto({ ...input, email: 'inte en adress' })).toBeNull();
    expect(buildSupportMailto({ ...input, email: 'a@b.test?cc=x@y.test' })).toBeNull();
  });
});
