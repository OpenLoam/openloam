import { parseCartridgeBytes } from './cc/import';
import { CC_MANIFEST_FILE } from './cc/constants';
import { ImportError, parseCourseFile, type ParsedCourseFile } from './importer';
import { LIMITS, ZipError, listZipNames } from './zip';

/**
 * Accepts both `.kurs.zip` and Common Cartridge (`.imscc`, or a zip with
 * `imsmanifest.xml` in the root). The format is decided by the file names in the zip, without
 * unpacking anything; then the respective reader takes over (with its own checks).
 */
export async function parsePackageFile(file: File | Blob): Promise<ParsedCourseFile> {
  if (file.size > LIMITS.maxZipBytes) throw new ImportError('too_large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let names: string[];
  try {
    names = listZipNames(bytes);
  } catch (e) {
    if (e instanceof ZipError) throw new ImportError(e.code, e.detail);
    throw e;
  }
  const isCourseZip = names.includes('manifest.json') && names.includes('course.json');
  const name = (file as File).name ?? '';
  if (!isCourseZip && (names.includes(CC_MANIFEST_FILE) || /\.imscc$/i.test(name))) {
    return parseCartridgeBytes(bytes, name);
  }
  return parseCourseFile(file);
}
