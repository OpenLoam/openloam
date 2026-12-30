import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useTranslation } from 'react-i18next';
import { siteConfig } from '@/config/site';
import { useHeaderContent } from '@/hooks/useHeaderContent';
import { Button } from '@/components/ui/button';
import { Menu, X, LogOut, Settings, LayoutDashboard, UserCircle, ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { confirmLeave } from '@/lib/leaveGuard';
import { pathWithoutLang, route } from '@/lib/routes';
import { useMenuFit } from '@/hooks/useMenuFit';
import { useTuckedHeroPresent } from '@/hooks/useTuckedHero';
import { useLanguages } from '@/hooks/useLanguages';
import { useNavPages } from '@/hooks/useNavPages';
import { resolveNavigation, sanitizeHrefOr, type ResolvedNavLink } from '@/lib/navigation';
import { headerOnDark } from '@/lib/designTokens';
import { SiteLogo } from '@/components/SiteLogo';

export function Navbar() {
  const { user, canManageCourses, signOut } = useAuth();
  const { language } = useLanguage();
  const { t } = useTranslation('nav');
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Saved or cached. Not ready: the defaults are not shown in the meantime, see the hook.
  const { navigation, enabled: enabledModules, menuPages, settings, design, isReady } = useHeaderContent();
  const { enabled: languages } = useLanguages();
  const navPages = useNavPages();
  const navLinks = useMemo(
    () => !isReady ? [] : resolveNavigation(navigation, { lang: language, pages: navPages, enabled: enabledModules, menuPages, tNav: (k: string) => t(k) }),
    [isReady, navigation, language, navPages, enabledModules, menuPages, t],
  );
  const headerStyle = design.style;
  const headerLayout = design.layout ?? 'standard';
  const linkStyle = design.linkStyle ?? 'plain';
  const ctaLabel = settings.navCtaLabels[language] || t('bookCta');
  const showCta = isReady && settings.navCtaEnabled;

  // Everything that changes the width of the row apart from the window, the logo and the font.
  const { rowRef, fit } = useMenuFit([
    language, headerLayout, linkStyle, !!user, canManageCourses, showCta && ctaLabel, isReady && settings.logoUrl, isReady && settings.siteName, languages.length,
    ...navLinks.map((l) => l.label),
  ].join('|'));
  const compact = fit === 'compact';
  const tight = fit === 'tight';
  const menuOpen = compact && mobileOpen;

  // Transparent mode: see-through over the hero at the top, solid on scroll.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    if (headerStyle !== 'transparent') return;
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [headerStyle]);

  // Where the opened menu starts: lower than usual while a campaign banner shows above the header.
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const measure = () => {
      // The row, not the menu itself, which moves while it fades in. Plus the borders of the header and the menu.
      const row = rowRef.current;
      if (row) panelRef.current?.style.setProperty('--menu-top', `${Math.ceil(row.getBoundingClientRect().bottom) + 1}px`);
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [menuOpen, rowRef]);

  const onDark = headerOnDark(headerStyle);                    // text over dark/coloured background
  // Only over a hero tucked under the header; elsewhere (admin, profile, login) the light text
  // would vanish on the light page background, so the header stays solid there.
  const heroUnder = useTuckedHeroPresent();
  const transparentTop = headerStyle === 'transparent' && heroUnder && !scrolled && !menuOpen;

  // Asked before signing out: afterwards nothing can be saved.
  const handleSignOut = () => confirmLeave(async () => {
    await signOut();
    navigate(route('home', language));
  });

  const navStyle: React.CSSProperties = {
    background: transparentTop ? 'transparent' : 'var(--header-bg)',
    borderBottom: `1px solid ${transparentTop ? 'transparent' : 'var(--header-border)'}`,
    color: 'var(--header-fg)',
  };
  // Link style (Design → Sidhuvud): marks hover and the current page (aria-current).
  const LINK_STYLE_CLASS: Record<typeof linkStyle, string> = {
    plain: 'aria-[current=page]:[color:var(--header-fg)]',
    underline: 'underline-offset-[6px] decoration-2 hover:underline aria-[current=page]:underline aria-[current=page]:[color:var(--header-fg)]',
    pill: 'rounded-full px-3 py-1.5 aria-[current=page]:[color:var(--header-fg)] aria-[current=page]:bg-[color-mix(in_srgb,currentColor_14%,transparent)] hover:bg-[color-mix(in_srgb,currentColor_10%,transparent)]',
  };
  const linkClass =
    `transition-colors whitespace-nowrap ${tight ? 'text-[15px]' : 'text-base'} font-medium [color:var(--header-fg-muted)] hover:[color:var(--header-fg)] ${LINK_STYLE_CLASS[linkStyle]}`;
  const here = pathWithoutLang(pathname);
  const isCurrent = (l: ResolvedNavLink) =>
    !l.external && (pathWithoutLang(l.href) === '/' ? here === '/' : here === pathWithoutLang(l.href) || here.startsWith(`${pathWithoutLang(l.href)}/`));

  // Contact CTA in the menu. Internal path (/…) via Link, external https via <a>, otherwise the contact page in the visitor's language.
  const { href: ctaHref, external: ctaExternal } = sanitizeHrefOr(settings.navCtaHref, route('contact', language));
  const renderCta = (onNavigate?: () => void) => {
    if (!showCta) return null;
    const variant = onDark ? 'secondary' : 'default';
    return ctaExternal ? (
      <Button asChild size="sm" variant={variant}>
        <a href={ctaHref} target="_blank" rel="noopener noreferrer" onClick={onNavigate}>{ctaLabel}</a>
      </Button>
    ) : (
      <Button asChild size="sm" variant={variant}>
        <Link to={ctaHref} onClick={onNavigate}>{ctaLabel}</Link>
      </Button>
    );
  };

  // Menu item: internal path via Link, external https via <a> in a new tab (see sanitizeHref).
  const renderLink = (l: ResolvedNavLink, className: string, onNavigate?: () => void) =>
    l.external ? (
      <a key={l.key} href={l.href} target="_blank" rel="noopener noreferrer" className={className} onClick={onNavigate}>
        {l.label}
      </a>
    ) : (
      <Link key={l.key} to={l.href} className={className} onClick={onNavigate} aria-current={isCurrent(l) ? 'page' : undefined}>
        {l.label}
      </Link>
    );

  const logo = (
    // Empty while pending: it keeps its place, but there is nothing to focus or announce yet.
    <Link to={route('home', language)} className="flex items-center shrink-0" tabIndex={isReady ? undefined : -1} aria-hidden={isReady ? undefined : true}>
      <SiteLogo
        heightClass={tight ? 'h-[50px]' : 'h-[60px]'}
        content={{ logoUrl: isReady ? settings.logoUrl : '', siteName: settings.siteName, isLoaded: isReady }}
      />
    </Link>
  );

  // A menu item with sub-items is only a heading for the submenu: its own link
  // is not repeated as the first sub-item.
  const desktopLinks = (
    <div className={`flex shrink-0 items-center ${linkStyle === 'pill' ? (tight ? 'gap-0' : 'gap-2') : (tight ? 'gap-3.5' : 'gap-6')}`}>
      {navLinks.map((l) =>
        l.children.length === 0 ? renderLink(l, linkClass) : (
          <DropdownMenu key={l.key}>
            <DropdownMenuTrigger
              className={`${linkClass} inline-flex items-center gap-1`}
              aria-current={l.children.some(isCurrent) ? 'page' : undefined}
            >
              {l.label}
              <ChevronDown className="w-4 h-4" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-48">
              {l.children.map((c) => (
                <DropdownMenuItem key={c.key} asChild>
                  {renderLink(c, 'cursor-pointer w-full')}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      )}
      {isReady && canManageCourses && (
        <Link to="/admin" className={`font-medium whitespace-nowrap transition-colors ${tight ? 'text-[15px]' : 'text-base'} [color:var(--header-fg)]`}>
          {t('admin')}
        </Link>
      )}
    </div>
  );

  return (
    <nav
      className={`sticky top-0 z-50 transition-colors ${transparentTop ? '' : 'backdrop-blur-sm'}`}
      style={navStyle}
    >
      <div className="container mx-auto px-4">
        <div ref={rowRef} className={`flex items-center justify-between h-[72px] ${tight ? 'gap-4' : 'gap-6'}`}>
          {/* Layout (Design → Sidhuvud): standard = logo | menu items | buttons,
              linksRight = logo | menu items + buttons, logoCenter = menu items | logo | buttons. */}
          {/* The logo keeps its place among the children in every layout and step: moving it would
              load the image again, and the row would be measured without it. */}
          {!compact && headerLayout === 'logoCenter' && <div className="flex flex-1">{desktopLinks}</div>}
          {logo}
          {!compact && headerLayout === 'standard' && desktopLinks}

          {/* Auth buttons + language switcher */}
          {!compact && <div className={`flex shrink-0 items-center ${tight ? 'gap-1.5' : 'gap-3'} ${headerLayout === 'logoCenter' ? 'flex-1 justify-end' : ''} ${headerLayout === 'linksRight' ? 'ml-auto' : ''}`}>
            {headerLayout === 'linksRight' && <div className={tight ? 'mr-1' : 'mr-3'}>{desktopLinks}</div>}
            {renderCta()}
            <LanguageSwitcher />
            <div className="w-px h-4 opacity-30" style={{ background: 'currentColor' }} />
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-1 px-2" aria-label={t('account')}>
                    <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center text-primary-foreground text-xs font-medium">
                      {user.email?.[0]?.toUpperCase()}
                    </div>
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52 max-w-80">
                  <DropdownMenuLabel className="font-normal text-muted-foreground break-all">{user.email}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate(route('app', language))}>
                    <LayoutDashboard className="w-4 h-4 mr-2" />
                    {t('myCourses')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(route('appProfile', language))}>
                    <UserCircle className="w-4 h-4 mr-2" />
                    {t('myProfile')}
                  </DropdownMenuItem>
                  {canManageCourses && (
                    <DropdownMenuItem onClick={() => navigate('/admin')}>
                      <Settings className="w-4 h-4 mr-2" />
                      {t('admin')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleSignOut} className="text-destructive focus:bg-destructive focus:text-destructive-foreground">
                    <LogOut className="w-4 h-4 mr-2" />
                    {t('logOut')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Button variant="ghost" size="sm" onClick={() => navigate('/login')}>
                  {t('logIn')}
                </Button>
                <Button variant={onDark ? 'secondary' : 'default'} size="sm" onClick={() => navigate('/signup')}>
                  {t('createAccount')}
                </Button>
              </>
            )}
          </div>}

          {/* The menu button: phones, and wherever the row does not fit */}
          {compact && (
            <button
              type="button"
              className="p-2 [color:var(--header-fg)]"
              aria-label={t(menuOpen ? 'closeMenu' : 'openMenu')}
              aria-expanded={menuOpen}
              onClick={() => setMobileOpen(!mobileOpen)}
            >
              {menuOpen ? <X className="w-5 h-5" aria-hidden="true" /> : <Menu className="w-5 h-5" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      {/* The opened menu. The header is sticky, so what does not fit below it could only be reached at the end of
          the page: the links scroll by themselves, and the language and the account are always in view. */}
      {menuOpen && (
        <div ref={panelRef} className="flex flex-col max-h-[calc(100dvh-var(--menu-top,73px))] border-t border-border bg-card animate-fade-in">
          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3">
            {navLinks.map((l) =>
              l.children.length === 0 ? renderLink(l, 'block text-base font-medium py-2', () => setMobileOpen(false)) : (
                <div key={l.key}>
                  <p className="text-base font-medium py-2">{l.label}</p>
                  <div className="pl-4 border-l border-border space-y-1">
                    {l.children.map((c) => renderLink(c, 'block text-base py-1.5', () => setMobileOpen(false)))}
                  </div>
                </div>
              ),
            )}
            {user && (
              <Link to={route('appProfile', language)} className="block text-base font-medium py-2" onClick={() => setMobileOpen(false)}>
                {t('myProfile')}
              </Link>
            )}
            {canManageCourses && (
              <Link to="/admin" className="block text-base font-medium py-2 text-accent" onClick={() => setMobileOpen(false)}>
                {t('admin')}
              </Link>
            )}
            {showCta && (
              <Button asChild className="w-full mt-1">
                {ctaExternal
                  ? <a href={ctaHref} target="_blank" rel="noopener noreferrer" onClick={() => setMobileOpen(false)}>{ctaLabel}</a>
                  : <Link to={ctaHref} onClick={() => setMobileOpen(false)}>{ctaLabel}</Link>}
              </Button>
            )}
          </div>
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
            <LanguageSwitcher showName />
            {user ? (
              <button type="button" onClick={handleSignOut} className="text-base font-medium py-2 text-destructive">
                {t('logOut')}
              </button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => { navigate('/login'); setMobileOpen(false); }}>
                  {t('logIn')}
                </Button>
                <Button size="sm" onClick={() => { navigate('/signup'); setMobileOpen(false); }}>
                  {t('createAccount')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}
