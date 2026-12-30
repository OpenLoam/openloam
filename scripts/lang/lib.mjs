// Language packs: reading, checking and installing them. Used by scripts/lang/lang.mjs, the
// setup script and the tests. A pack is data only (.json and .md), never code.
//
//   language-packs/<code>/meta.json        format, code, name, locale
//   language-packs/<code>/locales/*.json   interface texts, same namespaces and keys as English
//   language-packs/<code>/email.json       email texts, same keys as emailTexts.en.json
//   language-packs/<code>/help/*.md        help pages for admins
//
// `languages.json` lists the installed packs. The generated files below are what the site and the
// edge functions read, so a site only contains the packs it has installed. English is built in.

import { cpSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export const PACKS_DIR = 'language-packs';
export const LANGUAGES_FILE = 'languages.json';
export const FORMAT = 1;
export const CODE_RE = /^[a-z]{2}$/;
/** Built in for Swedish and English; a pack may not replace them. */
export const LEGAL_NAMESPACES = ['integritet', 'terms', 'accessibility'];

const EN_LOCALES = 'src/i18n/locales/en';
const EN_EMAIL = 'supabase/functions/_shared/emailTexts.en.json';
const EN_HELP = 'docs/help/en';
export const GENERATED = {
  languages: 'src/i18n/installedLanguages.generated.ts',
  locales: 'src/i18n/installedPacks.generated.ts',
  adminLocales: 'src/i18n/installedAdminPacks.generated.ts',
  email: 'supabase/functions/_shared/emailTexts.generated.ts',
};

const MAX_FILE_BYTES = 1024 * 1024;
const PLURAL_RE = /_(zero|one|two|few|many|other)$/;
const SIMPLE_TAGS = ['strong', 'em', 'b', 'i', 'br'];
// Elements that can run code, load something or lead somewhere: only where English has them too.
const RISKY_TAGS = [
  'a', 'script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'link', 'meta', 'base', 'form', 'input',
  'button', 'textarea', 'select', 'img', 'image', 'picture', 'source', 'video', 'audio', 'template', 'noscript', 'frame', 'frameset',
];

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** `{ a: { b: 'x' }, c: ['y'] }` ⇒ Map { 'a.b' => 'x', 'c.0' => 'y' }. */
export function flatten(value, prefix = '', out = new Map()) {
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else out.set(prefix, value);
  return out;
}

export function placeholders(text) {
  return new Set([...String(text).matchAll(/\{\{-?\s*([\w.]+)[^}]*\}\}/g)].map((m) => m[1]));
}

function tagNames(text) {
  return [...String(text).matchAll(/<\/?([a-zA-Z][\w:-]*)([^>]*)/g)].map((m) => ({ name: m[1].toLowerCase(), attributes: m[2].replace(/\/\s*$/, '').trim() !== '' }));
}

/** Compares one file of texts with the English one. Returns errors and the number of translated keys. */
export function compareTexts(texts, english, label) {
  const errors = [];
  if (!texts || typeof texts !== 'object' || Array.isArray(texts)) return { errors: [`${label}: must be a JSON object`], translated: 0, total: 0 };
  const en = flatten(english);
  const enPlural = new Map();
  for (const [k, v] of en) if (PLURAL_RE.test(k)) enPlural.set(k.replace(PLURAL_RE, ''), v);
  const own = flatten(texts);
  let translated = 0;
  for (const [key, value] of own) {
    // Other languages can have more plural forms than English (_few, _many).
    const source = en.has(key) ? en.get(key) : PLURAL_RE.test(key) ? enPlural.get(key.replace(PLURAL_RE, '')) : undefined;
    if (source === undefined) { errors.push(`${label}: unknown key "${key}"`); continue; }
    if (typeof value !== typeof source) { errors.push(`${label}: "${key}" must be a ${typeof source}`); continue; }
    if (en.has(key)) translated++;
    if (typeof value !== 'string') continue;
    const allowed = placeholders(source);
    for (const p of placeholders(value)) if (!allowed.has(p)) errors.push(`${label}: "${key}" has the unknown placeholder {{${p}}}`);
    const sourceTags = new Set(tagNames(source).map((t) => t.name));
    for (const t of tagNames(value)) {
      if (sourceTags.has(t.name) && !t.attributes) continue;
      if (t.attributes || (RISKY_TAGS.includes(t.name) && !SIMPLE_TAGS.includes(t.name))) errors.push(`${label}: "${key}" has HTML that is not allowed (<${t.name}>)`);
    }
    if (/javascript:/i.test(value)) errors.push(`${label}: "${key}" has a link that is not allowed`);
  }
  return { errors, translated, total: en.size };
}

/** The English texts every pack is compared with. */
export function readEnglish(root) {
  const locales = {};
  const legal = {};
  for (const f of readdirSync(join(root, EN_LOCALES))) {
    const ns = basename(f, '.json');
    if (f.endsWith('.json')) (LEGAL_NAMESPACES.includes(ns) ? legal : locales)[ns] = readJson(join(root, EN_LOCALES, f));
  }
  const help = existsSync(join(root, EN_HELP)) ? readdirSync(join(root, EN_HELP)).filter((f) => f.endsWith('.md')) : [];
  return { locales, legal, email: readJson(join(root, EN_EMAIL)), help };
}

/**
 * Checks a pack folder. `errors` stop an installation; `completeness` is a whole percentage of the texts (rounded
 * down). `missing` lists the texts and help pages that are shown in English instead.
 */
export function checkPack(dir, english) {
  const errors = [];
  let translated = 0;
  let total = 0;
  const files = [];
  const ownKeys = new Map();
  const walk = (rel) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      if (name === '.DS_Store') continue;
      const path = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(dir, path));
      if (st.isDirectory()) {
        if (rel || !['locales', 'help'].includes(name)) errors.push(`${path}: unexpected folder`);
        else walk(path);
      } else if (!st.isFile()) errors.push(`${path}: only ordinary files are allowed`);
      else if (st.size > MAX_FILE_BYTES) errors.push(`${path}: larger than 1 MB`);
      else files.push(path);
    }
  };
  walk('');

  const parse = (path) => {
    try { return readJson(join(dir, path)); } catch { errors.push(`${path}: not valid JSON`); return null; }
  };
  const texts = (path, source) => {
    const data = parse(path);
    if (data === null) return;
    const r = compareTexts(data, source, path);
    errors.push(...r.errors);
    translated += r.translated;
    ownKeys.set(path, new Set(flatten(data).keys()));
  };

  // Not part of the completeness: a pack need not have them. One that does has every text and every value in it,
  // since a legal document in two languages, or without the name of who is responsible, is worse than an English one.
  const legalText = (path, source) => {
    const data = parse(path);
    if (data === null) return;
    const r = compareTexts(data, source, path);
    errors.push(...r.errors);
    if (basename(dir) === 'sv') errors.push(`${path}: the Swedish legal texts are built in`);
    const own = flatten(data);
    for (const [key, text] of flatten(source)) {
      const value = own.get(key);
      if (typeof value !== 'string' || !value.trim()) errors.push(`${path}: "${key}" is missing (a legal text must be whole)`);
      else for (const p of placeholders(text)) if (!placeholders(value).has(p)) errors.push(`${path}: "${key}" lacks {{${p}}}`);
    }
  };

  let meta = null;
  if (!files.includes('meta.json')) errors.push('meta.json is missing');
  for (const path of files) {
    if (path === 'meta.json') {
      meta = parse(path);
      if (meta) errors.push(...checkMeta(meta).map((e) => `meta.json: ${e}`));
    } else if (path === 'email.json') texts(path, english.email);
    else if (path.startsWith('locales/') && path.endsWith('.json')) {
      const ns = basename(path, '.json');
      if (LEGAL_NAMESPACES.includes(ns)) legalText(path, english.legal[ns]);
      else if (!Object.hasOwn(english.locales, ns)) errors.push(`${path}: there is no English file with this name`);
      else texts(path, english.locales[ns]);
    } else if (path.startsWith('help/') && path.endsWith('.md')) {
      if (!english.help.includes(basename(path))) errors.push(`${path}: there is no English help page with this name`);
    } else errors.push(`${path}: unexpected file`);
  }
  const missing = [];
  const sources = [...Object.entries(english.locales).map(([ns, source]) => [`locales/${ns}.json`, source]), ['email.json', english.email]];
  for (const [path, source] of sources) {
    const keys = [...flatten(source).keys()];
    total += keys.length;
    for (const key of keys) if (!ownKeys.get(path)?.has(key)) missing.push(`${path}: ${key}`);
  }
  for (const page of english.help) if (!files.includes(`help/${page}`)) missing.push(`help/${page}`);
  return { meta, errors, missing, completeness: total ? Math.floor((translated / total) * 100) : 0 };
}

export function checkMeta(meta) {
  const errors = [];
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return ['must be a JSON object'];
  for (const k of Object.keys(meta)) if (!['format', 'code', 'name', 'locale'].includes(k)) errors.push(`unknown field "${k}"`);
  if (meta.format !== FORMAT) errors.push(`format must be ${FORMAT}`);
  if (typeof meta.code !== 'string' || !CODE_RE.test(meta.code)) errors.push('code must be a two-letter language code such as "sv"');
  else if (meta.code === 'en') errors.push('English is built in');
  if (typeof meta.name !== 'string' || !meta.name.trim() || meta.name.length > 60 || /[<>]/.test(meta.name)) errors.push('name must be the language\'s own name');
  try {
    if (typeof meta.locale !== 'string' || Intl.getCanonicalLocales(meta.locale)[0] !== meta.locale) throw new Error();
  } catch { errors.push('locale must be a language tag such as "sv-SE"'); }
  return errors;
}

/** Pack folders in the repo. */
export function availablePacks(root) {
  const dir = join(root, PACKS_DIR);
  return existsSync(dir) ? readdirSync(dir).filter((n) => CODE_RE.test(n) && lstatSync(join(dir, n)).isDirectory()).sort() : [];
}

/** The packs in the repo with their own names, for the setup scripts' language question. */
export function packChoices(root) {
  return availablePacks(root).map((code) => ({ code, name: readJson(join(root, PACKS_DIR, code, 'meta.json')).name ?? code }));
}

/** The languages that have legal templates of their own: the built-in ones and the packs that translate all of them. */
export function legalLanguages(root) {
  const own = availablePacks(root).filter((code) => LEGAL_NAMESPACES.every((n) => existsSync(join(root, PACKS_DIR, code, 'locales', `${n}.json`))));
  return [...new Set(['en', 'sv', ...own])];
}

export function readInstalled(root) {
  const path = join(root, LANGUAGES_FILE);
  if (!existsSync(path)) return [];
  const data = readJson(path);
  if (data?.v !== 1 || !Array.isArray(data.installed) || data.installed.some((c) => typeof c !== 'string' || !CODE_RE.test(c) || c === 'en')) {
    throw new Error(`${LANGUAGES_FILE} must look like { "v": 1, "installed": ["sv"] }`);
  }
  return [...new Set(data.installed)];
}

/** Checks the pack in the repo and returns its meta; throws with every problem listed. */
export function requirePack(root, code, english = readEnglish(root)) {
  if (!CODE_RE.test(code)) throw new Error(`"${code}" is not a language code`);
  if (code === 'en') throw new Error('English is built in and is always installed');
  if (!availablePacks(root).includes(code)) throw new Error(`There is no pack for "${code}" in ${PACKS_DIR}/ (available: ${availablePacks(root).join(', ') || 'none'})`);
  const r = checkPack(join(root, PACKS_DIR, code), english);
  if (r.meta?.code !== code) r.errors.push(`meta.json: code must be "${code}", like the folder`);
  if (r.errors.length) throw new Error(`The pack "${code}" cannot be used:\n- ${r.errors.join('\n- ')}`);
  return r;
}

const ADMIN_NAMESPACE = 'admin';
const HEADER = '// Generated by `npm run lang:generate` from languages.json. Do not edit by hand.\n';
const ident = (code, ns) => `${code}_${ns}`;

/** The generated files' contents for the given packs: { path: content }. */
export function generate(root, codes) {
  const english = readEnglish(root);
  const packs = codes.map((code) => ({ code, dir: join(root, PACKS_DIR, code), meta: requirePack(root, code, english).meta }));
  const namespaces = (p) => (existsSync(join(p.dir, 'locales')) ? readdirSync(join(p.dir, 'locales')).filter((f) => f.endsWith('.json')).map((f) => basename(f, '.json')).sort() : []);
  const helpPages = (p) => (existsSync(join(p.dir, 'help')) ? readdirSync(join(p.dir, 'help')).filter((f) => f.endsWith('.md')) : []);
  const helpFields = (p) => {
    const own = helpPages(p);
    const missingHelp = own.length ? english.help.filter((f) => !own.includes(f)).map((f) => basename(f, '.md')).sort() : [];
    return { help: own.length > 0, ...(missingHelp.length ? { missingHelp } : {}) };
  };

  const languages = `${HEADER}
export interface PackLanguage {
  code: string;
  name: string;
  locale: string;
  /** The pack has help pages for admins. */
  help: boolean;
  /** Help pages the pack lacks: admin links to the English ones. */
  missingHelp?: readonly string[];
}

export const PACK_LANGUAGES: readonly PackLanguage[] = [
${packs.map((p) => `  ${JSON.stringify({ code: p.code, name: p.meta.name, locale: p.meta.locale, ...helpFields(p) })},\n`).join('')}];
`;

  // The admin texts are as large as all other texts together, so they get a file of their own that is
  // only loaded with admin and the editor (src/i18n/adminTexts.ts).
  const texts = (name, pick) => {
    const chosen = packs.map((p) => ({ code: p.code, list: namespaces(p).filter(pick) }));
    const imports = chosen.flatMap((p) => p.list.map((ns) => `import ${ident(p.code, ns)} from '../../${PACKS_DIR}/${p.code}/locales/${ns}.json';\n`)).join('');
    return `${HEADER}${imports}
export const ${name}: Record<string, Record<string, object>> = {
${chosen.map((p) => `  ${JSON.stringify(p.code)}: {\n${p.list.map((ns) => `    ${ns}: ${ident(p.code, ns)},\n`).join('')}  },\n`).join('')}};
`;
  };
  const locales = texts('PACK_TEXTS', (ns) => ns !== ADMIN_NAMESPACE);
  const adminLocales = texts('ADMIN_PACK_TEXTS', (ns) => ns === ADMIN_NAMESPACE);

  const emailPacks = Object.fromEntries(packs.map((p) => {
    const path = join(p.dir, 'email.json');
    return [p.code, { locale: p.meta.locale, texts: existsSync(path) ? readJson(path) : {} }];
  }));
  const email = `${HEADER}// English comes from emailTexts.en.json, the others from ${PACKS_DIR}/<code>/email.json.

export const EMAIL_EN = ${JSON.stringify(english.email, null, 2)};

export const EMAIL_PACKS: Record<string, { locale: string; texts: Record<string, unknown> }> = ${JSON.stringify(emailPacks, null, 2)};
`;
  return { [GENERATED.languages]: languages, [GENERATED.locales]: locales, [GENERATED.adminLocales]: adminLocales, [GENERATED.email]: email };
}

export function writeGenerated(root, codes) {
  for (const [path, content] of Object.entries(generate(root, codes))) writeFileSync(join(root, path), content);
}

/** Saves the list and regenerates. The files are built first, so a broken pack changes nothing. */
export function setInstalled(root, codes) {
  const list = [...new Set(codes)];
  const files = generate(root, list);
  writeFileSync(join(root, LANGUAGES_FILE), `${JSON.stringify({ v: 1, installed: list }, null, 2)}\n`);
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content);
  return list;
}

/** Copies a downloaded pack folder into the repo, after checking it. Returns its code. */
export function importPack(root, source, { replace = false } = {}) {
  const dir = resolve(source);
  if (!existsSync(dir) || !lstatSync(dir).isDirectory()) throw new Error(`${source} is not a folder`);
  const r = checkPack(dir, readEnglish(root));
  if (r.errors.length) throw new Error(`The pack in ${source} cannot be used:\n- ${r.errors.join('\n- ')}`);
  const target = join(root, PACKS_DIR, r.meta.code);
  if (resolve(target) === dir) return r.meta.code;
  if (existsSync(target)) {
    if (!replace) throw new Error(`${PACKS_DIR}/${r.meta.code} already exists. Add --replace to overwrite it.`);
    rmSync(target, { recursive: true });
  }
  cpSync(dir, target, { recursive: true });
  return r.meta.code;
}
