import { useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { cachedMotion, cacheMotion, observeSections } from '@/lib/motion';
import { isLightArea } from '@/lib/surface';

/**
 * Sets the theme's level of motion as `data-motion` on <html> and follows the sections, on the public pages only:
 * admin and the participants' own pages stay still. No level ⇒ no attribute and no observer, as before.
 */
export function MotionScope() {
  const { pathname } = useLocation();
  const { tokens, isLoaded } = useDesignTokens();
  const level = isLoaded ? tokens.motion : cachedMotion();
  const active = isLightArea(pathname) ? undefined : level;
  const on = active !== undefined;

  useLayoutEffect(() => {
    if (isLoaded) cacheMotion(tokens.motion);
  }, [isLoaded, tokens.motion]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (active) root.setAttribute('data-motion', active);
    else root.removeAttribute('data-motion');
    return () => root.removeAttribute('data-motion');
  }, [active]);

  useLayoutEffect(() => (on ? observeSections(document.body) : undefined), [on]);

  return null;
}
