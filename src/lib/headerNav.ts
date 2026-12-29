import type { DesignTokens } from '@/lib/designTokens';
import { sameJson } from '@/lib/undoHistory';

/**
 * The header's layout and link style (`header.layout`, `header.linkStyle`) are edited in
 * Design → Meny, the rest of the theme in Design → Tema. Both tabs write to the same
 * row (`design_tokens`), so each tab may only touch its own fields: these
 * helpers merge exactly the two fields and leave everything else untouched.
 */

/** Takes `layout`/`linkStyle` from `source` and everything else from `base`. */
export function mergeHeaderNav(base: DesignTokens, source: DesignTokens): DesignTokens {
  const { layout, linkStyle } = source.header;
  const header: DesignTokens['header'] = { style: base.header.style };
  if (layout) header.layout = layout;
  if (linkStyle) header.linkStyle = linkStyle;
  return { ...base, header };
}

/** Sets only layout/link style on `base`; `preset` and the rest are kept. */
export function withHeaderNav(
  base: DesignTokens,
  nav: Pick<DesignTokens['header'], 'layout' | 'linkStyle'>,
): DesignTokens {
  return mergeHeaderNav(base, { ...base, header: { ...base.header, ...nav } });
}

/**
 * Takes fresh data into the Tema form. Without unsaved changes (form equal to saved)
 * the whole theme is replaced, so that e.g. a changed hero or a setup guide shows. With unsaved
 * changes only the header's layout/link style is taken in, so that nothing that has been typed is overwritten.
 */
export function reconcileFreshTokens(
  form: DesignTokens,
  saved: DesignTokens,
  fresh: DesignTokens,
): { form: DesignTokens; saved: DesignTokens } {
  if (sameJson(form, saved)) return { form: fresh, saved: fresh };
  return { form: mergeHeaderNav(form, fresh), saved: mergeHeaderNav(saved, fresh) };
}
