import { route } from '@/lib/routes';
import type { AppLanguage } from '@/lib/languages';

/** Public URL of a course page in the given language, e.g. https://example.com/sv/courses/seo-basics. */
export function coursePageUrl(origin: string, slug: string, language: AppLanguage): string {
  return `${origin}${route('courses', language, slug)}`;
}
