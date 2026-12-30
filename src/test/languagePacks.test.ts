import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  availablePacks, checkMeta, checkPack, compareTexts, generate, importPack, readEnglish, readInstalled, setInstalled,
} from '../../scripts/lang/lib.mjs';
import { EMAIL_TEXT, fill } from '../../supabase/functions/_shared/emailI18n';

const ROOT = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('the packs in the repo', () => {
  const english = readEnglish(ROOT);
  it.each(availablePacks(ROOT))('%s has no errors', (code: string) => {
    const r = checkPack(join(ROOT, 'language-packs', code), english);
    expect(r.errors).toEqual([]);
    expect(r.meta.code).toBe(code);
  });
  // Only English is required in a change. The packs are completed before a release (docs/releasing.md).
  it('a new English text or help page is listed as missing and is not an error', () => {
    const before = checkPack(join(ROOT, 'language-packs/sv'), english);
    const more = {
      ...english,
      locales: { ...english.locales, nav: { ...english.locales.nav, zzNew: 'New' }, zzPage: { title: 'Title' } },
      email: { ...english.email, zzMail: 'Hi' },
      help: [...english.help, 'zz-new.md'],
    };
    const after = checkPack(join(ROOT, 'language-packs/sv'), more);
    expect(after.errors).toEqual([]);
    expect(after.missing.filter((m: string) => !before.missing.includes(m)).sort())
      .toEqual(['email.json: zzMail', 'help/zz-new.md', 'locales/nav.json: zzNew', 'locales/zzPage.json: title']);
  });
  it('the generated files follow languages.json (run npm run lang:generate)', () => {
    for (const [path, content] of Object.entries(generate(ROOT, readInstalled(ROOT)))) expect(read(path), path).toBe(content);
  });
});

describe('compareTexts', () => {
  const en = { a: 'Hi {{name}}', n_one: '{{count}} day', n_other: '{{count}} days', b: '<strong>x</strong>', c: { d: 'y' } };
  const errors = (own: unknown) => compareTexts(own, en, 'f').errors;
  it('accepts a part of the texts and other plural forms', () => {
    const r = compareTexts({ a: 'Hej {{name}}', n_few: '{{count}} dny' }, en, 'f');
    expect(r).toEqual({ errors: [], translated: 1, total: 5 });
  });
  it('refuses unknown keys, placeholders and types', () => {
    expect(errors({ zzz: 'x' })[0]).toContain('unknown key');
    expect(errors({ a: '{{email}}' })[0]).toContain('unknown placeholder');
    expect(errors({ c: 'x' })[0]).toContain('unknown key');
    expect(errors({ a: 5 })[0]).toContain('must be a string');
    expect(errors(['x'])[0]).toContain('JSON object');
  });
  it('refuses HTML that can run or load something', () => {
    for (const bad of ['<script>x</script>', '<img src=x onerror=1>', '<a href="https://x">x</a>', '<b onclick="x">', '<svg/onload=1>', 'javascript:alert(1)']) {
      expect(errors({ a: bad }), bad).not.toEqual([]);
    }
    for (const ok of ['<strong>x</strong>', 'a<br>b', '5 < 6']) expect(errors({ b: ok }), ok).toEqual([]);
  });
});

it('checkMeta', () => {
  const ok = { format: 1, code: 'xx', name: 'Deutsch', locale: 'de-DE' };
  expect(checkMeta(ok)).toEqual([]);
  for (const bad of [{ code: 'en' }, { code: '../x' }, { format: 2 }, { name: '<b>' }, { locale: "x'" }, { extra: 1 }]) {
    expect(checkMeta({ ...ok, ...bad }), JSON.stringify(bad)).not.toEqual([]);
  }
});

describe('installing and removing', () => {
  let root: string;
  let source: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'packs-'));
    source = join(root, 'download');
    for (const path of ['src/i18n', 'supabase/functions/_shared/emailTexts.en.json', 'docs/help/en', 'language-packs', 'languages.json']) {
      cpSync(join(ROOT, path), join(root, path), { recursive: true });
    }
    mkdirSync(join(source, 'locales'), { recursive: true });
    writeFileSync(join(source, 'meta.json'), JSON.stringify({ format: 1, code: 'xx', name: 'Deutsch', locale: 'de-DE' }));
    writeFileSync(join(source, 'locales/nav.json'), JSON.stringify({ courses: 'Kurse' }));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const generated = () => readFileSync(join(root, 'src/i18n/installedPacks.generated.ts'), 'utf8')
    + readFileSync(join(root, 'src/i18n/installedAdminPacks.generated.ts'), 'utf8')
    + readFileSync(join(root, 'supabase/functions/_shared/emailTexts.generated.ts'), 'utf8');

  it('removing keeps the pack folder, and it can be added again', () => {
    setInstalled(root, []);
    expect(readInstalled(root)).toEqual([]);
    expect(generated()).not.toMatch(/[åäö]|language-packs\/sv/);
    expect(availablePacks(root)).toContain('sv');
    setInstalled(root, ['sv']);
    expect(generated()).toContain('language-packs/sv/locales/admin.json');
  });
  it('copies in a downloaded pack', () => {
    expect(importPack(root, source)).toBe('xx');
    setInstalled(root, ['sv', 'xx']);
    expect(readInstalled(root)).toEqual(['sv', 'xx']);
    expect(() => importPack(root, source)).toThrow('already exists');
    expect(importPack(root, source, { replace: true })).toBe('xx');
  });
  it.each([
    ['code', () => writeFileSync(join(source, 'evil.js'), 'x')],
    ['half a legal text', () => writeFileSync(join(source, 'locales/terms.json'), JSON.stringify({ title: 'Villkor' }))],
    ['a legal text without a value', () => writeFileSync(join(source, 'locales/integritet.json'), readFileSync(join(ROOT, 'src/i18n/locales/en/integritet.json'), 'utf8').replace(/\{\{\w+\}\}/g, 'x'))],
    ['a link out of the pack', () => symlinkSync(join(ROOT, 'package.json'), join(source, 'locales/index.json'))],
    ['an unknown folder', () => mkdirSync(join(source, 'scripts'))],
    ['broken JSON', () => writeFileSync(join(source, 'locales/nav.json'), '{')],
  ])('refuses a pack with %s and changes nothing', (_name, spoil) => {
    spoil();
    expect(() => importPack(root, source)).toThrow('cannot be used');
    expect(availablePacks(root)).toEqual(availablePacks(ROOT));
  });
  it('a pack can have whole legal texts', () => {
    for (const ns of ['terms', 'integritet', 'accessibility']) cpSync(join(ROOT, `src/i18n/locales/en/${ns}.json`), join(source, `locales/${ns}.json`));
    importPack(root, source);
    setInstalled(root, ['xx']);
    expect(generated()).toContain('language-packs/xx/locales/terms.json');
  });
  it('says which help pages a pack lacks', () => {
    mkdirSync(join(source, 'help'), { recursive: true });
    cpSync(join(ROOT, 'docs/help/en'), join(source, 'help'), { recursive: true });
    rmSync(join(source, 'help/discord.md'));
    importPack(root, source);
    setInstalled(root, ['xx']);
    expect(readFileSync(join(root, 'src/i18n/installedLanguages.generated.ts'), 'utf8')).toContain('"help":true,"missingHelp":["discord"]');
  });
  it('an unknown language or a broken list is refused', () => {
    expect(() => setInstalled(root, ['zz'])).toThrow('no pack');
    expect(() => setInstalled(root, ['en'])).toThrow('built in');
    expect(readInstalled(root)).toEqual(readInstalled(ROOT));
    writeFileSync(join(root, 'languages.json'), '{"v":1,"installed":["../x"]}');
    expect(() => readInstalled(root)).toThrow('must look like');
  });
});

describe('a site with English only', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('@/i18n/installedLanguages.generated', () => ({ PACK_LANGUAGES: [] }));
    vi.doMock('@/i18n/installedPacks.generated', () => ({ PACK_TEXTS: {} }));
    vi.doMock('@/i18n/installedAdminPacks.generated', () => ({ ADMIN_PACK_TEXTS: {} }));
  });
  afterEach(() => {
    vi.doUnmock('@/i18n/installedLanguages.generated');
    vi.doUnmock('@/i18n/installedPacks.generated');
    vi.doUnmock('@/i18n/installedAdminPacks.generated');
    vi.resetModules();
  });
  it('offers English only and keeps the legal texts in both languages', async () => {
    const { INSTALLED_CODES, parseEnabledLanguages } = await import('@/lib/languages');
    expect(INSTALLED_CODES).toEqual(['en']);
    expect(parseEnabledLanguages('{"v":1,"enabled":["sv"]}')).toEqual(['en']);
    const { default: i18n } = await import('@/i18n');
    expect(i18n.language).toBe('en');
    expect(i18n.hasResourceBundle('sv', 'nav')).toBe(false);
    const { helpLang } = await import('@/lib/helpLinks');
    expect(helpLang('sv')).toBe('en');
    const { htmlLang } = await import('@/lib/htmlMeta');
    expect(htmlLang('sv')).toBe('en');
    const { buildSystemTemplate } = await import('@/lib/blocks/systemTemplates');
    expect(buildSystemTemplate).toBeTypeOf('function');
  }, 30_000); // Loads every text again, which is slow on a busy machine.
});

it('fill replaces in one pass and leaves unknown placeholders', () => {
  expect(fill('{{a}} {{b}} {{c}}', { a: '{{b}}', b: '$&' })).toBe('{{b}} $& {{c}}');
  expect(EMAIL_TEXT.sv.welcome.signoff).not.toBe(EMAIL_TEXT.en.welcome.signoff);
});
