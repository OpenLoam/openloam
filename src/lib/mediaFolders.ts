// Folders in the media library. Folders are prefixes in the public `media` bucket; an empty folder is
// kept alive by a placeholder object. Each instructor owns `instructors/<user_id>/` (the id, never the name,
// is in the path). The same rules are enforced by RLS on storage.objects (migration 20261218110000): the
// checks here only give clear errors and hide what the user may not use.

export const INSTRUCTORS_DIR = 'instructors';
export const FOLDER_PLACEHOLDER = '.emptyFolderPlaceholder';
/** Folder levels a user can create below their base (the root for admin, the own folder for an instructor). */
export const MAX_FOLDER_DEPTH = 3;
export const MAX_FOLDER_NAME_LENGTH = 50;

const SEGMENT = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Options for every upload of a file to the media bucket. Browsers may keep the file for a year:
 * that is safe only because each upload gets a path of its own (time stamp or import folder) and
 * `upsert: false` makes the storage refuse a path that is taken, so an address never changes content.
 * Not for the folder placeholder, whose path is reused.
 */
export const MEDIA_UPLOAD_OPTIONS = { cacheControl: '31536000', upsert: false } as const;

export interface MediaViewer {
  isAdmin: boolean;
  userId: string | null;
}

/** Turns what the user typed into a folder name (letters, digits, `-`, `_`), or null if nothing is left. */
export function sanitizeFolderName(raw: string): string | null {
  const name = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // å, ä, ö -> a, a, o
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_FOLDER_NAME_LENGTH);
  return name === '' ? null : name;
}

export function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

export function joinPath(...parts: string[]): string {
  return parts.flatMap(splitPath).join('/');
}

export function parentPath(path: string): string {
  return splitPath(path).slice(0, -1).join('/');
}

/** True for a path made only of safe folder names (no `..`, no empty parts, no control characters). */
export function isSafeFolderPath(path: string): boolean {
  if (path === '') return true;
  if (path.startsWith('/') || path.endsWith('/') || path.includes('//')) return false;
  const parts = path.split('/');
  return parts.every((part, index) => {
    if (SEGMENT.test(part)) return true;
    // the user id is a uuid, which also matches SEGMENT; kept as a named check for clarity
    return index === 1 && parts[0] === INSTRUCTORS_DIR && UUID.test(part);
  });
}

export function instructorRoot(userId: string): string {
  return `${INSTRUCTORS_DIR}/${userId}`;
}

/** The user id when the path is inside `instructors/<uuid>`, otherwise null. */
export function instructorIdOf(path: string): string | null {
  const [first, second] = splitPath(path);
  return first === INSTRUCTORS_DIR && second && UUID.test(second) ? second : null;
}

/**
 * Prefix (with trailing slash, or empty) for uploads that are not made through the library UI, such as
 * lesson attachments and course imports. Admin uploads where they always did; an instructor may only
 * write inside the own folder (RLS).
 */
export function mediaUploadPrefix(viewer: MediaViewer): string {
  if (viewer.isAdmin || !viewer.userId) return '';
  return `${instructorRoot(viewer.userId)}/`;
}

/** Where this user starts, and the highest folder they can open. */
export function baseFolder(viewer: MediaViewer): string {
  if (viewer.isAdmin) return '';
  return viewer.userId ? instructorRoot(viewer.userId) : '';
}

/** Folder levels below the nearest base (an instructor's folder counts as the base inside `instructors/`). */
export function folderDepth(path: string): number {
  const parts = splitPath(path);
  return instructorIdOf(path) ? parts.length - 2 : parts.length;
}

export function canOpenFolder(path: string, viewer: MediaViewer): boolean {
  if (!isSafeFolderPath(path)) return false;
  if (viewer.isAdmin) return true;
  if (!viewer.userId) return false;
  const base = instructorRoot(viewer.userId);
  return path === base || path.startsWith(`${base}/`);
}

export type CreateFolderError = 'invalid_name' | 'not_allowed' | 'too_deep' | 'reserved';

/** Null if `name` can be created inside `parent`, otherwise why not. */
export function createFolderError(
  parent: string,
  name: string | null,
  viewer: MediaViewer,
): CreateFolderError | null {
  if (!name || !SEGMENT.test(name)) return 'invalid_name';
  if (!canOpenFolder(parent, viewer)) return 'not_allowed';
  // `instructors/` and the folders directly below it are created automatically, never by hand
  const parts = splitPath(parent);
  if (parts[0] === INSTRUCTORS_DIR && !instructorIdOf(parent)) return 'not_allowed';
  if (parts.length === 0 && name.toLowerCase() === INSTRUCTORS_DIR) return 'reserved';
  if (folderDepth(parent) + 1 > MAX_FOLDER_DEPTH) return 'too_deep';
  return null;
}

/** Storage path for an upload of `fileName` into `folder` (the name is made safe, as before). */
export function uploadPath(folder: string, fileName: string, now: number = Date.now()): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  return folder ? `${folder}/${now}-${safe}` : `${now}-${safe}`;
}

export function placeholderPath(folder: string): string {
  return `${folder}/${FOLDER_PLACEHOLDER}`;
}

export interface Crumb {
  path: string;
  name: string;
}

/** Breadcrumbs from the viewer's base down to `path` (names are raw; the UI maps ids to display names). */
export function breadcrumbs(path: string, viewer: MediaViewer): Crumb[] {
  const base = baseFolder(viewer);
  const baseParts = splitPath(base);
  const parts = splitPath(path);
  const crumbs: Crumb[] = [{ path: base, name: baseParts[baseParts.length - 1] ?? '' }];
  for (let i = baseParts.length; i < parts.length; i++) {
    crumbs.push({ path: parts.slice(0, i + 1).join('/'), name: parts[i] });
  }
  return crumbs;
}
