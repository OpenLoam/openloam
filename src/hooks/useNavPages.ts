import { BUILTIN_NAV_PAGES } from '@/lib/navPages';
import type { NavPage } from '@/lib/navigation';

/**
 * The built-in pages that menu items of type `page` can point to, for both the menu editor and Navbar.
 * Own pages (block pages) are not here, so that visitors do not fetch a list of them: their menu items have
 * the target `block:<slug>`, which gives the address by itself (`blockPageTarget` in src/lib/navigation.ts).
 */
export function useNavPages(): readonly NavPage[] {
  return BUILTIN_NAV_PAGES;
}
