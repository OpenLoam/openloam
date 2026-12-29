import { useEffect } from 'react';
import { darkSurfaceVars, tokensToCssVars } from '@/lib/designTokens';
import { useDesignTokens } from '@/hooks/useDesignTokens';
import { loadFont } from '@/lib/fonts';

const STYLE_ID = 'dynamic-theme-vars';
const CACHE_KEY = 'design_tokens_cache';

/**
 * Reads design tokens from admin_settings and applies them as CSS variables.
 *
 * - The data is fetched via the shared `useDesignTokens` hook (staleTime Infinity,
 *   one query for the whole app — keeps egress down).
 * - Caches the finished variables in localStorage so the FOUC script in index.html
 *   can apply them synchronously on the next page load.
 */
export function ThemeInjector() {
  const { tokens, isLoaded } = useDesignTokens();

  useEffect(() => {
    if (!isLoaded) return;

    const vars = tokensToCssVars(tokens);
    const dark = darkSurfaceVars(tokens);

    // Load the chosen fonts (fire-and-forget; font-display: swap handles the switch).
    loadFont(tokens.typography.headingFont);
    loadFont(tokens.typography.bodyFont);

    // Inject the style tag.
    let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
    const lines = (set: Record<string, string>) => Object.entries(set).map(([k, v]) => `  ${k}: ${v};`).join('\n');
    // The dark overrides come after and apply wherever data-surface="dark" is set (SurfaceScope, previews).
    const css = `:root {\n${lines(vars)}\n  font-size: var(--base-font-size, 16px);\n}`
      + (Object.keys(dark).length ? `\n[data-surface="dark"] {\n${lines(dark)}\n}` : '');
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      document.head.appendChild(el);
    }
    el.textContent = css;

    // Clear inline variables the FOUC script set on <html> — otherwise the
    // old cache (inline) wins over fresh data (style tag with :root specificity).
    const root = document.documentElement;
    // All custom properties, since an old cache can hold dark ones that the theme no longer has.
    Array.from(root.style).filter((k) => k.startsWith('--')).forEach((k) => root.style.removeProperty(k));
    root.style.removeProperty('font-size');

    // Update the cache for the next page load.
    try {
      const cache = {
        ...vars,
        'font-size': vars['--base-font-size'] ?? '16px',
        ...(Object.keys(dark).length ? { __dark: dark } : {}),
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
    } catch {
      /* private mode etc. — ignore */
    }
  }, [tokens, isLoaded]);

  return null;
}
