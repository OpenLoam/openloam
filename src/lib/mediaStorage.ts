import { supabase } from '@/integrations/supabase/client';
import { FOLDER_PLACEHOLDER, joinPath, placeholderPath } from '@/lib/mediaFolders';

const BUCKET = 'media';
const PAGE = 1000;
/** Folders are at most `instructors/<id>` + 3 levels, plus a margin; stops a runaway walk. */
const MAX_WALK_DEPTH = 8;

export interface MediaEntry {
  name: string;
  isFolder: boolean;
}

export async function listFolder(path: string): Promise<MediaEntry[]> {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .list(path, { limit: PAGE, sortBy: { column: 'created_at', order: 'desc' } });
  if (error) throw error;
  return (data ?? [])
    .filter((e) => e.name !== FOLDER_PLACEHOLDER)
    // Storage returns folders (prefixes) without an id
    .map((e) => ({ name: e.name, isFolder: e.id === null }));
}

/** Creates the placeholder that keeps an empty folder alive. Fails if it already exists. */
export async function createPlaceholder(folder: string): Promise<void> {
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(placeholderPath(folder), new Blob([''], { type: 'text/plain' }), { contentType: 'text/plain' });
  if (error) throw error;
}

/** Every object path below `folder` (placeholders included), recursively; pages through large folders. */
export async function collectPaths(folder: string, depth = 0): Promise<string[]> {
  if (depth > MAX_WALK_DEPTH) return [];
  const paths: string[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(BUCKET).list(folder, { limit: PAGE, offset });
    if (error) throw error;
    const page = data ?? [];
    for (const entry of page) {
      const full = joinPath(folder, entry.name);
      if (entry.id === null) paths.push(...(await collectPaths(full, depth + 1)));
      else paths.push(full);
    }
    if (page.length < PAGE) break;
  }
  return paths;
}

/** Number of real files (not placeholders) below `folder`. */
export async function countFiles(folder: string): Promise<number> {
  const paths = await collectPaths(folder);
  return paths.filter((p) => !p.endsWith(`/${FOLDER_PLACEHOLDER}`)).length;
}

/** Removes a folder and everything below it. */
export async function removeFolder(folder: string): Promise<void> {
  const paths = await collectPaths(folder);
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw error;
  }
}
