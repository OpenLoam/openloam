import { useEffect, useMemo, useState } from 'react';
import { useMenuPages } from '@/hooks/useMenuPages';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { useModules } from '@/hooks/useModules';
import { useNavigation } from '@/hooks/useNavigation';
import { useSiteName } from '@/hooks/useSiteName';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import {
  HEADER_CACHE_KEY, parseHeaderCache, writeHeaderCache, type HeaderContent, type HeaderSettings,
} from '@/lib/headerCache';
import { ownPageSlugs, type MenuPages, type Navigation } from '@/lib/navigation';
import { readStorage } from '@/lib/siteLock';

/** The longest the header waits, without a cache, for an answer that neither arrives nor fails. */
export const HEADER_WAIT_MS = 5000;

// Per page load, not per component: every page mounts its own Navbar, and a new one must neither start
// the wait over nor hide the default menu again while a failed read is retried.
let waitStartedAt: number | null = null;
let gaveUp = false;
/** Tests only: behaves like a new page load. */
export function resetHeaderWait() { waitStartedAt = null; gaveUp = false; }

/**
 * What Navbar shows, part by part: the fetched value, else the cached one, else the default.
 *
 * `isReady` is false only on a visit without a cache while something is still on its way. The header
 * then keeps its space but shows no logo, menu items or contact button, since they would be the
 * defaults. It always ends: when everything has arrived, failed or is paused (offline), or after
 * `HEADER_WAIT_MS`. An answer that comes later still replaces the defaults.
 */
export function useHeaderContent(): HeaderContent & { isReady: boolean } {
  const nav = useNavigation();
  const modules = useModules();
  const site = useSiteSettings();
  const { siteName } = useSiteName();
  const design = useDesignTokens();
  const [, rerender] = useState(0);

  // The settings report a failed read as "nothing saved" (see readFailed), which must not count as an answer.
  // The theme does so too, but there it does count: ThemeInjector then applies and caches the default
  // colours, and the header's style and layout have to go with them, now and on the next reload.
  const siteFresh = site.isLoaded && !site.readFailed;

  const raw = readStorage(HEADER_CACHE_KEY);
  const cached = useMemo(() => parseHeaderCache(raw), [raw]);

  // Asked for already with the cached menu, so that nothing waits for the menu first when it is unchanged.
  const latest = nav.isLoaded ? nav.navigation : cached.navigation ?? nav.navigation;
  const pages = useMenuPages(ownPageSlugs(latest));
  const menuPages = useMemo<MenuPages>(() => ({ ...cached.menuPages, ...pages.pages }), [cached.menuPages, pages.pages]);
  const pagesKnown = (menu: Navigation) => ownPageSlugs(menu).every((slug) => typeof menuPages[slug] === 'boolean');
  // A menu that has just got another own page waits for the answer about it behind the cached menu.
  const navigation = pagesKnown(latest) || pages.isSettled ? latest : cached.navigation ?? latest;

  const settings: HeaderSettings = {
    siteName,
    logoUrl: site.logoUrl,
    navCtaEnabled: site.navCtaEnabled,
    navCtaLabels: site.navCtaLabels,
    navCtaHref: site.navCtaHref,
  };

  const parts = [
    { known: nav.isLoaded || !!cached.navigation, settled: nav.isSettled },
    { known: pagesKnown(navigation), settled: pages.isSettled },
    { known: modules.isLoaded || !!cached.enabled, settled: modules.isSettled },
    { known: siteFresh || !!cached.settings, settled: site.isSettled },
    { known: design.isLoaded || !!cached.design, settled: design.isSettled },
  ];
  const isReady = gaveUp || parts.every((p) => p.known || p.settled);
  const usesDefaults = isReady && parts.some((p) => !p.known);

  useEffect(() => {
    if (usesDefaults) gaveUp = true;
  }, [usesDefaults]);

  useEffect(() => {
    if (isReady) return;
    waitStartedAt ??= Date.now();
    const timer = setTimeout(() => { gaveUp = true; rerender((n) => n + 1); }, Math.max(0, waitStartedAt + HEADER_WAIT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [isReady]);

  // After every render, since a save in admin also ends up in the queries; it writes only what has changed.
  useEffect(() => {
    writeHeaderCache({
      // Only once it is the menu shown: the cached one stays in use until its pages are known.
      ...(nav.isLoaded && navigation === nav.navigation ? { navigation: nav.navigation } : {}),
      ...(modules.isLoaded ? { enabled: modules.enabled } : {}),
      ...(pages.isLoaded ? { menuPages: pages.pages } : {}),
      ...(siteFresh ? { settings } : {}),
      ...(design.isLoaded ? { design: design.tokens.header } : {}),
    });
  });

  return {
    navigation,
    menuPages,
    enabled: modules.isLoaded ? modules.enabled : cached.enabled ?? modules.enabled,
    settings: siteFresh ? settings : cached.settings ?? settings,
    design: design.isLoaded ? design.tokens.header : cached.design ?? design.tokens.header,
    isReady,
  };
}
