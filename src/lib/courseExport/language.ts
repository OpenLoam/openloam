import type { AppLanguage } from '@/lib/languages';
import type { ParsedCourseFile } from './importer';

/** Default language in the dialog: the package's own if the site offers it, otherwise English, otherwise the first. */
export function defaultImportLanguage(parsed: ParsedCourseFile, offered: readonly AppLanguage[]): AppLanguage {
  return [parsed.doc.language, 'en'].find((lang) => offered.includes(lang)) ?? offered[0];
}

/** Returns a copy of the package where the course's language is set to the chosen one. */
export function withCourseLanguage(parsed: ParsedCourseFile, language: AppLanguage): ParsedCourseFile {
  return { ...parsed, doc: { ...parsed.doc, language } };
}
