import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { pathWithoutLang } from '@/lib/routes';

/**
 * Automatically scrolls to the top on every page navigation.
 * Needed because React Router v6 does not restore the scroll position.
 *
 * Also clears stale body styles that Radix UI Dialog/Sheet may leave behind
 * if the user navigates away while a dialog is open (otherwise causes a
 * blank page with overflow:hidden + pointer-events:none on <body>).
 */
export function ScrollToTop() {
  // Another language is the same page: the visitor stays where they were reading.
  const page = pathWithoutLang(useLocation().pathname);

  useEffect(() => {
    window.scrollTo(0, 0);

    // Clear stale Radix dialog/overlay body modifications
    document.body.style.overflow = '';
    document.body.style.pointerEvents = '';
    document.body.removeAttribute('data-scroll-locked');
  }, [page]);

  return null;
}
