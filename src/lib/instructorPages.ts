import { supabase } from '@/integrations/supabase/client';
import type { Json, Tables } from '@/integrations/supabase/types';
import { SLUG_RE } from '@/lib/blocks/paths';
import { instructorRoot, MEDIA_UPLOAD_OPTIONS } from '@/lib/mediaFolders';
import { collectPaths } from '@/lib/mediaStorage';
import { prepareImage } from '@/lib/prepareImage';

/**
 * Public instructor pages. Visitors read them only through the functions `get_instructor_page(s)` and
 * `get_course_instructor_pages`, which return pages that the instructor has turned on. The table
 * `instructor_pages` is read and written by its owner only (admins read it, to be able to take a page down).
 *
 * Vercel deploys before the manual migration: a missing function or table counts as "no pages".
 */
export type InstructorPageRow = Tables<'instructor_pages'>;

/** What a visitor sees. */
export type InstructorProfile = {
  slug: string;
  display_name: string;
  /** The text the instructor wrote first, in `language`. Read it with `instructorText`. */
  bio: string;
  language: string;
  /** The text in other languages. Missing before migration 20261229130000. */
  bio_translations?: Json;
  photo_path: string | null;
  website_url: string | null;
  social_links: string[];
};
export type InstructorCard = Pick<InstructorProfile, 'slug' | 'display_name' | 'bio' | 'language' | 'bio_translations' | 'photo_path'>;
export type InstructorPageData = InstructorProfile & { course_ids: string[] };
export type InstructorName = Pick<InstructorProfile, 'slug' | 'display_name'>;

/** The same limits as the CHECK constraints in migration 20261227150000. */
export const MAX_INSTRUCTOR_NAME = 100;
export const MAX_INSTRUCTOR_BIO = 2000;
export const MAX_INSTRUCTOR_SLUG = 80;
export const MAX_SOCIAL_LINKS = 5;
const MAX_LINK_LENGTH = 300;

export const INSTRUCTOR_PAGES_KEY = ['instructor-pages'] as const;
export const COURSE_INSTRUCTORS_KEY = ['course-instructor-pages'] as const;
/** The signed-in person's own row, and all rows (admin). */
export const OWN_INSTRUCTOR_PAGE_KEY = ['own-instructor-page'] as const;
export const ALL_INSTRUCTOR_PAGES_KEY = ['admin-instructor-pages'] as const;

type DbError = { code?: string } | null | undefined;
/** The migration has not been run: no such function (PGRST202) or table (PGRST205, 42P01). */
export const isMissingInstructorPages = (e: DbError) => ['PGRST202', 'PGRST205', '42883', '42P01'].includes(e?.code ?? '');

function rowsOrNone<T>({ data, error }: { data: T[] | null; error: DbError }): T[] {
  if (error && !isMissingInstructorPages(error)) throw error;
  return data ?? [];
}

/** All pages that are turned on. */
export async function fetchInstructorPages(): Promise<InstructorCard[]> {
  return rowsOrNone(await supabase.rpc('get_instructor_pages'));
}

/** One page, or null when it does not exist or is not turned on: the two cannot be told apart. */
export async function fetchInstructorPage(slug: string): Promise<InstructorPageData | null> {
  if (!SLUG_RE.test(slug)) return null;
  return rowsOrNone(await supabase.rpc('get_instructor_page', { p_slug: slug }))[0] ?? null;
}

/** The instructors of a published course who have turned on their page. */
export async function fetchCourseInstructors(courseId: string): Promise<InstructorName[]> {
  return rowsOrNone(await supabase.rpc('get_course_instructor_pages', { p_course: courseId }));
}

// ── The text in more than one language ──────────────────────────────────────

type InstructorTexts = Pick<InstructorProfile, 'bio' | 'language' | 'bio_translations'>;

/** Every text by language, the first one included. Without empty ones, and without anything that is not text. */
export function instructorTexts({ bio, language, bio_translations: others }: InstructorTexts): Record<string, string> {
  const all = [...(others && typeof others === 'object' && !Array.isArray(others) ? Object.entries(others) : []), [language, bio] as const];
  return Object.fromEntries(all.filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''));
}

/** The text a visitor sees, and its language: their own if there is one, otherwise the one that was written first. */
export function instructorText(page: InstructorTexts, language: string): { text: string; lang: string } {
  const own = instructorTexts(page)[language];
  return own ? { text: own.trim(), lang: language } : { text: page.bio.trim(), lang: page.language };
}

/** The columns to save for the texts in the form. `first` stays the first language as long as it has a text. */
export function instructorTextColumns(texts: Readonly<Record<string, string>>, first: string) {
  const written = Object.entries(texts).map(([lang, text]) => [lang, text.trim()] as const).filter(([, text]) => text);
  const language = written.some(([lang]) => lang === first) ? first : written[0]?.[0] ?? first;
  return {
    language,
    bio: written.find(([lang]) => lang === language)?.[1] ?? '',
    bio_translations: Object.fromEntries(written.filter(([lang]) => lang !== language)) as Record<string, string>,
  };
}

// ── Links ───────────────────────────────────────────────────────────────────

/** The same rule as `are_web_links` in the database. */
const WEB_LINK = /^https?:\/\/[a-z0-9.-]+(:[0-9]{1,5})?([/?#][^\s<>"]*)?$/i;

function parseUrl(raw: string): URL | null {
  try { return new URL(raw); } catch { return null; }
}

/** A saved address that is safe to link to, otherwise null. */
export function safeWebUrl(raw: string | null | undefined): string | null {
  return raw && raw.length <= MAX_LINK_LENGTH && WEB_LINK.test(raw) && parseUrl(raw) ? raw : null;
}

/** What someone typed (`example.com/me`) as a web address, or null if it cannot be one. */
export function normalizeWebUrl(input: string): string | null {
  const text = input.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (hasScheme && !/^https?:/i.test(text)) return null;
  const url = parseUrl(hasScheme ? text : `https://${text}`);
  if (!url || url.username || url.password || !url.hostname.includes('.')) return null;
  return safeWebUrl(url.href);
}

const KNOWN_SITES: Readonly<Record<string, string>> = {
  'linkedin.com': 'LinkedIn', 'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'youtube.com': 'YouTube',
  'x.com': 'X', 'twitter.com': 'X', 'tiktok.com': 'TikTok', 'threads.net': 'Threads', 'threads.com': 'Threads',
  'bsky.app': 'Bluesky', 'github.com': 'GitHub', 'vimeo.com': 'Vimeo',
};

/** The site's name for well-known sites, otherwise the host, so that the visitor sees where a link goes. */
export function linkLabel(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, '');
  return Object.prototype.hasOwnProperty.call(KNOWN_SITES, host) ? KNOWN_SITES[host] : host;
}

// ── Photo ───────────────────────────────────────────────────────────────────

const PHOTO_FILE = /\/photo-[0-9]+\.[a-z]+$/;
/** The same folder as in the CHECK on `photo_path`, and in supabase/functions/delete-account. */
export const instructorPhotoFolder = (userId: string) => `${instructorRoot(userId)}/profile`;

export function instructorPhotoUrl(path: string | null): string | null {
  return path ? supabase.storage.from('media').getPublicUrl(path).data.publicUrl : null;
}

/** Uploads the photo without metadata, in the instructor's own folder in the media library. Gives its path. */
export async function uploadInstructorPhoto(userId: string, file: File): Promise<string> {
  const image = await prepareImage(file);
  const ext = image.name.split('.').pop()!.toLowerCase();
  const path = `${instructorPhotoFolder(userId)}/photo-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('media').upload(path, image, MEDIA_UPLOAD_OPTIONS);
  if (error) throw error;
  return path;
}

async function deletePhotos(userId: string, keep: string | null): Promise<void> {
  const old = (await collectPaths(instructorPhotoFolder(userId))).filter((p) => PHOTO_FILE.test(p) && p !== keep);
  if (old.length === 0) return;
  const { data, error } = await supabase.storage.from('media').remove(old);
  if (error) throw error;
  // Files that may not be removed are left out of the answer, without an error.
  if ((data ?? []).length < old.length) throw new Error('not_removed');
}

/**
 * Removes the instructor's page photos, except `keep`. Other files in the folder are left alone. Never
 * throws: a file that is left behind must not make a save look failed.
 */
export async function removeInstructorPhotos(userId: string, keep: string | null = null): Promise<void> {
  try {
    await deletePhotos(userId, keep);
  } catch (error) {
    console.warn('Instructor photos could not be removed:', error);
  }
}

/**
 * Deletes the signed-in person's own page and its photo, also when they no longer are an instructor. Throws
 * unless both are gone. The photo first: without the row there is no way left to try again.
 */
export async function deleteOwnInstructorPage(userId: string): Promise<void> {
  await deletePhotos(userId, null);
  const { data, error } = await supabase.from('instructor_pages').delete().eq('user_id', userId).select('user_id');
  if (error) throw error;
  if (!data?.length) throw new Error('not_deleted'); // RLS leaves out rows without an error
}

/** Everything that shows or lists instructor pages: refetch it after a change. */
export const INSTRUCTOR_PAGE_KEYS = [OWN_INSTRUCTOR_PAGE_KEY, ALL_INSTRUCTOR_PAGES_KEY, INSTRUCTOR_PAGES_KEY, COURSE_INSTRUCTORS_KEY] as const;
