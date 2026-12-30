import { customPresetIdFromRef } from './customPresets';
import { parseTriple } from './contrast';
import { DEFAULT_TOKENS, darkSurfaceVars, type DesignTokens } from './designTokens';
import { hslToHex } from './theme';

export type DesignPreset = {
  /** Name and description: `design.presetList.<id>` in the admin texts. */
  id: string;
  tokens: DesignTokens;
};

/**
 * Predefined token sets. Presets pre-fill the design form,
 * they are not storage units of their own — "Use" fills the form state, the admin can adjust further.
 */
export const DESIGN_PRESETS: DesignPreset[] = [
  {
    id: 'mint',
    tokens: { ...DEFAULT_TOKENS, preset: 'mint', autoContrast: true },
  },
  {
    id: 'vagen-vid-gryning',
    tokens: {
      v: 1,
      preset: 'vagen-vid-gryning',
      colors: { primary: '#2C4238', accent: '#D9895A' },
      typography: {
        headingFont: 'frank-ruhl-libre',
        bodyFont: 'karla',
        baseSize: 16,
        headingWeight: 700,
        headingTracking: 'tight',
      },
      shape: { radius: 4, shadow: 'soft', buttonStyle: 'square' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'contours' },
      header: { style: 'transparent' },
      autoContrast: true,
    },
  },
  {
    id: 'mylla-och-ljung',
    tokens: {
      v: 1,
      preset: 'mylla-och-ljung',
      colors: { primary: '#5E4C3B', accent: '#7E5D77', background: '#F1ECE2', sectionBg: '#E7DECF' },
      typography: {
        headingFont: 'fraunces',
        bodyFont: 'work-sans',
        baseSize: 16,
        headingWeight: 600,
        headingTracking: 'normal',
      },
      shape: { radius: 8, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'contours' },
      header: { style: 'transparent' },
      autoContrast: true,
    },
  },
  {
    id: 'ljus-luftig',
    tokens: {
      v: 1,
      preset: 'ljus-luftig',
      colors: { primary: '#4A6B57', background: '#F7F4EC', sectionBg: '#F0EADD' },
      typography: {
        headingFont: 'lora',
        bodyFont: 'work-sans',
        baseSize: 17,
        headingWeight: 600,
        headingTracking: 'normal',
      },
      shape: { radius: 16, shadow: 'soft', buttonStyle: 'pill' },
      layout: { sectionSpacing: 'airy', contentWidth: 'normal' },
      hero: { style: 'horizon' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'svavande',
    tokens: {
      v: 1,
      preset: 'svavande',
      colors: { primary: '#5B62B8', accent: '#E29A6C', background: '#F6F7FB', sectionBg: '#EDEFF7' },
      typography: {
        headingFont: 'josefin-sans',
        bodyFont: 'work-sans',
        baseSize: 17,
        headingWeight: 600,
        headingTracking: 'wide',
      },
      shape: { radius: 18, shadow: 'soft', buttonStyle: 'pill' },
      layout: { sectionSpacing: 'airy', contentWidth: 'normal' },
      hero: { style: 'horizon' },
      header: { style: 'transparent' },
      autoContrast: true,
    },
  },
  {
    id: 'zen',
    tokens: {
      v: 1,
      preset: 'zen',
      colors: { primary: '#4F6B61', background: '#F3F1EA', sectionBg: '#E9E6DC' },
      typography: {
        headingFont: 'zen-old-mincho',
        bodyFont: 'zen-kaku-gothic-new',
        baseSize: 17,
        headingWeight: 500,
        headingTracking: 'normal',
      },
      shape: { radius: 10, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'airy', contentWidth: 'narrow' },
      hero: { style: 'horizon' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'stram',
    tokens: {
      v: 1,
      preset: 'stram',
      colors: { primary: '#1C1F1D' },
      typography: {
        headingFont: 'public-sans',
        bodyFont: 'public-sans',
        baseSize: 16,
        headingWeight: 700,
        headingTracking: 'tight',
      },
      shape: { radius: 2, shadow: 'none', buttonStyle: 'square' },
      layout: { sectionSpacing: 'compact', contentWidth: 'wide' },
      hero: { style: 'gradient' },
      header: { style: 'dark' },
      autoContrast: true,
    },
  },
  {
    id: 'tillganglig-kontrast',
    tokens: {
      v: 1,
      preset: 'tillganglig-kontrast',
      colors: { primary: '#0D9C86', accent: '#21BAA3', background: '#F4F2EC' },
      typography: {
        headingFont: 'istok-web',
        bodyFont: 'istok-web',
        baseSize: 16,
        headingWeight: 700,
        headingTracking: 'normal',
      },
      shape: { radius: 12, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'gradient' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'midnight',
    tokens: {
      v: 1,
      preset: 'midnight',
      colors: { primary: '#1B2A4E', accent: '#C9821C', background: '#F2F3F7', sectionBg: '#E4E7F0' },
      typography: {
        headingFont: 'raleway',
        bodyFont: 'public-sans',
        baseSize: 16,
        headingWeight: 700,
        headingTracking: 'normal',
      },
      shape: { radius: 8, shadow: 'medium', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'gradient' },
      header: { style: 'dark' },
      autoContrast: true,
    },
  },
  {
    id: 'playful',
    tokens: {
      v: 1,
      preset: 'playful',
      colors: { primary: '#7A3FD1', accent: '#E8553A', background: '#FFF8EE', sectionBg: '#FCEBD3' },
      typography: {
        headingFont: 'josefin-sans',
        bodyFont: 'karla',
        baseSize: 17,
        headingWeight: 700,
        headingTracking: 'normal',
      },
      shape: { radius: 24, shadow: 'medium', buttonStyle: 'pill' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'gradient' },
      header: { style: 'accent' },
      autoContrast: true,
    },
  },
  {
    id: 'editorial',
    tokens: {
      v: 1,
      preset: 'editorial',
      colors: { primary: '#7A1F2E', background: '#FAF7F1', sectionBg: '#F0EADF' },
      typography: {
        headingFont: 'cormorant-garamond',
        bodyFont: 'lora',
        baseSize: 18,
        headingWeight: 600,
        headingTracking: 'tight',
      },
      shape: { radius: 2, shadow: 'none', buttonStyle: 'square' },
      layout: { sectionSpacing: 'airy', contentWidth: 'narrow' },
      hero: { style: 'horizon' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'minimal',
    tokens: {
      v: 1,
      preset: 'minimal',
      colors: { primary: '#3A3D40', accent: '#5C6670', background: '#FFFFFF', sectionBg: '#F4F4F5' },
      typography: {
        headingFont: 'work-sans',
        bodyFont: 'work-sans',
        baseSize: 16,
        headingWeight: 500,
        headingTracking: 'tight',
      },
      shape: { radius: 4, shadow: 'none', buttonStyle: 'square' },
      layout: { sectionSpacing: 'airy', contentWidth: 'normal' },
      hero: { style: 'horizon' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'terracotta',
    tokens: {
      v: 1,
      preset: 'terracotta',
      colors: { primary: '#8C4A2F', accent: '#5F7F52', background: '#FBF5EA', sectionBg: '#F2E4CE' },
      typography: {
        headingFont: 'fraunces',
        bodyFont: 'karla',
        baseSize: 17,
        headingWeight: 600,
        headingTracking: 'normal',
      },
      shape: { radius: 14, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'contours' },
      header: { style: 'muted' },
      autoContrast: true,
    },
  },
  {
    id: 'business',
    tokens: {
      v: 1,
      preset: 'business',
      colors: { primary: '#1F4E8C', accent: '#2A7F9E', background: '#F5F7FA', sectionBg: '#E8EDF3' },
      typography: {
        headingFont: 'public-sans',
        bodyFont: 'public-sans',
        baseSize: 16,
        headingWeight: 600,
        headingTracking: 'normal',
      },
      shape: { radius: 6, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'wide' },
      hero: { style: 'gradient' },
      header: { style: 'light' },
      autoContrast: true,
    },
  },
  {
    id: 'nattbord',
    tokens: {
      v: 1,
      preset: 'nattbord',
      colors: { primary: '#6FB89A', accent: '#E0A878', surface: 'dark' },
      typography: {
        headingFont: 'fraunces',
        bodyFont: 'karla',
        baseSize: 17,
        headingWeight: 600,
        headingTracking: 'normal',
      },
      shape: { radius: 10, shadow: 'soft', buttonStyle: 'rounded' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'contours' },
      header: { style: 'dark' },
    },
  },
  {
    id: 'high-contrast',
    tokens: {
      v: 1,
      preset: 'high-contrast',
      colors: { primary: '#12306E', accent: '#12306E', background: '#FFFFFF', sectionBg: '#EEF0F4' },
      typography: {
        headingFont: 'public-sans',
        bodyFont: 'public-sans',
        baseSize: 18,
        headingWeight: 700,
        headingTracking: 'normal',
      },
      shape: { radius: 4, shadow: 'none', buttonStyle: 'square' },
      layout: { sectionSpacing: 'normal', contentWidth: 'normal' },
      hero: { style: 'gradient' },
      header: { style: 'dark' },
      autoContrast: true,
    },
  },
];

/** The colours shown for a preset. A dark theme shows its real background, not white. */
export function presetSwatches(tokens: DesignTokens): string[] {
  const accent = tokens.colors.accent ?? tokens.colors.primary;
  const bg = parseTriple(darkSurfaceVars(tokens)['--background'] ?? '');
  return [tokens.colors.primary, accent, bg ? hslToHex(bg.h, bg.s, bg.l) : tokens.colors.background ?? '#ffffff'];
}

/**
 * The preset as new tokens. Old per-page heroes (`pageHeroes`) apply to pages without a block version
 * and are therefore kept when switching preset. Shared by the Design tab and the setup guide.
 */
export function applyPresetTokens(current: DesignTokens, tokens: DesignTokens): DesignTokens {
  // The built-in presets say nothing about blocks, so the site's own block defaults are kept.
  // A custom preset that has them brings them along.
  const sectionDefaults = tokens.sectionDefaults ?? current.sectionDefaults;
  const blockDefaults = tokens.blockDefaults ?? current.blockDefaults;
  // A preset of the site's own was saved with a level, where none is a level too.
  const motion = customPresetIdFromRef(tokens.preset) ? tokens.motion : tokens.motion ?? current.motion;
  return {
    ...tokens,
    pageHeroes: current.pageHeroes,
    ...(sectionDefaults ? { sectionDefaults } : {}),
    ...(blockDefaults ? { blockDefaults } : {}),
    ...(motion ? { motion } : {}),
  };
}
