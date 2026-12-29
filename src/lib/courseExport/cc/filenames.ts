/**
 * Readable, safe file names for media files in the package. The extension always comes from the
 * permitted extension in `assets/<sha>.<ext>`, never from the name we clean.
 */
const MAX_BASE = 60;

const TRANSLIT: Record<string, string> = { å: 'a', ä: 'a', ö: 'o', æ: 'ae', ø: 'o', ß: 'ss', œ: 'oe', đ: 'd', ł: 'l', þ: 'th' };

/** Cleans a display name/file name to `[A-Za-z0-9_-]` (without extension), at most 60 characters. Empty ⇒ `fallback`. */
export function safeBaseName(raw: string | null | undefined, ext: string, fallback: string): string {
  let s = String(raw ?? '');
  // Only the last path segment (never directories), and not the query part of a URL.
  s = s.split(/[?#]/)[0].split(/[\\/]/).pop() ?? '';
  try {
    s = decodeURIComponent(s);
  } catch {
    /* keep as is */
  }
  s = s.toLowerCase();
  // Remove its own extension (and any other extension becomes a hyphen below).
  if (ext && s.endsWith(`.${ext.toLowerCase()}`)) s = s.slice(0, -(ext.length + 1));
  s = s.replace(/[åäöæøßœđłþ]/g, (c) => TRANSLIT[c] ?? c).normalize('NFKD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  s = s.slice(0, MAX_BASE).replace(/[-_]+$/g, '');
  return s || fallback;
}

/**
 * Hands out unique file names. `items` = [path in the export (`assets/<sha>.<ext>`), desired name].
 * Collisions (case-insensitive) get a serial number: `kursplan.pdf`, `kursplan-2.pdf`.
 * Returns path → final file name. The same path (same sha) always gets one name.
 */
export function assignFileNames(items: Array<[path: string, wanted: string | null | undefined]>, fallback: string): Map<string, string> {
  const result = new Map<string, string>();
  const taken = new Set<string>();
  for (const [path, wanted] of items) {
    if (result.has(path)) continue;
    const ext = /\.([A-Za-z0-9]{1,8})$/.exec(path)?.[1].toLowerCase() ?? 'bin';
    const base = safeBaseName(wanted, ext, fallback);
    let n = 1;
    let name = `${base}.${ext}`;
    while (taken.has(name)) name = `${base}-${++n}.${ext}`;
    taken.add(name);
    result.set(path, name);
  }
  return result;
}
