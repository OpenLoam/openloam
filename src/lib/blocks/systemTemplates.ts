import enIndex from '@/i18n/locales/en/index.json';
import enNav from '@/i18n/locales/en/nav.json';
import enKurser from '@/i18n/locales/en/kurser.json';
import enTjanster from '@/i18n/locales/en/tjanster.json';
import enBlogg from '@/i18n/locales/en/blogg.json';
import enGemenskap from '@/i18n/locales/en/gemenskap.json';
import enContact from '@/i18n/locales/en/contact.json';
import enAbout from '@/i18n/locales/en/about.json';
import enCommon from '@/i18n/locales/en/common.json';
import { contentTexts } from '@/i18n/contentTexts';
import { route } from '@/lib/routes';
import { DEFAULT_FEATURE_ICONS, FEATURE_ICONS } from '@/lib/featureIcons';
import { resolvePageHero, type DesignTokens, type PageHero } from '@/lib/designTokens';
import type { ModuleId } from '@/modules/settings';
import { BLOCKS_VERSION, createBlock, type Block, type BlocksDoc } from './parse';
import type { SectionVariant } from './sectionStyle';
import { SYSTEM_PAGES, systemKeyToPageId, type SystemPageKey } from './systemPages';
import type { AppLanguage } from '@/lib/languages';

/** Title of a new system page (in the page's language; used as a hidden h1 if the page does not start with a hero). */
export function systemPageTitle(key: SystemPageKey, lang: AppLanguage): string {
  return contentTexts('common', enCommon, lang).systemPages[key];
}

/**
 * First block version of a system page, built from the content the page shows
 * today: the texts in `site_content` (what used to be edited under
 * Page content), the translations' default texts and the theme's hero per page.
 * The result is saved as a draft; the admin adjusts and publishes.
 */
export type TemplateInput = {
  key: SystemPageKey;
  lang: AppLanguage;
  /** `site_content` for the page in the chosen language (start page: page = 'index'). */
  content: Record<string, string>;
  /** The same in Swedish — fallback for Om and Gemenskap, as before. */
  svContent?: Record<string, string>;
  /** The start page: the blog's subtitle (`site_content` blogg/subtitle). */
  blogSubtitle?: string | null;
  tokens: DesignTokens;
  ownerName: string;
  isEnabled: (m: ModuleId) => boolean;
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const para = (s: string) => s.split(/\n\n+/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('');

function block(type: string, props: Record<string, unknown>, variant?: SectionVariant): Block {
  const b = createBlock(type);
  b.props = { ...b.props, ...props };
  // Only what the template means to set; the rest is Standard and follows the theme.
  if (variant) b.variant = variant;
  return b;
}

/**
 * The theme's old per-page hero ⇒ the hero block's design fields (names, not values).
 * `inheritedImage` = the standard hero's image, which an override with an image style but
 * without its own image inherited. A per-page overlay colour does not exist in the block
 * (the block uses the standard hero's colour).
 */
export function heroDesignFromTheme(override: PageHero | undefined, inheritedImage?: string): Record<string, string> {
  if (!override) return {};
  const out: Record<string, string> = {};
  if (override.style) out.background = override.style;
  const image = override.imageUrl ?? inheritedImage;
  if (override.style === 'image' && image) out.image = image;
  if (typeof override.overlayOpacity === 'number') {
    const o = override.overlayOpacity;
    out.overlay = o < 0.15 ? 'none' : o < 0.42 ? 'light' : o < 0.65 ? 'medium' : 'strong';
  }
  return out;
}

export function buildSystemTemplate(input: TemplateInput): BlocksDoc {
  const { key, lang, content, tokens, ownerName, isEnabled } = input;
  const sv = input.svContent ?? {};
  /** Without a text of its own the page shows the Swedish one, as the built-in page does. */
  const useSv = lang !== 'sv';
  const idx = contentTexts('index', enIndex, lang) as Record<string, string>;
  const nav = contentTexts('nav', enNav, lang) as Record<string, string>;
  const fill = (s: string) => s.replace(/\{\{\s*(?:ownerName|name)\s*\}\}/g, ownerName);
  // A saved row (even an empty one) wins over the default text, as on the old page.
  const pick = (k: string, fallback = '') => fill(k in content ? content[k] : fallback).trim();
  const pageId = systemKeyToPageId(key);
  const override = pageId ? tokens.pageHeroes?.[pageId] : undefined;
  const design = heroDesignFromTheme(override, tokens.hero.imageUrl);
  // Resolved (with inheritance and the default for show), like the built-in page.
  const heroShown = pageId ? resolvePageHero(tokens, pageId).show : false;
  const blocks: Block[] = [];

  /** The strip at the top of the module pages (copy from the hero* keys). */
  const pageHero = (defaultTitle: string, defaultSubtitle = '') => {
    const title = pick('heroTitle', defaultTitle);
    const subtitle = pick('heroSubtitle', defaultSubtitle);
    if (!heroShown) {
      // The hero was off ⇒ the heading as ordinary text, as before.
      if (title || subtitle) {
        blocks.push(block('text', { html: `${title ? `<h2>${esc(title)}</h2>` : ''}${subtitle ? `<p>${esc(subtitle)}</p>` : ''}` }, { spaceBottom: 'none' }));
      }
      return;
    }
    blocks.push(block('hero', {
      title, subtitle,
      ctaLabel: pick('heroCtaLabel'), ctaHref: pick('heroCtaHref'),
      ...design,
    }));
  };

  switch (key) {
    case 'start': {
      const ctas: { label: string; href: string }[] = [];
      if (isEnabled('community')) ctas.push({ label: nav.community, href: route('community', lang) });
      if (isEnabled('courses')) ctas.push({ label: nav.courses, href: route('courses', lang) });
      if (isEnabled('services')) ctas.push({ label: nav.services, href: route('services', lang) });
      blocks.push(block('hero', {
        eyebrow: pick('heroTitle1', idx.heroTitle1),
        title: pick('heroTagline1', idx.heroTagline1),
        titleLine2: pick('heroTagline2', idx.heroTagline2),
        subtitle: pick('heroDesc', idx.heroDesc),
        ctaLabel: ctas[0]?.label ?? '', ctaHref: ctas[0]?.href ?? '',
        cta2Label: ctas[1]?.label ?? '', cta2Href: ctas[1]?.href ?? '',
        videoUrl: (content.heroVideoUrl ?? '').trim(),
        size: 'large',
        ...design,
      }));

      const items = [1, 2, 3]
        .map((n, i) => ({
          icon: FEATURE_ICONS[content[`feature${n}Icon`] ?? ''] ? content[`feature${n}Icon`] : DEFAULT_FEATURE_ICONS[i],
          title: pick(`feature${n}Title`, idx[`feature${n}Title`]),
          text: pick(`feature${n}Desc`, idx[`feature${n}Desc`]),
        }))
        .filter((f) => f.title || f.text);
      const whyTitle = pick('whyTitle', idx.whyTitle);
      const whyDesc = pick('whyDesc', idx.whyDesc);
      if (items.length || whyTitle || whyDesc) {
        blocks.push(block('features', { heading: whyTitle, intro: whyDesc, items }, { align: 'center', width: 'wide' }));
      }
      if (isEnabled('blog')) {
        blocks.push(block('blogPosts', {
          heading: pick('blogTitle', idx.blogTitle), intro: (input.blogSubtitle ?? '').trim(),
          linkLabel: pick('seeAllPosts', idx.seeAllPosts), selection: 'featured', limit: '3',
        }, { background: 'muted', width: 'wide', align: 'center' }));
      }
      if (isEnabled('services')) {
        blocks.push(block('services', {
          heading: pick('servicesTitle', idx.servicesTitle), intro: pick('servicesDesc', idx.servicesDesc),
          linkLabel: pick('allServices', idx.allServices), selection: 'featured', limit: '6',
        }, { width: 'wide', align: 'center' }));
      }
      if (isEnabled('courses')) {
        blocks.push(block('cta', {
          heading: pick('ctaTitle', idx.ctaTitle), text: pick('ctaDesc', idx.ctaDesc),
          buttonLabel: pick('seeAllCourses', idx.seeAllCourses), buttonHref: route('courses', lang),
        }, { background: 'muted', align: 'center' }));
      }
      break;
    }
    case 'tjanster': {
      // The same default texts as the built-in page (Services.tsx).
      const services = contentTexts('tjanster', enTjanster, lang);
      pageHero(services.title, services.subtitle);
      break;
    }
    case 'kurser': {
      const k = contentTexts('kurser', enKurser, lang);
      pageHero(k.title, k.subtitle);
      break;
    }
    case 'instructors': {
      // No hero of its own in the theme, so the block gets the standard one.
      const { title, subtitle } = contentTexts('kurser', enKurser, lang).instructors;
      blocks.push(block('hero', { title, subtitle }));
      break;
    }
    case 'blogg':
      pageHero(contentTexts('blogg', enBlogg, lang).title);
      break;
    case 'kontakt': {
      const contact = contentTexts('contact', enContact, lang);
      pageHero(contact.title, contact.subtitle);
      break;
    }
    case 'gemenskap': {
      pageHero(contentTexts('gemenskap', enGemenskap, lang).defaultTitle);
      break;
    }
    // The legal pages get the dynamic legal template block: it is built from the site settings each
    // time the page is shown, so it follows later changes (payments, integrations) instead of
    // freezing today's text. Own text can be added before or after it.
    case 'integritet':
      blocks.push(block('legalText', { document: 'privacy' }, { width: 'narrow' }));
      break;
    case 'villkor':
      blocks.push(block('legalText', { document: 'terms' }, { width: 'narrow' }));
      break;
    case 'accessibility':
      blocks.push(block('legalText', { document: 'accessibility' }, { width: 'narrow' }));
      break;
    case 'om': {
      const about = contentTexts('about', enAbout, lang);
      pageHero(about.title);
      const photo = (content.photo_url || sv.photo_url || '').trim();
      const badges = (content.badges ?? '').split('|').map((b) => b.trim()).filter(Boolean);
      const intro = (content.intro ?? '').trim();
      blocks.push(block('imageText', {
        image: /^https?:\/\//i.test(photo) ? photo : '',
        alt: photo ? ownerName : '',
        heading: ownerName,
        html: `${badges.length ? `<p><strong>${badges.map(esc).join(' · ')}</strong></p>` : ''}${intro ? para(intro) : ''}`,
        imageRatio: 'portrait',
      }, { width: 'normal' }));
      // Like the old page: the WYSIWYG text, otherwise the older Swedish free-text fields.
      const legacy = [
        sv.vision ? `<h2>${esc(about.sections.vision)}</h2>${para(sv.vision)}` : '',
        sv.mission ? `<h2>${esc(about.sections.mission)}</h2>${para(sv.mission)}` : '',
        sv.bakgrund ? `<h2>${esc(about.sections.background)}</h2>${para(sv.bakgrund)}` : '',
        sv.utbildningar
          ? `<h2>${esc(about.sections.training)}</h2><ul>${sv.utbildningar.split('\n').map((u) => u.trim()).filter(Boolean).map((u) => `<li>${esc(u)}</li>`).join('')}</ul>`
          : '',
      ].join('');
      const body = content.body || (useSv ? sv.body : '') || legacy;
      if (body.trim()) blocks.push(block('text', { html: body }, { width: 'normal', spaceTop: 'none' }));
      blocks.push(block('cta', {
        // Same keys and neutral defaults as the built-in page (About.tsx).
        heading: content.ctaTitle || about.ctaTitle,
        text: content.ctaText || about.ctaText,
        buttonLabel: content.ctaLabel || about.ctaLabel,
        buttonHref: route('contact', lang),
      }, { width: 'normal', align: 'center' }));
      break;
    }
  }

  if (SYSTEM_PAGES[key].native) blocks.push(block('pageContent', {}));

  // The community's own text (title/body in site_content) was placed below the events.
  if (key === 'gemenskap') {
    const title = (content.title || (useSv ? sv.title : '') || '').trim();
    const body = (content.body || (useSv ? sv.body : '') || '').trim();
    if (title || body) {
      blocks.push(block('text', { html: `${title ? `<h2>${esc(title)}</h2>` : ''}${body}` }, { width: 'narrow', spaceTop: 'none' }));
    }
  }

  return { v: BLOCKS_VERSION, blocks };
}
