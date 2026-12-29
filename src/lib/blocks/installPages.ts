import { DEFAULT_TOKENS } from '@/lib/designTokens';
import { mapBlocks, sanitizeBlocksDoc, type BlocksDoc } from './parse';
import { systemPageSlug, type SystemPageKey } from './systemPages';
import { buildSystemTemplate, systemPageTitle } from './systemTemplates';

/**
 * Block versions of the system pages that a new installation gets from the start, so
 * admin can edit the start page and the module pages directly instead of first choosing
 * "Build with blocks". The install script (scripts/setup/install-run.mjs) cannot import
 * TypeScript, so the pages are generated into scripts/setup/system-pages.json and a test keeps
 * that file in step with this function.
 *
 * The legal pages (privacy, terms, accessibility) are included: their only block is the dynamic
 * legal template, built from the site settings each time the page is shown, so they stay in step
 * with payments and integrations turned on later. The instructor list is included too: it is a
 * 404 for visitors until an instructor has turned on their page.
 */
export const INSTALL_SYSTEM_PAGE_KEYS: readonly SystemPageKey[] = [
  'start', 'tjanster', 'kurser', 'instructors', 'blogg', 'gemenskap', 'om', 'kontakt', 'integritet', 'villkor', 'accessibility',
];
export const INSTALL_LANGS = ['en', 'sv'] as const;
/** Replaced by the owner's (or the site's) name when the install script writes the pages. */
export const OWNER_PLACEHOLDER = '__OWNER_NAME__';

export type InstallSystemPage = {
  system_key: SystemPageKey;
  lang: (typeof INSTALL_LANGS)[number];
  slug: string;
  title: string;
  blocks: BlocksDoc;
};

export type InstallSystemPages = { v: 1; ownerPlaceholder: string; pages: InstallSystemPage[] };

/** Stable block ids, so the generated file only changes when a template does. */
function withStableIds(doc: BlocksDoc, prefix: string): BlocksDoc {
  let n = 0;
  return { ...doc, blocks: mapBlocks(doc.blocks, (b) => ({ ...b, id: `${prefix}${String(++n).padStart(2, '0')}` })) };
}

export function buildInstallSystemPages(): InstallSystemPages {
  const pages: InstallSystemPage[] = [];
  for (const lang of INSTALL_LANGS) {
    for (const key of INSTALL_SYSTEM_PAGE_KEYS) {
      const doc = buildSystemTemplate({
        key, lang, content: {}, svContent: {}, blogSubtitle: null,
        tokens: DEFAULT_TOKENS, ownerName: OWNER_PLACEHOLDER, isEnabled: () => true,
      });
      pages.push({
        system_key: key,
        lang,
        slug: systemPageSlug(key),
        title: systemPageTitle(key, lang),
        blocks: withStableIds(sanitizeBlocksDoc(doc), `i${key.slice(0, 4)}${lang}`),
      });
    }
  }
  return { v: 1, ownerPlaceholder: OWNER_PLACEHOLDER, pages };
}
