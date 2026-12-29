import type React from 'react';
import type { TFunction } from 'i18next';
import { HEADER_STYLE_IDS, type HeroStyle } from '@/lib/designTokens';

// Labels: admin namespace, design.heroStyles.<v> / design.headerStyles.<v>
export const HERO_STYLES: readonly HeroStyle[] = ['solid', 'gradient', 'image', 'contours', 'horizon'];
export const HEADER_STYLES = HEADER_STYLE_IDS;

/** Builds SegRadio options with translated labels (`<prefix>.<value>`). */
export function translatedOpts<T extends string>(t: TFunction, values: readonly T[], prefix: string) {
  return values.map((v) => {
    const key: string = `${prefix}.${v}`;
    return { v, label: t(key) };
  });
}

export function cssVarsToStyle(vars: Record<string, string>): React.CSSProperties {
  return { ...vars } as React.CSSProperties;
}

/** The site's images in `admin_settings`, edited in SiteImagesSettings. */
export const SITE_IMAGE_KEYS = ['logo_url', 'favicon_url', 'og_image_url'] as const;
