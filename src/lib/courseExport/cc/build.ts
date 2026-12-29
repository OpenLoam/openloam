import { strToU8, zipSync, type Zippable } from 'fflate';
import { ASSET_REF_REGEX } from '../assets';
import { renderLessonHtml } from '../sanitize';
import type { CourseDoc, LessonDocV1 } from '../schema';
import {
  CC_ASSETS_DIR, CC_LINKS_DIR, CC_MANIFEST_FILE, CC_PAGES_DIR, CC_PROFILES, CC_QUIZ_DIR, CC_README_FILE,
  CC_SCHEMA, DEFAULT_CC_VERSION, type CcProfile, type CcVersion,
} from './constants';
import { addLinksAfterIframes } from './embedLinks';
import { assignFileNames } from './filenames';
import { CC_LABELS, ccLang, fill, type CcLabels } from './labels';
import { buildQtiAssessment, buildWebLink } from './qti';
import { buildReadme } from './readme';
import { XML_DECLARATION, escapeXml, safeHttpUrl } from './xml';

export type CartridgeInput = {
  doc: CourseDoc;
  /** Media files, key `assets/<sha>.<ext>` (as in `.kurs.zip`). */
  assets: Record<string, Uint8Array>;
  /** Original file names (from the URL) per `assets/<sha>.<ext>`; the attachments' own name takes precedence. */
  names?: Record<string, string>;
  /** Media that could not be packed (mentioned in README.html). */
  keptAsLinks?: string[];
  /** Common Cartridge version; default 1.1 (Moodle and Canvas). */
  version?: CcVersion;
};

export type CartridgePackage = {
  /** Text files (manifest, pages, links, QTI, README), key = path in the package. */
  text: Record<string, string>;
  /** Binary files, key = path in the package. */
  binary: Record<string, Uint8Array>;
};

type Resource = { id: string; type: string; href?: string; files: string[]; deps: string[] };
type Item = { id: string; title: string; ref?: string; children: Item[] };

const ASSET_REL = '../assets/';
const assetFileName = (ref: string) => ref.replace(/^(asset:)?assets\//, '');

function paragraphs(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('\n');
}

function linkHtml(url: string | null | undefined, label: string): string {
  const safe = safeHttpUrl(url);
  return safe ? `<p><a href="${escapeXml(safe)}" target="_blank" rel="noopener noreferrer">${escapeXml(label)}</a></p>` : '';
}

function pageHtml(lang: string, title: string, body: string): string {
  return (
    `<!DOCTYPE html>\n<html lang="${escapeXml(lang)}"><head><meta charset="utf-8"/><title>${escapeXml(title)}</title></head>\n` +
    `<body>\n<h1>${escapeXml(title)}</h1>\n${body}\n</body></html>\n`
  );
}

/**
 * Builds the package: the manifest, web pages, links, QTI and README.html. A pure function
 * (no network access); all user content is escaped, and lesson HTML is sanitised
 * with the same display sanitising as the rest of the app (`renderLessonHtml`).
 */
export function buildCartridge({ doc, assets, names = {}, keptAsLinks = [], version = DEFAULT_CC_VERSION }: CartridgeInput): CartridgePackage {
  const profile = CC_PROFILES[version];
  const CC_RESOURCE_TYPE = profile.resourceType;
  const lang = ccLang(doc.language);
  const L: CcLabels = CC_LABELS[lang];
  const text: Record<string, string> = {};
  const binary: Record<string, Uint8Array> = {};
  const resources: Resource[] = [];
  const assetResourceIds = new Map<string, string>(); // file name → resource id
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}_${++seq}`;

  // The attachment's own name takes precedence, then the file name from the URL. The same file (sha) is packed once.
  const attachmentNames = new Map<string, string>();
  for (const m of doc.modules) {
    for (const l of m.lessons) {
      for (const a of l.attachments) {
        if (a.file.startsWith('asset:') && !attachmentNames.has(a.file.replace(/^asset:/, ''))) attachmentNames.set(a.file.replace(/^asset:/, ''), a.name);
      }
    }
  }
  const sortedPaths = Object.keys(assets).sort();
  const fileNames = assignFileNames(
    sortedPaths.map((p) => [p, attachmentNames.get(p) ?? names[p]] as [string, string | undefined]),
    L.fileFallback,
  );
  const finalName = new Map<string, string>(); // `<sha>.<ext>` → final file name
  for (const path of sortedPaths) {
    const name = fileNames.get(path)!;
    finalName.set(assetFileName(path), name);
    const href = `${CC_ASSETS_DIR}/${name}`;
    binary[href] = assets[path];
    const id = nextId('RES_FILE');
    assetResourceIds.set(name, id);
    resources.push({ id, type: CC_RESOURCE_TYPE.webContent, href, files: [href], deps: [] });
  }
  /** Final file name for an `asset:` reference or `<sha>.<ext>`, or null if the file is not in the package. */
  const nameOf = (ref: string): string | null => finalName.get(assetFileName(ref)) ?? null;

  /** Rewrites asset references to relative paths; unknown references are removed. */
  const rewriteAssets = (html: string) =>
    html.replace(ASSET_REF_REGEX, (ref) => {
      const n = nameOf(ref);
      return n ? ASSET_REL + n : '';
    });
  const depsOf = (html: string): string[] => {
    const out = new Set<string>();
    for (const m of html.matchAll(/\.\.\/assets\/([A-Za-z0-9._-]+)/g)) {
      const id = assetResourceIds.get(m[1]);
      if (id) out.add(id);
    }
    return [...out];
  };

  const addPage = (title: string, body: string): string => {
    const id = nextId('RES_PAGE');
    const href = `${CC_PAGES_DIR}/${id}.html`;
    const html = pageHtml(lang, title, body);
    text[href] = html;
    resources.push({ id, type: CC_RESOURCE_TYPE.webContent, href, files: [href], deps: depsOf(html) });
    return id;
  };
  const addWebLink = (title: string, url: string): string => {
    const id = nextId('RES_LINK');
    const href = `${CC_LINKS_DIR}/${id}.xml`;
    text[href] = buildWebLink(profile, title, url);
    resources.push({ id, type: CC_RESOURCE_TYPE.webLink, files: [href], deps: [] });
    return id;
  };
  const addQuiz = (title: string, lesson: LessonDocV1): string => {
    const id = nextId('RES_QUIZ');
    const href = `${CC_QUIZ_DIR}/${id}/assessment.xml`;
    text[href] = buildQtiAssessment(profile, id, title, lesson.quiz?.questions ?? []);
    resources.push({ id, type: CC_RESOURCE_TYPE.assessment, files: [href], deps: [] });
    return id;
  };

  const lessonBody = (l: LessonDocV1): string => {
    const parts: string[] = [];
    const video = safeHttpUrl(l.videoUrl);
    if (video) parts.push(linkHtml(video, `${L.watchVideo}: ${video}`));
    if (l.html) {
      parts.push(addLinksAfterIframes(renderLessonHtml(rewriteAssets(l.html)), { video: L.watchVideoShort, embed: L.openEmbed }));
    }
    else if (l.text) parts.push(paragraphs(rewriteAssets(l.text)));
    if (l.type === 'coaching') {
      parts.push(`<p>${escapeXml(L.coachingNote)}</p>`, linkHtml(l.coachingBookingUrl, L.bookCoaching));
    } else if (l.type === 'webinar') {
      parts.push(`<p>${escapeXml(L.webinarNote)}</p>`, linkHtml(l.webinar?.recordedUrl, `${L.webinarRecording}`));
    } else if (!['text', 'video', 'quiz'].includes(l.type)) {
      parts.push(`<p>${escapeXml(fill(L.unknownType, { type: l.type }))}</p>`);
    }
    if (l.type === 'quiz' && (l.quiz?.questions.length ?? 0) === 0) parts.push(`<p>${escapeXml(L.quizNoQuestions)}</p>`);
    if (l.reflection?.enabled && l.reflection.question) {
      parts.push(`<h2>${escapeXml(L.reflection)}</h2>\n<p>${escapeXml(l.reflection.question)}</p>`);
    }
    const files = l.attachments
      .map((a) => {
        if (a.file.startsWith('asset:')) {
          const name = nameOf(a.file);
          return name ? `<li><a href="${ASSET_REL}${escapeXml(name)}">${escapeXml(a.name)}</a></li>` : '';
        }
        const url = safeHttpUrl(a.file);
        return url ? `<li><a href="${escapeXml(url)}" target="_blank" rel="noopener noreferrer">${escapeXml(a.name)}</a></li>` : '';
      })
      .filter(Boolean);
    if (files.length) parts.push(`<h2>${escapeXml(L.attachments)}</h2>\n<ul>\n${files.join('\n')}\n</ul>`);
    return parts.filter(Boolean).join('\n');
  };

  /** The quiz's other material (text, video, attachments, reflection): is there anything to show? */
  const hasExtraMaterial = (l: LessonDocV1) =>
    !!(l.html || l.text || safeHttpUrl(l.videoUrl) || l.attachments.length || (l.reflection?.enabled && l.reflection.question));

  /** One or two resource ids: the quiz and possibly a material page next to it. */
  const lessonResource = (l: LessonDocV1): string => {
    const video = safeHttpUrl(l.videoUrl);
    const hasQuestions = l.type === 'quiz' && (l.quiz?.questions.length ?? 0) > 0;
    if (hasQuestions) return addQuiz(l.title, l);
    // A pure video lesson (link only) becomes a web link instead of a page.
    if (l.type === 'video' && video && !l.html && !l.text && !l.reflection?.enabled && l.attachments.length === 0) {
      return addWebLink(l.title, video);
    }
    return addPage(l.title, lessonBody(l));
  };

  // Course overview (description, cover, trailer).
  const overview: string[] = [];
  const cover = doc.coverImage?.startsWith('asset:') ? nameOf(doc.coverImage) : null;
  if (cover) overview.push(`<p><img src="${ASSET_REL}${escapeXml(cover)}" alt=""/></p>`);
  if (doc.description) overview.push(paragraphs(doc.description));
  overview.push(linkHtml(doc.trailerUrl, L.trailer));

  const rootChildren: Item[] = [];
  const overviewId = addPage(doc.title, overview.filter(Boolean).join('\n'));
  rootChildren.push({ id: nextId('ITEM'), title: L.overview, ref: overviewId, children: [] });

  let lessonCount = 0;
  let quizCount = 0;
  for (const m of doc.modules) {
    const children: Item[] = m.lessons.flatMap((l): Item[] => {
      lessonCount++;
      const refId = lessonResource(l);
      const isQuiz = refId.startsWith('RES_QUIZ');
      if (isQuiz) quizCount++;
      const items: Item[] = [{ id: nextId('ITEM'), title: l.title, ref: refId, children: [] }];
      // The quiz's text, video, attachments and reflection question get a page of their own next to the quiz.
      if (isQuiz && hasExtraMaterial(l)) {
        const materialTitle = `${l.title} – ${L.material}`;
        items.push({ id: nextId('ITEM'), title: materialTitle, ref: addPage(materialTitle, lessonBody(l)), children: [] });
      }
      return items;
    });
    rootChildren.push({ id: nextId('ITEM'), title: m.title, children });
  }

  const readmeId = nextId('RES_README');
  text[CC_README_FILE] = buildReadme({
    doc,
    lang,
    version,
    keptAsLinks,
    stats: {
      modules: doc.modules.length,
      lessons: lessonCount,
      pages: resources.filter((r) => r.type === CC_RESOURCE_TYPE.webContent && r.href?.startsWith(CC_PAGES_DIR)).length,
      quizzes: quizCount,
      files: Object.keys(binary).length,
    },
  });
  resources.push({ id: readmeId, type: CC_RESOURCE_TYPE.webContent, href: CC_README_FILE, files: [CC_README_FILE], deps: [] });

  text[CC_MANIFEST_FILE] = buildManifest(profile, doc, lang, rootChildren, resources);
  return { text, binary };
}

function itemXml(item: Item): string {
  const ref = item.ref ? ` identifierref="${item.ref}"` : '';
  return `<item identifier="${item.id}"${ref}><title>${escapeXml(item.title)}</title>${item.children.map(itemXml).join('')}</item>`;
}

function resourceXml(r: Resource): string {
  const href = r.href ? ` href="${escapeXml(r.href)}"` : '';
  const files = r.files.map((f) => `<file href="${escapeXml(f)}"/>`).join('');
  const deps = r.deps.map((d) => `<dependency identifierref="${d}"/>`).join('');
  return `<resource identifier="${r.id}" type="${r.type}"${href}>${files}${deps}</resource>`;
}

function buildManifest(profile: CcProfile, doc: CourseDoc, lang: string, items: Item[], resources: Resource[]): string {
  const description = doc.description
    ? `<lomimscc:description><lomimscc:string language="${escapeXml(lang)}">${escapeXml(doc.description.slice(0, 1000))}</lomimscc:string></lomimscc:description>`
    : '';
  return (
    XML_DECLARATION +
    `<manifest identifier="CC_MANIFEST" xmlns="${profile.ns.manifest}" xmlns:lomimscc="${profile.ns.lom}" xmlns:xsi="${profile.ns.xsi}" xsi:schemaLocation="${profile.schemaLocation.manifest}">\n` +
    `<metadata><schema>${CC_SCHEMA}</schema><schemaversion>${profile.version}</schemaversion>` +
    `<lomimscc:lom><lomimscc:general><lomimscc:title><lomimscc:string language="${escapeXml(lang)}">${escapeXml(doc.title)}</lomimscc:string></lomimscc:title>` +
    `<lomimscc:language>${escapeXml(lang)}</lomimscc:language>${description}</lomimscc:general></lomimscc:lom></metadata>\n` +
    `<organizations><organization identifier="CC_ORG" structure="rooted-hierarchy">` +
    `<item identifier="CC_ROOT">${items.map(itemXml).join('')}</item></organization></organizations>\n` +
    `<resources>\n${resources.map(resourceXml).join('\n')}\n</resources>\n</manifest>\n`
  );
}

/** Zip: the manifest first, binary files uncompressed (images etc. are already compressed). */
export function packCartridge(pkg: CartridgePackage): Uint8Array {
  const files: Zippable = {};
  files[CC_MANIFEST_FILE] = [strToU8(pkg.text[CC_MANIFEST_FILE]), { level: 6 }];
  for (const [path, content] of Object.entries(pkg.text)) {
    if (path !== CC_MANIFEST_FILE) files[path] = [strToU8(content), { level: 6 }];
  }
  for (const [path, data] of Object.entries(pkg.binary)) files[path] = [data, { level: 0 }];
  return zipSync(files);
}
