import { route } from '@/lib/routes';
import type { NavPage } from '@/lib/navigation';

/**
 * Built-in pages that can be placed in the menu (menu items of type `page`).
 * Read the list via `useNavPages()`, not directly.
 */
export const BUILTIN_NAV_PAGES: readonly NavPage[] = [
  { id: 'home', labelKey: 'home', path: (lang) => route('home', lang) },
  { id: 'about', labelKey: 'about', path: (lang) => route('about', lang) },
  { id: 'contact', labelKey: 'contact', path: (lang) => route('contact', lang) },
  { id: 'privacy', labelKey: 'privacy', path: (lang) => route('privacy', lang) },
];
