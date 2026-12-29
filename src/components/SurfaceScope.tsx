import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { isLightArea } from '@/lib/surface';

/**
 * Sets `data-surface="dark"` on <html> when the theme is dark and the page is not in a light area.
 * On <html>, so that dialogs and menus drawn outside the page get the same surface.
 * Tailwind's `dark:` variant follows the attribute. Before the theme has been fetched, the FOUC
 * script's choice is kept.
 */
export function SurfaceScope() {
  const { pathname } = useLocation();
  const { tokens, isLoaded } = useDesignTokens();
  const light = isLightArea(pathname);
  const dark = tokens.colors.surface === 'dark';

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (light || (isLoaded && !dark)) root.removeAttribute('data-surface');
    else if (isLoaded) root.setAttribute('data-surface', 'dark');
  }, [light, dark, isLoaded]);

  return null;
}
