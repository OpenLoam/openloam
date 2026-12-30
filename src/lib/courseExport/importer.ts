import type { SupabaseClient } from '@supabase/supabase-js';
import { ImageMetadataError, stripImageMetadataBytes } from '../stripImageMetadata';
import { MEDIA_UPLOAD_OPTIONS } from '../mediaFolders';
import { isMissingColumn } from '@/lib/campaignPagesAdmin';
import { prepareImageBytes, withExtension, type ImageConverter } from '../prepareImage';
import { supabase } from '@/integrations/supabase/client';
import {
  ALLOWED_EXTENSIONS,
  ASSET_PREFIX,
  ASSET_REF_REGEX,
  collectAssetRefs,
  collectVideoHosts,
  extensionOf,
  mapDocRefs,
  sha256Hex,
} from './assets';
import {
  exportToRows,
  findUnknownLessonTypes,
  withoutUnknownLessonTypes,
  type SkippedLesson,
} from './mapping';
import {
  COURSE_SCHEMAS,
  CURRENT_VERSION,
  MIGRATIONS,
  findUnknownKeys,
  manifestV1,
  type CourseDoc,
  type Manifest,
} from './schema';
import type { CartridgeWarning } from './cc/import';
import { cleanLessonHtml } from './sanitize';
import { LIMITS, ZipError, readJson, unpackZip } from './zip';

// types.ts is empty (not generated) ⇒ untyped client until it is regenerated.
const db = supabase as unknown as SupabaseClient;

export type ImportErrorCode =
  | 'too_large'
  | 'not_zip'
  | 'unsafe_path'
  | 'too_many_files'
  | 'file_too_large'
  | 'bad_manifest'
  | 'bad_course'
  | 'newer_version'
  | 'checksum'
  | 'not_cartridge'
  | 'bad_cartridge'
  | 'bad_image';

export class ImportError extends Error {
  constructor(public code: ImportErrorCode, public detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export type ParsedCourseFile = {
  doc: CourseDoc;
  manifest: Manifest;
  files: Record<string, Uint8Array>;
  /** Keys the file has but this version does not know about (skipped). */
  unknownKeys: string[];
  /** Lessons with an unknown type (skipped if the admin proceeds). */
  skippedLessons: SkippedLesson[];
  /** Asset references that are missing from the zip or have a wrong checksum. */
  missingAssets: string[];
  /** Images the browser cannot decode/convert (e.g. HEIC) and which therefore cannot be stripped; omitted on import. */
  unsupportedAssets: string[];
  /** Images that were re-encoded (converted from AVIF/HEIC/TIFF/BMP or shrunk): file extension and MIME type per path in the zip. */
  convertedAssets: Record<string, { ext: string; mime: string }>;
  videoHosts: string[];
  counts: { modules: number; lessons: number; assets: number };
  /** Only for Common Cartridge import: warnings shown in the import dialog. */
  cartridge?: { warnings: CartridgeWarning[]; version: string };
};

/**
 * Converts (AVIF/HEIC etc.), shrinks and strips an image from the package of metadata already when reading,
 * shared by `.kurs.zip` and Common Cartridge. Writes the new bytes back into
 * `files` and notes re-encoded files in `convertedAssets`. `false` = the format cannot be decoded in
 * the browser and the image should be omitted; a broken image stops the import (`bad_image`).
 */
export async function prepareAssetImage(
  files: Record<string, Uint8Array>,
  ref: string,
  convertedAssets: ParsedCourseFile['convertedAssets'],
  convert?: ImageConverter,
): Promise<boolean> {
  const path = ref.slice(ASSET_PREFIX.length);
  try {
    const prepared = await prepareImageBytes(files[path], path, ALLOWED_EXTENSIONS[extensionOf(path)] ?? '', convert);
    files[path] = prepared.bytes;
    if (prepared.converted) convertedAssets[path] = { ext: extensionOf(prepared.name), mime: prepared.mime };
    return true;
  } catch (e) {
    if (!(e instanceof ImageMetadataError)) throw e;
    if (e.code === 'unsupported') return false;
    throw new ImportError('bad_image', path);
  }
}

/** Reads and validates a course file without writing anything. */
export async function parseCourseFile(file: File | Blob, convert?: ImageConverter): Promise<ParsedCourseFile> {
  if (file.size > LIMITS.maxZipBytes) throw new ImportError('too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());

  let files: Record<string, Uint8Array>;
  let manifestRaw: unknown;
  let courseRaw: unknown;
  try {
    files = unpackZip(bytes);
    manifestRaw = readJson(files, 'manifest.json');
    courseRaw = readJson(files, 'course.json');
  } catch (e) {
    if (e instanceof ZipError) throw new ImportError(e.code, e.detail);
    throw e;
  }

  const m = manifestV1.safeParse(manifestRaw);
  if (!m.success) throw new ImportError('bad_manifest', m.error.issues[0]?.message);
  const manifest = m.data;
  if (manifest.version > CURRENT_VERSION) throw new ImportError('newer_version', String(manifest.version));

  const schema = COURSE_SCHEMAS[manifest.version];
  if (!schema) throw new ImportError('bad_manifest', `version ${manifest.version}`);
  const first = schema.safeParse(courseRaw);
  if (!first.success) {
    const issue = first.error.issues[0];
    throw new ImportError('bad_course', `${issue.path.join('.')}: ${issue.message}`);
  }
  const unknownKeys = findUnknownKeys(courseRaw, first.data);

  // Conversion chain to the current version.
  let current: unknown = first.data;
  for (let v = manifest.version; v < CURRENT_VERSION; v++) {
    const migrate = MIGRATIONS[v];
    if (!migrate) throw new ImportError('bad_manifest', `[noMigration] v${v}`);
    current = migrate(current);
  }
  const final = COURSE_SCHEMAS[CURRENT_VERSION].safeParse(current);
  if (!final.success) {
    const issue = final.error.issues[0];
    throw new ImportError('bad_course', `${issue.path.join('.')}: ${issue.message}`);
  }
  const doc = final.data as CourseDoc;

  // Checksums + missing files.
  const missingAssets: string[] = [];
  const unsupportedAssets: string[] = [];
  const convertedAssets: ParsedCourseFile['convertedAssets'] = {};
  const verified = new Set<string>();
  for (const ref of collectAssetRefs(doc)) {
    const path = ref.slice(ASSET_PREFIX.length);
    const entry = manifest.assets[path];
    const data = files[path];
    if (!entry || !data) {
      missingAssets.push(ref);
      continue;
    }
    if (data.byteLength !== entry.size || (await sha256Hex(data)) !== entry.sha256) {
      throw new ImportError('checksum', path);
    }
    if (await prepareAssetImage(files, ref, convertedAssets, convert)) verified.add(path);
    else unsupportedAssets.push(ref);
  }

  return {
    doc,
    manifest,
    files,
    unknownKeys,
    skippedLessons: findUnknownLessonTypes(doc),
    missingAssets,
    unsupportedAssets,
    convertedAssets,
    videoHosts: collectVideoHosts(doc),
    counts: {
      modules: doc.modules.length,
      lessons: doc.modules.reduce((n, mod) => n + mod.lessons.length, 0),
      assets: verified.size,
    },
  };
}

export function uniqueSlug(base: string, taken: Set<string>): string {
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  taken.add(slug);
  return slug;
}

export async function fetchTakenSlugs(table: 'courses' | 'lessons'): Promise<Set<string>> {
  const taken = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('slug').range(from, from + 999);
    if (error) throw error;
    (data ?? []).forEach((r: { slug: string }) => taken.add(r.slug));
    if (!data || data.length < 1000) break;
  }
  return taken;
}

export type ImportProgress = { step: 'upload' | 'write'; done: number; total: number };

export type ImportResult = {
  courseId: string; title: string; slug: string; skippedLessons: number;
  /** The file had captions, but the site's database can't store them yet. */
  captionsLeftOut: boolean;
};

/** Columns outside the export format that the duplication sets on the new course. */
export type CourseInsertExtras = { source_course_id?: string | null; listed?: boolean };

/** How many times the course row retries with a random suffix when the slug is already taken. */
const SLUG_RETRIES = 3;

function randomSlugSuffix(): string {
  return Math.random().toString(36).slice(2, 6).padEnd(4, '0');
}

/**
 * Writes the course row. An instructor does not see others' unpublished courses (RLS), so
 * `fetchTakenSlugs` can miss a taken slug; the uniqueness error (23505) then gives a new
 * attempt with a random suffix instead of the duplication failing.
 */
async function insertCourseRow(row: Record<string, unknown>): Promise<{ id: string; slug: string; captionsLeftOut: boolean }> {
  const base = row.slug as string;
  let captionsLeftOut = false;
  for (let attempt = 0; ; attempt++) {
    const slug = attempt === 0 ? base : `${base}-${randomSlugSuffix()}`;
    const { data, error } = await db.from('courses').insert({ ...row, slug }).select('id').single();
    if (!error) return { id: data.id as string, slug, captionsLeftOut };
    // The site's database lacks the column: the course is worth more than its captions
    if (row.trailer_captions && isMissingColumn(error)) {
      delete row.trailer_captions;
      captionsLeftOut = true;
      continue;
    }
    const slugTaken = error.code === '23505' && /slug/.test(`${error.message} ${error.details ?? ''}`);
    if (!slugTaken || attempt >= SLUG_RETRIES) throw error;
  }
}

/**
 * Writes a document as a new, unpublished course: unique slugs (course and
 * lessons) against what already exists, then course → modules → lessons. On error
 * the new course is deleted (cascade). Used by both import and duplication.
 * `extras` is set on the course row (source course and catalogue visibility on duplication).
 */
export async function insertCourseDoc(
  doc: CourseDoc,
  onProgress?: (p: ImportProgress) => void,
  extras: CourseInsertExtras = {},
): Promise<{ courseId: string; slug: string; captionsLeftOut: boolean }> {
  const resolved = structuredClone(doc);
  const [courseSlugs, lessonSlugs] = await Promise.all([
    fetchTakenSlugs('courses'),
    fetchTakenSlugs('lessons'),
  ]);
  resolved.slug = uniqueSlug(resolved.slug, courseSlugs);
  for (const mod of resolved.modules) {
    for (const l of mod.lessons) l.slug = uniqueSlug(l.slug, lessonSlugs);
  }

  const rows = exportToRows(resolved);
  // Only sent when there are any, so that an import also works before the column exists
  const { trailer_captions, ...rest } = rows.course;
  const courseRow = trailer_captions ? rows.course : rest;
  const totalWrites = 1 + rows.modules.length;
  let courseId: string | null = null;
  try {
    onProgress?.({ step: 'write', done: 0, total: totalWrites });
    const course = await insertCourseRow({ ...courseRow, ...extras });
    courseId = course.id;
    resolved.slug = course.slug;
    onProgress?.({ step: 'write', done: 1, total: totalWrites });

    for (let i = 0; i < rows.modules.length; i++) {
      const { module, lessons } = rows.modules[i];
      const { data: mod, error: mErr } = await db
        .from('modules')
        .insert({ ...module, course_id: courseId })
        .select('id')
        .single();
      if (mErr) throw mErr;
      if (lessons.length > 0) {
        const { error: lErr } = await db
          .from('lessons')
          .insert(lessons.map((l) => ({ ...l, module_id: mod.id })));
        if (lErr) throw lErr;
      }
      onProgress?.({ step: 'write', done: i + 2, total: totalWrites });
    }
    return { courseId, slug: resolved.slug, captionsLeftOut: course.captionsLeftOut };
  } catch (e) {
    if (courseId) {
      const { error } = await db.from('courses').delete().eq('id', courseId);
      if (error) console.error(`The import failed and the course ${courseId} could not be removed:`, error);
    }
    throw e;
  }
}

/**
 * Writes an always-new, unpublished course. On error the new course is deleted
 * (cascade) and uploaded files are removed as well as possible.
 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((v, i) => v === b[i]);
}

/** Storage folder for one import run; an instructor's run lives inside the own media folder. */
export function importBatchPath(mediaPrefix: string, now: number = Date.now()): string {
  return `${mediaPrefix}imports/${now}`;
}

export async function importCourse(
  parsed: ParsedCourseFile,
  onProgress?: (p: ImportProgress) => void,
  /** Folder prefix for the uploaded files (`mediaUploadPrefix`): empty for admin, the own media folder for an instructor. */
  mediaPrefix = '',
): Promise<ImportResult> {
  const doc = withoutUnknownLessonTypes(parsed.doc);
  const uploaded: string[] = [];

  try {
    // 1. Upload assets that are used (the file name in the zip is governed by the file; integrity is secured by the checksum).
    const refs = collectAssetRefs(doc).filter((r) => !parsed.missingAssets.includes(r) && !parsed.unsupportedAssets.includes(r));
    const batch = importBatchPath(mediaPrefix);
    const refToUrl = new Map<string, string>();
    // Strip images of metadata first (throws ImageMetadataError before the first upload).
    const cleaned = new Map<string, Uint8Array>();
    for (const ref of refs) {
      const path = ref.slice(ASSET_PREFIX.length);
      cleaned.set(ref, stripImageMetadataBytes(parsed.files[path], path, ALLOWED_EXTENSIONS[extensionOf(path)] ?? ''));
    }
    let done = 0;
    const byTarget = new Map<string, { bytes: Uint8Array; url: string }>();
    for (const ref of refs) {
      const path = ref.slice(ASSET_PREFIX.length);
      const converted = parsed.convertedAssets[path];
      const ext = converted?.ext ?? extensionOf(path);
      const bytes = cleaned.get(ref)!;
      const original = path.slice('assets/'.length);
      const name = converted ? withExtension(original, ext) : original;
      // Re-encoding can give x.png and x.jpg the same name: the same content is uploaded once, other content gets a name of its own.
      let target = `${batch}/${name}`;
      for (let n = 2; byTarget.has(target) && !sameBytes(byTarget.get(target)!.bytes, bytes); n++) {
        target = `${batch}/${name.replace(/(\.[^.]+)$/, `-${n}$1`)}`;
      }
      const known = byTarget.get(target);
      if (known) {
        refToUrl.set(ref, known.url);
        onProgress?.({ step: 'upload', done: ++done, total: refs.length });
        continue;
      }
      const { error } = await db.storage
        .from('media')
        .upload(target, bytes, { contentType: converted?.mime ?? ALLOWED_EXTENSIONS[ext], ...MEDIA_UPLOAD_OPTIONS });
      if (error) throw error;
      uploaded.push(target);
      const url = db.storage.from('media').getPublicUrl(target).data.publicUrl;
      byTarget.set(target, { bytes, url });
      refToUrl.set(ref, url);
      onProgress?.({ step: 'upload', done: ++done, total: refs.length });
    }

    // 2. Replace references, sanitise HTML.
    // Re-encoded attachments: name, MIME and size must match the uploaded file.
    const withFixedAttachments: CourseDoc = {
      ...doc,
      modules: doc.modules.map((mod) => ({
        ...mod,
        lessons: mod.lessons.map((l) => ({
          ...l,
          attachments: l.attachments.map((a) => {
            if (!a.file.startsWith(ASSET_PREFIX)) return a;
            const path = a.file.slice(ASSET_PREFIX.length);
            const converted = parsed.convertedAssets[path];
            const bytes = cleaned.get(a.file);
            if (!converted || !bytes) return a;
            return { ...a, name: withExtension(a.name, converted.ext), mime: converted.mime, size: bytes.byteLength };
          }),
        })),
      })),
    };
    const resolved = mapDocRefs(withFixedAttachments, (hit) => refToUrl.get(hit) ?? null, ASSET_REF_REGEX);
    for (const mod of resolved.modules) {
      for (const l of mod.lessons) {
        l.html = cleanLessonHtml(l.html);
        l.text = cleanLessonHtml(l.text);
      }
    }

    // 3. Write the course (unique slugs, roll back the course on error).
    const written = await insertCourseDoc(resolved, onProgress);

    return {
      courseId: written.courseId,
      title: resolved.title,
      slug: written.slug,
      captionsLeftOut: written.captionsLeftOut,
      skippedLessons: parsed.skippedLessons.length,
    };
  } catch (e) {
    // insertCourseDoc cleans up the course itself; here uploaded files are removed.
    if (uploaded.length > 0) {
      const { error } = await db.storage.from('media').remove(uploaded);
      if (error) console.error('Could not remove the uploaded files:', uploaded, error);
    }
    throw e;
  }
}
