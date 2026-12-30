import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import {
  ALLOWED_EXTENSIONS,
  MEDIA_PATH,
  collectMediaUrls,
  extensionOf,
  mapDocRefs,
  mediaRegex,
  sha256Hex,
} from './assets';
import { buildManifest, rowsToExport } from './mapping';
import type { CourseRow, LessonRow, ModuleRow } from './rows';
import { LIMITS, packZip } from './zip';
import { buildCartridge, packCartridge } from './cc/build';
import { DEFAULT_CC_VERSION, type CcVersion } from './cc/constants';
import type { CourseDoc } from './schema';
import { siteConfig } from '@/config/site';
import { fetchMeetingLink } from '@/lib/meetingLinks';
import { COURSE_COLUMNS } from '@/lib/publicColumns';
import { captionsToJson, fetchTrailerCaptions } from '@/lib/trailerCaptions';

// types.ts is empty (not generated) ⇒ untyped client until it is regenerated.
const db = supabase as unknown as SupabaseClient;

export type ExportProgress = { done: number; total: number };

export type ExportResult = {
  blob: Blob;
  filename: string;
  assetCount: number;
  /** Media that could not be fetched or has a disallowed file type. The links remain unchanged. */
  keptAsLinks: string[];
};

export function mediaPrefix(): string {
  return `${siteConfig.supabase.url}${MEDIA_PATH}`;
}

/** Only public objects in the media bucket on this site's Supabase, without `..`. */
export function isMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    const base = new URL(mediaPrefix());
    return u.origin === base.origin && u.pathname.startsWith(MEDIA_PATH) && !/(^|\/)\.\.?(\/|$)|%2e|%2f|%5c/i.test(u.pathname);
  } catch {
    return false;
  }
}

export async function fetchCourseRows(courseId: string) {
  const { data: course, error } = await db.from('courses').select(COURSE_COLUMNS).eq('id', courseId).single();
  if (error) throw error;
  // Hidden column: only admin and the course's instructor get it, the same people who may export.
  const coachingUrl = (await fetchMeetingLink('course', courseId))?.url ?? '';
  const { data: modules, error: mErr } = await db
    .from('modules')
    .select('*')
    .eq('course_id', courseId)
    .order('position');
  if (mErr) throw mErr;
  const moduleIds = (modules ?? []).map((m: ModuleRow) => m.id);
  let lessons: LessonRow[] = [];
  if (moduleIds.length > 0) {
    const { data, error: lErr } = await db
      .from('lessons')
      .select('*')
      .in('module_id', moduleIds)
      .order('position');
    if (lErr) throw lErr;
    lessons = (data ?? []) as LessonRow[];
  }
  const { captions } = await fetchTrailerCaptions(courseId);
  return { course: { ...(course as object), coaching_cal_url: coachingUrl, trailer_captions: captionsToJson(captions) } as CourseRow, modules: (modules ?? []) as ModuleRow[], lessons };
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export type PreparedExport = {
  course: CourseRow;
  /** The document with media references rewritten to `asset:assets/<sha>.<ext>`. */
  doc: CourseDoc;
  /** Unpacked media files, key `assets/<sha>.<ext>`. */
  assets: Record<string, Uint8Array>;
  manifestAssets: Record<string, { sha256: string; size: number; mime: string }>;
  /** File name from the URL per `assets/<sha>.<ext>` (first occurrence). */
  names: Record<string, string>;
  keptAsLinks: string[];
};

/**
 * Common basis for all export formats: fetches the course, downloads the media bucket's
 * objects (only those, see `isMediaUrl`) and rewrites the references. `fetchFn` can be replaced in tests.
 */
export async function prepareExportFromDoc(
  rawDoc: CourseDoc,
  onProgress?: (p: ExportProgress) => void,
  fetchFn: typeof fetch = fetch,
): Promise<Omit<PreparedExport, 'course'>> {
  const prefix = mediaPrefix();
  const urls = collectMediaUrls(rawDoc, prefix);
  const assets: Record<string, Uint8Array> = {};
  const manifestAssets: Record<string, { sha256: string; size: number; mime: string }> = {};
  const names: Record<string, string> = {};
  const urlToRef = new Map<string, string>();
  const keptAsLinks: string[] = [];
  let done = 0;
  let totalBytes = 0;
  onProgress?.({ done, total: urls.length });

  await mapLimit(urls, 4, async (url) => {
    try {
      const ext = extensionOf(url);
      if (!(ext in ALLOWED_EXTENSIONS)) throw new Error('file type');
      if (!isMediaUrl(url)) throw new Error('not a media URL');
      const res = await fetchFn(url, { redirect: 'error', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength > LIMITS.maxFileBytes) throw new Error('too large');
      totalBytes += data.byteLength;
      if (totalBytes > LIMITS.maxTotalUnpackedBytes) throw new Error('export too large');
      const sha = await sha256Hex(data);
      const path = `assets/${sha}.${ext}`;
      assets[path] = data;
      manifestAssets[path] = { sha256: sha, size: data.byteLength, mime: ALLOWED_EXTENSIONS[ext] };
      names[path] ??= decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
      urlToRef.set(url, `asset:${path}`);
    } catch {
      keptAsLinks.push(url);
    } finally {
      onProgress?.({ done: ++done, total: urls.length });
    }
  });

  const doc = mapDocRefs(rawDoc, (hit) => urlToRef.get(hit) ?? hit, mediaRegex(prefix));
  return { doc, assets, manifestAssets, names, keptAsLinks };
}

export async function prepareExport(
  courseId: string,
  onProgress?: (p: ExportProgress) => void,
): Promise<PreparedExport> {
  const { course, modules, lessons } = await fetchCourseRows(courseId);
  const prepared = await prepareExportFromDoc(rowsToExport(course, modules, lessons), onProgress);
  return { course, ...prepared };
}

export async function exportCourse(
  courseId: string,
  onProgress?: (p: ExportProgress) => void,
): Promise<ExportResult> {
  const { course, doc, assets, manifestAssets, keptAsLinks } = await prepareExport(courseId, onProgress);
  const manifest = buildManifest(manifestAssets, {
    site: typeof window !== 'undefined' ? window.location.origin : undefined,
  });
  const zip = packZip({ 'manifest.json': manifest, 'course.json': doc }, assets);
  return {
    blob: new Blob([zip as unknown as BlobPart], { type: 'application/zip' }),
    filename: `${course.slug}.kurs.zip`,
    assetCount: Object.keys(assets).length,
    keptAsLinks,
  };
}

/** Exports the course as IMS Common Cartridge (`.imscc`), version 1.1 (default, Moodle + Canvas) or 1.3. */
export async function exportCommonCartridge(
  courseId: string,
  version: CcVersion = DEFAULT_CC_VERSION,
  onProgress?: (p: ExportProgress) => void,
): Promise<ExportResult> {
  const { course, doc, assets, names, keptAsLinks } = await prepareExport(courseId, onProgress);
  const zip = packCartridge(buildCartridge({ doc, assets, names, keptAsLinks, version }));
  return {
    blob: new Blob([zip as unknown as BlobPart], { type: 'application/zip' }),
    filename: `${course.slug}.imscc`,
    assetCount: Object.keys(assets).length,
    keptAsLinks,
  };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
