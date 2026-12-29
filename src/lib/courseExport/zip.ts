import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { isSafeZipPath } from './assets';

export const LIMITS = {
  maxZipBytes: 500 * 1024 * 1024,
  maxFileBytes: 100 * 1024 * 1024,
  maxJsonBytes: 20 * 1024 * 1024,
  maxTotalUnpackedBytes: 600 * 1024 * 1024,
  maxEntries: 2000,
};

export type ZipErrorCode = 'too_large' | 'not_zip' | 'unsafe_path' | 'too_many_files' | 'file_too_large';

export class ZipError extends Error {
  constructor(public code: ZipErrorCode, public detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export function packZip(json: Record<string, unknown>, assets: Record<string, Uint8Array>): Uint8Array {
  const files: Zippable = {};
  for (const [name, data] of Object.entries(json)) {
    files[name] = [strToU8(JSON.stringify(data, null, 2)), { level: 6 }];
  }
  // Images, PDF and office files are already compressed.
  for (const [path, data] of Object.entries(assets)) files[path] = [data, { level: 0 }];
  return zipSync(files);
}

/**
 * Unpacks with checks *before* unpacking: paths, count, size per
 * file and in total (protection against zip bombs and `../` paths).
 */
export function unpackZip(data: Uint8Array): Record<string, Uint8Array> {
  return unpackChecked(data, isSafeZipPath);
}

/**
 * Paths in a Common Cartridge package: free folders and file names, but
 * never `..`, absolute paths, backslash, control characters or drive letter.
 * Which files are then *used* is decided by the import (the assets.ts list for media).
 */
export function isSafeCartridgePath(path: string): boolean {
  if (path.length === 0 || path.length > 500) return false;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c < 0x20 || c === 0x7f || c === 0x5c) return false; // control characters, backslash
  }
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** Like `unpackZip` but with Common Cartridge rules for paths. */
export function unpackCartridgeZip(data: Uint8Array): Record<string, Uint8Array> {
  return unpackChecked(data, isSafeCartridgePath);
}

/** The file names in a zip without unpacking anything (to recognise the format). */
export function listZipNames(data: Uint8Array): string[] {
  if (data.byteLength > LIMITS.maxZipBytes) throw new ZipError('too_large');
  const names: string[] = [];
  try {
    unzipSync(data, {
      filter(file) {
        if (names.length >= LIMITS.maxEntries * 2) throw new ZipError('too_many_files');
        names.push(file.name);
        return false;
      },
    });
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('not_zip');
  }
  return names;
}

const TEXT_LIKE = /\.(json|xml|html?|xhtml|xsd)$/i;

function unpackChecked(data: Uint8Array, isSafe: (path: string) => boolean): Record<string, Uint8Array> {
  if (data.byteLength > LIMITS.maxZipBytes) throw new ZipError('too_large');
  let entries = 0;
  const seen = new Set<string>();
  let total = 0;
  try {
    return unzipSync(data, {
      filter(file) {
        if (file.name.endsWith('/')) return false; // folders
        // Junk that macOS puts in repacked zips.
        if (file.name.startsWith('__MACOSX/') || file.name.split('/').pop() === '.DS_Store') return false;
        if (++entries > LIMITS.maxEntries) throw new ZipError('too_many_files');
        if (!isSafe(file.name)) throw new ZipError('unsafe_path', file.name);
        if (seen.has(file.name)) throw new ZipError('unsafe_path', `[duplicate]: ${file.name}`);
        seen.add(file.name);
        // fflate reads stored (uncompressed) entries by `size`, not `originalSize`,
        // so a lying header could otherwise copy hundreds of MB per entry.
        if (file.compression !== 0 && file.compression !== 8) throw new ZipError('not_zip', '[compression]');
        if (file.compression === 0 && file.size !== file.originalSize) throw new ZipError('not_zip', file.name);
        const bytes = Math.max(file.size, file.originalSize);
        const limit = TEXT_LIKE.test(file.name) ? LIMITS.maxJsonBytes : LIMITS.maxFileBytes;
        if (bytes > limit) throw new ZipError('file_too_large', file.name);
        total += bytes;
        if (total > LIMITS.maxTotalUnpackedBytes) throw new ZipError('too_large');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('not_zip');
  }
}

export function readJson(files: Record<string, Uint8Array>, name: string): unknown {
  const data = files[name];
  if (!data) throw new ZipError('not_zip', `${name} [missing]`);
  try {
    return JSON.parse(strFromU8(data));
  } catch {
    throw new ZipError('not_zip', `${name} [invalidJson]`);
  }
}
