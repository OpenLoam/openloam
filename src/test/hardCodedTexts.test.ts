import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findHardCodedTexts } from './hardCodedTexts';

/**
 * Texts belong in the translation files, or a new language gets the wrong ones.
 * A finding here ⇒ move the text to `src/i18n/locales/en/` (and to the packs you can translate), and read it
 * with `t('…')` (text that follows the content's language and not the reader's: `contentTexts`).
 */
const SRC = resolve(__dirname, '..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');

/** Files whose texts are not the site's interface. Keep this short, and say why. */
const EXCEPTIONS: Record<string, string> = {
  'lib/fonts.ts': 'names of fonts',
  'config/site.ts': 'made-up site and owner name until the installation has its own',
  'lib/taxProfile.ts': 'the tax\'s name per language in a stored setting; the same default as in the edge functions',
  'lib/htmlMeta.ts': 'the same names, for the static HTML',
  'components/admin/email/automationStore.ts': 'example emails, written in both languages at once',
  'lib/courseExport/cc/labels.ts': 'written into an exported file in the course\'s language; the import recognises both languages',
};

const files = (readdirSync(SRC, { recursive: true }) as string[])
  .map((f) => f.replace(/\\/g, '/'))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\.generated\.|\.d\.ts$|^test\/|\/__fixtures__\/|^integrations\/supabase\/types/.test(f));

/** Copied shadcn/ui components that nothing uses are not shown to anyone. One that is taken into use is checked. */
function unusedUi(): Set<string> {
  const isUi = (f: string) => f.startsWith('components/ui/');
  const used = (f: string) => [...read(f).matchAll(/components\/ui\/([\w-]+)['"]/g)].map((m) => `components/ui/${m[1]}.tsx`);
  const seen = new Set<string>();
  const queue = files.filter((f) => !isUi(f)).flatMap(used);
  for (let f = queue.pop(); f; f = queue.pop()) {
    if (seen.has(f) || !files.includes(f)) continue;
    seen.add(f);
    queue.push(...used(f));
  }
  return new Set(files.filter((f) => isUi(f) && !seen.has(f)));
}

describe('texts in the code', () => {
  it('there are none outside the translation files', () => {
    const skipped = unusedUi();
    const found = files
      .filter((f) => !(f in EXCEPTIONS) && !skipped.has(f))
      .flatMap((f) => findHardCodedTexts(f, read(f)).map((h) => `src/${f}:${h.line} [${h.rule}] ${h.text}`));
    expect(found).toEqual([]);
  });

  it('every exception is still needed', () => {
    expect(Object.keys(EXCEPTIONS).filter((f) => findHardCodedTexts(f, read(f)).length === 0)).toEqual([]);
  });
});

it('details in the import errors, such as [missing], have a text', () => {
  const { detail } = JSON.parse(read('i18n/locales/en/admin.json')).courseExport as { detail: Record<string, string> };
  const used = files.filter((f) => f.startsWith('lib/courseExport/')).flatMap((f) => [...read(f).matchAll(/(?:Error\(.*|, ')\[([a-z]\w*)\]/g)].map((m) => m[1]));
  expect([...new Set(used)].sort()).toEqual(Object.keys(detail).sort());
});

describe('findHardCodedTexts', () => {
  const rules = (code: string) => findHardCodedTexts('x.tsx', code).map((h) => `${h.rule}: ${h.text}`);

  it.each([
    ['<p>Close</p>', 'jsx: Close'],
    ['<p>{open ? t("a") : "Close"}</p>', 'jsx: Close'],
    ['<p>{n} av {total}</p>', 'jsx: av'],
    ['<p>{`${n} kr`}</p>', 'jsx: … kr'],
    ['<img alt="Portrait" />', 'attribute: Portrait'],
    ['<button aria-label={title || "Close"} />', 'attribute: Close'],
    ['<Row confirmLabel="Remove" />', 'attribute: Remove'],
    ['const a = { label: "Hjärta" };', 'property: Hjärta'],
    ['toast.error(`Could not save: ${m}`)', 'message: Could not save: …'],
    ['setError("Something went wrong")', 'message: Something went wrong'],
    ['const a = isEn ? "Share" : t("x");', 'language choice: Share'],
    ['const a = contentLang(language) === "en" ? "Share" : t("x");', 'language choice: Share'],
    ['const a = lang === "sv" ? "exkl. " + tax : t("x");', 'language choice: exkl.'],
    ['const f = () => { if (language === "sv") return "moms"; };', 'language choice: moms'],
    ['<p>{items.map((i) => i.free ? "gratis" : i.price)}</p>', 'jsx: gratis'],
    ['<p>{items.map((i) => { return "Free"; })}</p>', 'jsx: Free'],
    ['<p>{["Free", "paid"].map((s) => t(s))}</p>', 'jsx: Free'],
    ['<title>{`About ${x}`}</title>', 'jsx: About …'],
    ['<meta property="og:title" content={`About ${x}`} />', 'attribute: About …'],
    ['<meta name="description" content="courses" />', 'attribute: courses'],
    ['const STATUS = { paid: "Betald och klar" };', 'swedish: Betald och klar'],
    ['throw new Error("filen saknas")', 'swedish: filen saknas'],
    ['const STATUS = { paid: "Paid in full" };', 'sentence: Paid in full'],
  ])('finds %s', (code, expected) => {
    expect(rules(code)).toEqual([expected]);
  });

  it('finds every text in a table with one version per language', () => {
    expect(rules(`const TITLES = {
      sv: { start: 'Startsida', om: 'Om', steps: ['ett'] },
      en: { start: 'Home', om: 'About', steps: ['one'] },
    };`)).toEqual(['Startsida', 'Om', 'ett', 'Home', 'About', 'one'].map((text) => `language choice: ${text}`));
  });

  it.each([
    '<p>{t("common.close")}</p>',
    '<p className="flex text-sm">·</p>',
    '<a href="/kurser" title="LinkedIn">🟣 Discord</a>',
    '<p><code>newsletter</code></p>',
    '<Input placeholder="https://example.com" />',
    '<Input placeholder={\'<iframe src="https://player.vimeo.com/...">\'} />',
    '<Input placeholder={`noreply@${domain}`} />',
    '<div className={lang === "sv" ? "bg-primary text-white" : "text-muted-foreground"} />',
    'const path = lang === "en" ? "/courses" : "/kurser";',
    'console.warn("Välkomstmejl:", err);',
    'throw new Error("No row was returned");',
    'if (message.includes("Invalid login credentials")) go();',
    'const a = { label: "nav.courses" };',
    'const id = "lang" in patch ? null : `meta:${key}`;',
    'type A = "Första valet";',
    '<meta name="robots" content="noindex, nofollow" />',
    '<Button variant={lang === "sv" ? "default" : "outline"} />',
    '<p>{["all", "draft"].map((s) => <i key={s}>{t(s)}</i>)}</p>',
    'const label = t(lang === "en" ? "pages.meta.langEn" : "pages.meta.langSv");',
    'const PATHS = { sv: "/om", en: "/about" };',
  ])('accepts %s', (code) => {
    expect(rules(code)).toEqual([]);
  });
});
