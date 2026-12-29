import type { Language } from '@/contexts/languageContextValue';
import { route } from '@/lib/routes';

/** The contact page with the item's title as `om`, which pre-fills the email's subject. */
export function contactHref(language: Language, itemTitle: string): string {
  return `${route('contact', language)}?om=${encodeURIComponent(itemTitle)}`;
}
