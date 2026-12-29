import { strFromU8 } from 'fflate';
import { ALLOWED_EXTENSIONS, collectAssetRefs, hasOwn, extensionOf, sha256Hex } from '../assets';
import { ImportError, prepareAssetImage, type ParsedCourseFile } from '../importer';
import type { ImageConverter } from '../../prepareImage';
import { toSlug } from '../mapping';
import { cleanLessonHtml } from '../sanitize';
import {
  COURSE_SCHEMAS, FORMAT_NAME, type CourseDoc, type LessonDocV1, type ModuleDocV1, type QuizQuestionV1,
} from '../schema';
import { LIMITS, ZipError, unpackCartridgeZip } from '../zip';
import { CC_MANIFEST_FILE } from './constants';
import { CC_LABELS } from './labels';
import i18n from '@/i18n';
import '@/i18n/adminTexts';
import { escapeXml, safeHttpUrl } from './xml';

/**
 * Common Cartridge → `CourseDocV1`. The import reads the package into an
 * ordinary course document with `asset:` references; the existing import path
 * (`importCourse`) uploads files and writes the course. All content in the package
 * is untrusted: XML is parsed without DOCTYPE/entities, paths are kept inside the package,
 * all HTML goes through `cleanLessonHtml` and all URLs must be http(s).
 */

export type CartridgeWarningCode =
  | 'lti_link' | 'discussion_as_text' | 'unknown_resource' | 'unsupported_question' | 'quiz_empty'
  | 'unresolved_link' | 'unsafe_ref' | 'missing_file' | 'file_type_not_allowed' | 'active_content_removed'
  | 'unsafe_url' | 'missing_resource' | 'nested_flattened' | 'bad_xml_skipped' | 'lesson_too_large'
  | 'limits' | 'untested_version';

export type CartridgeWarning = { code: CartridgeWarningCode; count: number; details: string[] };

const MAX_DETAILS = 6;

class Warnings {
  private map = new Map<CartridgeWarningCode, CartridgeWarning>();
  add(code: CartridgeWarningCode, detail?: string) {
    let w = this.map.get(code);
    if (!w) this.map.set(code, (w = { code, count: 0, details: [] }));
    w.count++;
    const d = detail ? clip(detail, 120) : '';
    if (d && w.details.length < MAX_DETAILS && !w.details.includes(d)) w.details.push(d);
  }
  list(): CartridgeWarning[] {
    return [...this.map.values()];
  }
}

/* ───────────────────────────── helpers ───────────────────────────── */

function clip(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Plain text: control characters removed, whitespace collapsed. */
function plain(s: string | null | undefined): string {
  let out = '';
  for (const ch of s ?? '') {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || c === 0x7f ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** HTML → plain text (via cleanLessonHtml, so metadata and QTI also pass the sanitising). */
function htmlToText(html: string | null | undefined): string {
  const clean = cleanLessonHtml(html ?? '') ?? '';
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  tpl.content.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,h6,tr').forEach((e) => e.append('\n'));
  let out = '';
  for (const ch of tpl.content.textContent ?? '') {
    const c = ch.codePointAt(0) ?? 0;
    out += (c < 0x20 && c !== 0x0a) || c === 0x7f ? ' ' : ch;
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const named = (root: Element, name: string): Element[] =>
  Array.from(root.getElementsByTagName('*')).filter((e) => e.localName === name);
const childrenNamed = (el: Element, name: string): Element[] =>
  Array.from(el.children).filter((c) => c.localName === name);
const firstNamed = (el: Element, name: string) => named(el, name)[0];

export class XmlRejected extends Error {
  constructor(public reason: 'doctype' | 'bad_xml') {
    super(reason);
  }
}

/**
 * XML without DOCTYPE and entities. The browser's DOMParser fetches no external
 * resources, but internal entities are expanded (billion laughs), so we parse
 * nothing that declares any.
 */
export function parseXml(text: string): Element {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(src)) throw new XmlRejected('doctype');
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (!doc.documentElement || doc.getElementsByTagName('parsererror').length > 0) throw new XmlRejected('bad_xml');
  return doc.documentElement;
}

/**
 * Resolves a relative reference against a directory in the package. Returns `null` if
 * the path leaves the package, is absolute or has disallowed characters.
 */
export function resolvePackagePath(baseDir: string, ref: string): string | null {
  let r = ref.split('#')[0].split('?')[0];
  try {
    r = decodeURIComponent(r);
  } catch {
    /* keep the raw value */
  }
  if (!r || r.startsWith('/') || r.includes('\\') || r.includes('\0')) return null;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(r)) return null;
  const parts = baseDir ? baseDir.split('/') : [];
  for (const seg of r.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.length > 0 ? parts.join('/') : null;
}

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const PAGE_EXT = /\.(html?|xhtml)$/i;
const REMOVE_TAGS = 'script,style,link,base,meta,iframe,frame,frameset,object,embed,applet,form,noscript,template';
const ACTIVE_TAGS = 'script,iframe,frame,frameset,object,embed,applet,form';
const DROP_ATTRS = ['srcset', 'poster', 'background', 'ping', 'formaction', 'action', 'data'];

/* ───────────────────────────── the package ───────────────────────────── */

type Resource = { id: string; type: string; href: string | null; files: string[] };

type Ctx = {
  files: Record<string, Uint8Array>;
  lower: Map<string, string>;
  warn: Warnings;
  out: Record<string, Uint8Array>;
  assetInfo: Record<string, { sha256: string; size: number; mime: string }>;
  assetCache: Map<string, string | null>;
};

function lookup(ctx: Ctx, path: string): string | null {
  if (hasOwn(ctx.files, path)) return path;
  return ctx.lower.get(path.toLowerCase()) ?? null;
}

/** Registers a file from the package as an asset (if the type is permitted). */
async function registerAsset(ctx: Ctx, path: string): Promise<string | null> {
  if (ctx.assetCache.has(path)) return ctx.assetCache.get(path) ?? null;
  const ext = extensionOf(path);
  let ref: string | null = null;
  if (hasOwn(ALLOWED_EXTENSIONS, ext)) {
    const bytes = ctx.files[path];
    const sha = await sha256Hex(bytes);
    const key = `assets/${sha}.${ext}`;
    ctx.out[key] = bytes;
    ctx.assetInfo[key] = { sha256: sha, size: bytes.byteLength, mime: ALLOWED_EXTENSIONS[ext] };
    ref = `asset:${key}`;
  }
  ctx.assetCache.set(path, ref);
  return ref;
}

const readText = (ctx: Ctx, path: string) => strFromU8(ctx.files[path]);

/** The page's file path(s) for a `$IMS-CC-FILEBASE$` value. */
function fileBaseCandidates(rest: string): string[] {
  const clean = rest.replace(/^\/+/, '');
  return [resolvePackagePath('web_resources', clean), resolvePackagePath('', clean)].filter((p): p is string => !!p);
}

type Rewritten = { html: string; assets: string[] };

/**
 * Sanitised first (cleanLessonHtml) and then has its references rewritten:
 * files in the package → `asset:`, external http(s) kept, everything else removed.
 * The rewrite never adds active content, and importCourse is sanitised again
 * after the references have been replaced with public URLs.
 */
async function convertHtml(ctx: Ctx, rawHtml: string, baseDir: string, title: string): Promise<Rewritten> {
  const parsed = new DOMParser().parseFromString(rawHtml, 'text/html'); // inert: nothing runs or loads
  const body = parsed.body;
  const active = body.querySelectorAll(ACTIVE_TAGS).length;
  if (active > 0) ctx.warn.add('active_content_removed', title);
  body.querySelectorAll(REMOVE_TAGS).forEach((e) => e.remove());
  // The export writes the lesson's title as the first <h1>; it is not part of the text.
  const h1 = body.firstElementChild;
  if (h1?.localName === 'h1' && plain(h1.textContent) === plain(title)) h1.remove();

  const tpl = document.createElement('template');
  tpl.innerHTML = cleanLessonHtml(body.innerHTML) ?? '';
  const assets: string[] = [];

  const elements = Array.from(tpl.content.querySelectorAll('*'));
  for (const el of elements) {
    for (const a of DROP_ATTRS) el.removeAttribute(a);
    for (const attr of ['src', 'href'] as const) {
      const value = el.getAttribute(attr);
      if (value == null) continue;
      const result = await rewriteRef(ctx, value.trim(), baseDir, el.localName === 'a' && attr === 'href', title);
      if (result.kind === 'keep') continue;
      if (result.kind === 'set') {
        el.setAttribute(attr, result.value);
        if (result.value.startsWith('asset:')) assets.push(result.value);
        continue;
      }
      // Removed: links keep their text, media disappear entirely.
      if (el.localName === 'a') el.replaceWith(...Array.from(el.childNodes));
      else if (['img', 'audio', 'video', 'source'].includes(el.localName)) el.remove();
      else el.removeAttribute(attr);
    }
  }
  return { html: tpl.innerHTML.trim(), assets };
}

type RefResult = { kind: 'keep' } | { kind: 'set'; value: string } | { kind: 'drop' };

async function rewriteRef(ctx: Ctx, value: string, baseDir: string, isLink: boolean, title: string): Promise<RefResult> {
  if (!value || value.startsWith('#')) return { kind: 'keep' };
  const v = value.startsWith('//') ? `https:${value}` : value;

  let candidates: string[];
  if (v.startsWith('$IMS-CC-FILEBASE$')) {
    candidates = fileBaseCandidates(v.slice('$IMS-CC-FILEBASE$'.length));
  } else if (v.startsWith('$')) {
    // $CANVAS_OBJECT_REFERENCE$, $WIKI_REFERENCE$ etc.: point to other objects in the source system.
    ctx.warn.add('unresolved_link', title);
    return { kind: 'drop' };
  } else if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(v)) {
    const scheme = v.slice(0, v.indexOf(':')).toLowerCase();
    if (scheme === 'http' || scheme === 'https') return safeHttpUrl(v) ? { kind: 'keep' } : drop(ctx, 'unsafe_ref', v);
    if (isLink && (scheme === 'mailto' || scheme === 'tel')) return { kind: 'keep' };
    return drop(ctx, 'unsafe_ref', v);
  } else {
    const resolved = resolvePackagePath(baseDir, v);
    if (!resolved) return drop(ctx, 'unsafe_ref', v);
    candidates = [resolved];
  }

  if (candidates.length === 0) return drop(ctx, 'unsafe_ref', v);
  const found = candidates.map((c) => lookup(ctx, c)).find((p): p is string => !!p);
  if (!found) return drop(ctx, 'missing_file', clip(v, 80));
  if (PAGE_EXT.test(found)) {
    // Another page in the package: cannot be linked to as a lesson.
    ctx.warn.add('unresolved_link', title);
    return { kind: 'drop' };
  }
  const ref = await registerAsset(ctx, found);
  if (!ref) return drop(ctx, 'file_type_not_allowed', baseName(found));
  return { kind: 'set', value: ref };

  function drop(c: Ctx, code: CartridgeWarningCode, detail: string): RefResult {
    c.warn.add(code, detail);
    return { kind: 'drop' };
  }
}

/* ───────────────────────────── quiz (QTI 1.2) ───────────────────────────── */

const MC_PROFILES = new Set(['cc.multiple_choice.v0p1', 'cc.true_false.v0p1']);

function oneText(m: Element): string {
  const type = (m.getAttribute('texttype') ?? 'text/plain').toLowerCase();
  return type.includes('html') ? htmlToText(m.textContent) : plain(m.textContent);
}

const matText = (el: Element) => named(el, 'mattext').map(oneText).filter(Boolean).join('\n').trim();

type QuestionResult = { ok: true; q: QuizQuestionV1 } | { ok: false; reason: string };

function parseQuestion(item: Element): QuestionResult {
  const profile = named(item, 'qtimetadatafield')
    .find((f) => plain(firstNamed(f, 'fieldlabel')?.textContent) === 'cc_profile');
  const profileName = plain(profile ? firstNamed(profile, 'fieldentry')?.textContent : '');
  if (profileName && !MC_PROFILES.has(profileName)) return { ok: false, reason: profileName };

  const presentation = firstNamed(item, 'presentation');
  if (!presentation) return { ok: false, reason: 'presentation' };
  const lids = named(presentation, 'response_lid');
  if (lids.length !== 1) return { ok: false, reason: lids.length === 0 ? 'no_choices' : 'multiple_responses' };
  const lid = lids[0];
  if ((lid.getAttribute('rcardinality') ?? 'Single').toLowerCase() === 'multiple') return { ok: false, reason: 'multiple_answers' };

  const questionText = [...new Set(
    named(presentation, 'mattext').filter((m) => !m.closest('response_lid')).map((m) => oneText(m)).filter(Boolean),
  )].join('\n');
  const labels = named(lid, 'response_label');
  const options = labels.map((l) => ({ ident: l.getAttribute('ident') ?? '', text: matText(l) }));
  if (!questionText) return { ok: false, reason: 'no_text' };
  if (options.length < 2 || options.length > 20) return { ok: false, reason: 'option_count' };

  // Correct answer: the condition that gives points (setvar > 0) and points out an answer option.
  const scores = new Map<string, number>();
  for (const cond of named(item, 'respcondition')) {
    const score = Math.max(0, ...named(cond, 'setvar').map((s) => parseFloat(plain(s.textContent)) || 0));
    if (score <= 0) continue;
    for (const eq of named(cond, 'varequal')) {
      if (eq.closest('not')) continue;
      const ident = plain(eq.textContent);
      scores.set(ident, Math.max(scores.get(ident) ?? 0, score));
    }
  }
  const best = Math.max(0, ...scores.values());
  const winners = [...scores.entries()].filter(([, s]) => s === best && best > 0).map(([id]) => id);
  const known = winners.filter((id) => options.some((o) => o.ident === id));
  if (known.length === 0) return { ok: false, reason: 'no_correct' };
  if (known.length > 1) return { ok: false, reason: 'multiple_correct' };

  const feedback = firstNamed(item, 'itemfeedback');
  return {
    ok: true,
    q: {
      question: clip(questionText, 2000),
      options: options.map((o) => clip(o.text || '–', 1000)),
      correctIndex: options.findIndex((o) => o.ident === known[0]),
      explanation: feedback ? clip(matText(feedback), 4000) : '',
    },
  };
}

/* ───────────────────────────── lessons ───────────────────────────── */

const clean = (s: string | null | undefined, fallback: string, max = 300) => clip(plain(s), max) || fallback;

function linkHtml(url: string, label: string): string {
  return `<p><a href="${escapeXml(url)}" target="_blank" rel="noopener noreferrer">${escapeXml(label)}</a></p>`;
}

type Converted = { lessons: LessonDocV1[] };

const makeLesson = (title: string, extra: Partial<LessonDocV1>): LessonDocV1 => ({
  title,
  slug: toSlug(title).slice(0, 100) || 'lektion',
  type: 'text',
  isFreePreview: false,
  reflection: { enabled: false },
  attachments: [],
  discordThread: false,
  ...extra,
});

async function convertResource(ctx: Ctx, res: Resource, title: string, moduleTitle: string): Promise<Converted | null> {
  const type = res.type.toLowerCase();
  const href = res.href ? lookup(ctx, res.href) : null;
  const first = res.files.map((f) => lookup(ctx, f)).find((p): p is string => !!p) ?? null;
  const path = href ?? first;

  const guarded = async <T>(p: string, fn: (root: Element) => Promise<T> | T): Promise<T | null> => {
    try {
      return await fn(parseXml(readText(ctx, p)));
    } catch (e) {
      if (e instanceof XmlRejected) {
        ctx.warn.add('bad_xml_skipped', `${title} (${e.reason})`);
        return null;
      }
      throw e;
    }
  };

  if (type.startsWith('imswl_xmlv1p')) {
    if (!path) return missing(ctx, title);
    return guarded(path, (root) => {
      const url = safeHttpUrl(firstNamed(root, 'url')?.getAttribute('href'));
      if (!url) {
        ctx.warn.add('unsafe_url', title);
        return null;
      }
      return { lessons: [makeLesson(title, { html: cleanLessonHtml(linkHtml(url, title)) })] };
    });
  }

  if (type.startsWith('imsbasiclti_xmlv1p')) {
    if (!path) return missing(ctx, title);
    return guarded(path, (root) => {
      const raw = plain(firstNamed(root, 'secure_launch_url')?.textContent) || plain(firstNamed(root, 'launch_url')?.textContent);
      const url = safeHttpUrl(raw);
      if (!url) {
        ctx.warn.add('unsafe_url', title);
        return null;
      }
      ctx.warn.add('lti_link', title);
      return { lessons: [makeLesson(title, { html: cleanLessonHtml(linkHtml(url, title)) })] };
    });
  }

  if (type.startsWith('imsdt_xmlv1p')) {
    if (!path) return missing(ctx, title);
    return guarded(path, async (root) => {
      const text = firstNamed(root, 'text');
      const kind = (text?.getAttribute('texttype') ?? 'text/plain').toLowerCase();
      const body = text?.textContent ?? '';
      const html = kind.includes('html') ? body : `<p>${escapeXml(plain(body))}</p>`;
      const converted = await convertHtml(ctx, html, dirOf(path), title);
      ctx.warn.add('discussion_as_text', title);
      return { lessons: [makeLesson(title, { html: converted.html })] };
    });
  }

  if (type.startsWith('imsqti_xmlv1p')) {
    if (type.includes('question-bank') || type.includes('objectbank')) {
      ctx.warn.add('unknown_resource', res.type);
      return null;
    }
    if (!path) return missing(ctx, title);
    return guarded(path, (root) => {
      const questions: QuizQuestionV1[] = [];
      for (const item of named(root, 'item')) {
        const r = parseQuestion(item);
        if ('q' in r) questions.push(r.q);
        else ctx.warn.add('unsupported_question', `${title}: ${r.reason}`);
      }
      if (questions.length === 0) {
        ctx.warn.add('quiz_empty', title);
        return null;
      }
      return { lessons: [makeLesson(title, { type: 'quiz', quiz: { questions: questions.slice(0, 200) } })] };
    });
  }

  if (type.startsWith('webcontent') || type.startsWith('associatedcontent/')) {
    if (!path) return missing(ctx, title);
    if (PAGE_EXT.test(path)) {
      const converted = await convertHtml(ctx, readText(ctx, path), dirOf(path), title);
      if (converted.html.length > 2_000_000) {
        ctx.warn.add('lesson_too_large', title);
        return null;
      }
      return { lessons: [makeLesson(title, { html: converted.html })] };
    }
    const ref = await registerAsset(ctx, path);
    if (!ref) {
      ctx.warn.add('file_type_not_allowed', baseName(path));
      return null;
    }
    const ext = extensionOf(path);
    return {
      lessons: [makeLesson(title, {
        html: null,
        attachments: [{ name: clip(baseName(path), 300), file: ref, mime: ALLOWED_EXTENSIONS[ext], size: ctx.files[path].byteLength }],
      })],
    };
  }

  ctx.warn.add('unknown_resource', `${res.type} (${moduleTitle} › ${title})`);
  return null;
}

function missing(ctx: Ctx, title: string): null {
  ctx.warn.add('missing_resource', title);
  return null;
}

/* ───────────────────────────── the manifest ───────────────────────────── */

function readResources(root: Element): Map<string, Resource> {
  const map = new Map<string, Resource>();
  const block = childrenNamed(root, 'resources')[0];
  for (const r of block ? childrenNamed(block, 'resource') : []) {
    const id = r.getAttribute('identifier');
    if (!id) continue;
    map.set(id, {
      id,
      type: r.getAttribute('type') ?? '',
      href: r.getAttribute('href'),
      files: childrenNamed(r, 'file').map((f) => f.getAttribute('href') ?? '').filter(Boolean),
    });
  }
  return map;
}

const itemTitle = (item: Element) => plain(childrenNamed(item, 'title')[0]?.textContent);

/** The menu item's own resource and all beneath it, in order; deeper levels are flattened. */
function flatten(item: Element, ctx: Ctx, nested: boolean): Element[] {
  const kids = childrenNamed(item, 'item');
  if (nested && kids.length > 0) ctx.warn.add('nested_flattened', itemTitle(item));
  const self = item.getAttribute('identifierref') ? [item] : [];
  return [...self, ...kids.flatMap((k) => flatten(k, ctx, true))];
}

export type CartridgeParse = ParsedCourseFile & { cartridge: { warnings: CartridgeWarning[]; version: string } };

/**
 * Reads a Common Cartridge (zip) into a course document. Writes nothing. The zip's
 * paths, count and size are checked before unpacking (`unpackCartridgeZip`).
 */
export async function parseCartridgeBytes(bytes: Uint8Array, fileName = '', convert?: ImageConverter): Promise<CartridgeParse> {
  let files: Record<string, Uint8Array>;
  try {
    files = unpackCartridgeZip(bytes);
  } catch (e) {
    if (e instanceof ZipError) throw new ImportError(e.code, e.detail);
    throw e;
  }
  if (!hasOwn(files, CC_MANIFEST_FILE)) throw new ImportError('not_cartridge', `${CC_MANIFEST_FILE} [missing]`);
  if (files[CC_MANIFEST_FILE].byteLength > LIMITS.maxJsonBytes) throw new ImportError('file_too_large', CC_MANIFEST_FILE);

  let root: Element;
  try {
    root = parseXml(strFromU8(files[CC_MANIFEST_FILE]));
  } catch (e) {
    if (e instanceof XmlRejected) throw new ImportError('bad_cartridge', e.reason === 'doctype' ? 'DOCTYPE/ENTITY' : 'XML');
    throw e;
  }
  if (root.localName !== 'manifest') throw new ImportError('not_cartridge', 'manifest');

  const meta = childrenNamed(root, 'metadata')[0];
  const schema = plain(meta ? childrenNamed(meta, 'schema')[0]?.textContent : '');
  if (schema && !/common\s*cartridge/i.test(schema)) throw new ImportError('not_cartridge', schema);
  const version = plain(meta ? childrenNamed(meta, 'schemaversion')[0]?.textContent : '') || '?';

  const warn = new Warnings();
  const major = parseFloat(version);
  if (!Number.isNaN(major) && major > 1.3) warn.add('untested_version', version);

  const ctx: Ctx = {
    files,
    lower: new Map(Object.keys(files).map((k) => [k.toLowerCase(), k])),
    warn,
    out: {},
    assetInfo: {},
    assetCache: new Map(),
  };

  const general = meta ? firstNamed(meta, 'general') : undefined;
  const fallbackTitle = plain(fileName.replace(/\.(imscc|zip)$/i, '')) || i18n.t('courseExport.importedCourse', { ns: 'admin' });
  const titleEl = general ? firstNamed(general, 'title') : undefined;
  const courseTitle = clean(titleEl ? (firstNamed(titleEl, 'string') ?? titleEl).textContent : '', fallbackTitle);
  const titleString = titleEl ? firstNamed(titleEl, 'string') : undefined;
  const rawLang = plain(firstNamed(general ?? root, 'language')?.textContent || titleString?.getAttribute('language'))
    .toLowerCase().split(/[-_]/)[0];
  // If the package has no language it becomes English; the import dialog lets the admin change it.
  const language = /^[a-z]{2,3}$/.test(rawLang) ? rawLang : 'en';
  const lomDescription = general ? firstNamed(general, 'description') : undefined;
  let description = lomDescription ? htmlToText(firstNamed(lomDescription, 'string')?.textContent) : '';

  const resources = readResources(root);
  const orgs = childrenNamed(root, 'organizations')[0];
  const org = orgs ? childrenNamed(orgs, 'organization')[0] : undefined;
  if (!org) throw new ImportError('bad_cartridge', 'organization');

  let container: Element = org;
  const top = childrenNamed(org, 'item');
  if (top.length === 1 && !top[0].getAttribute('identifierref') && (org.getAttribute('structure') === 'rooted-hierarchy' || !itemTitle(top[0]))) {
    container = top[0];
  }
  let coverImage: string | null = null;
  let trailerUrl: string | null = null;

  const toLessons = async (items: Element[], moduleTitle: string): Promise<LessonDocV1[]> => {
    const lessons: LessonDocV1[] = [];
    for (const it of items) {
      const ref = it.getAttribute('identifierref');
      const title = clean(itemTitle(it), i18n.t('courseExport.untitled', { ns: 'admin' }));
      if (!ref) continue;
      const res = resources.get(ref);
      if (!res) {
        warn.add('missing_resource', title);
        continue;
      }
      const converted = await convertResource(ctx, res, title, moduleTitle);
      if (converted) lessons.push(...converted.lessons);
    }
    return lessons;
  };

  const overviewTitles = new Set<string>([CC_LABELS.sv.overview, CC_LABELS.en.overview]);
  const modules: ModuleDocV1[] = [];
  const looseItems: Element[] = [];
  let overviewDone = false;

  for (const item of childrenNamed(container, 'item')) {
    const kids = childrenNamed(item, 'item');
    const title = clean(itemTitle(item), i18n.t('courseExport.untitled', { ns: 'admin' }));
    const ref = item.getAttribute('identifierref');
    if (kids.length === 0 && ref) {
      const res = resources.get(ref);
      if (!overviewDone && overviewTitles.has(title) && res && res.href && PAGE_EXT.test(res.href) && lookup(ctx, res.href)) {
        overviewDone = true;
        const page = lookup(ctx, res.href)!;
        const converted = await convertHtml(ctx, readText(ctx, page), dirOf(page), courseTitle);
        const tpl = document.createElement('template');
        tpl.innerHTML = converted.html;
        const paragraphs: string[] = [];
        for (const child of Array.from(tpl.content.children)) {
          const img = child.localName === 'p' && child.children.length === 1 && child.children[0].localName === 'img' ? child.children[0] : null;
          const link = child.localName === 'p' && child.children.length === 1 && child.children[0].localName === 'a' ? child.children[0] : null;
          if (img?.getAttribute('src')?.startsWith('asset:')) coverImage ??= img.getAttribute('src');
          else if (link && ([CC_LABELS.sv.trailer, CC_LABELS.en.trailer] as string[]).includes(plain(link.textContent)) && safeHttpUrl(link.getAttribute('href'))) {
            trailerUrl ??= safeHttpUrl(link.getAttribute('href'));
          } else paragraphs.push(htmlToText(child.outerHTML));
        }
        if (paragraphs.length > 0) description = paragraphs.join('\n\n');
        continue;
      }
      looseItems.push(item);
      continue;
    }
    if (kids.length === 0 && !itemTitle(item)) continue; // an empty module is kept if it has a title
    if (modules.length >= 200) {
      warn.add('limits', title);
      continue;
    }
    const lessons = await toLessons(flatten(item, ctx, false), title);
    if (lessons.length > 500) warn.add('limits', title);
    modules.push({
      title,
      drip: { sendReminderEmail: false },
      goalsEnabled: false,
      lessons: lessons.slice(0, 500),
    });
  }
  if (looseItems.length > 0) {
    const all = await toLessons(looseItems, courseTitle);
    if (all.length > 500) warn.add('limits', courseTitle);
    const lessons = all.slice(0, 500);
    if (lessons.length > 0) {
      modules.unshift({ title: courseTitle, drip: { sendReminderEmail: false }, goalsEnabled: false, lessons });
      // The loose module may have produced 201 modules: drop the last one.
      while (modules.length > 200) warn.add('limits', modules.pop()!.title);
    }
  }

  const draft = {
    title: courseTitle,
    slug: toSlug(courseTitle).slice(0, 100),
    language,
    description: description ? clip(description, 100_000) : null,
    coverImage,
    trailerUrl,
    modules,
  };
  const parsed = COURSE_SCHEMAS[1].safeParse(draft);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ImportError('bad_course', `${issue.path.join('.')}: ${issue.message}`);
  }
  const doc = parsed.data as CourseDoc;

  // Images are converted and stripped of metadata as in the .kurs.zip import; formats the
  // browser cannot decode (e.g. HEIC in Chrome) are omitted with a warning.
  const missingAssets: string[] = [];
  const unsupportedAssets: string[] = [];
  const convertedAssets: ParsedCourseFile['convertedAssets'] = {};
  for (const ref of collectAssetRefs(doc)) {
    if (!hasOwn(ctx.out, ref.slice('asset:'.length))) missingAssets.push(ref);
    else if (!(await prepareAssetImage(ctx.out, ref, convertedAssets, convert))) unsupportedAssets.push(ref);
  }

  return {
    doc,
    manifest: { format: FORMAT_NAME, version: 1, assets: ctx.assetInfo },
    files: ctx.out,
    unknownKeys: [],
    skippedLessons: [],
    missingAssets,
    unsupportedAssets,
    convertedAssets,
    videoHosts: [],
    counts: {
      modules: doc.modules.length,
      lessons: doc.modules.reduce((n, m) => n + m.lessons.length, 0),
      assets: Object.keys(ctx.out).length,
    },
    cartridge: { warnings: warn.list(), version },
  };
}
