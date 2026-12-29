import { matchPath } from 'react-router-dom';
import { pathWithoutLang } from '@/lib/routes';
import {
  EXTERNAL_MODULE_IDS, MODULE_IDS, type ExternalModuleId, type ModuleId, type ModuleSettings,
} from './settings';
import type { IntegrationId } from '@/lib/integrations';

/**
 * Registry of the platform's modules. Each module declares what it owns:
 * admin tabs, public routes and menu items.
 * Module off ⇒ the tabs and menu items are hidden and the routes give 404.
 *
 * Extend here: a new field on `ModuleDef` is enough (e.g. `requires` for
 * integrations, see the `requires` comment below).
 */
export type ModuleDef = {
  id: ModuleId;
  /** i18n key in the `admin` namespace. */
  labelKey: string;
  descriptionKey: string;
  /** Tab keys in Admin.tsx that belong to the module. A tab shared by several modules is shown while any of them is on. */
  adminTabs: readonly string[];
  /** Public route patterns (react-router), without the language code. */
  routes: readonly string[];
  /** Menu items in Navbar (keys in `navItems` below). */
  navItems: readonly string[];
  /**
   * Integrations the module presupposes. If one is missing the module is shown in
   * Admin → Settings with the label "Requires configuration" — it is never
   * switched off automatically. Only integrations whose status the browser can
   * determine count (see `missingIntegrations`). Stripe is not listed: courses,
   * services and events work for free without it.
   */
  requires?: readonly IntegrationId[];
};

export const MODULE_REGISTRY: Record<ModuleId, ModuleDef> = {
  courses: {
    id: 'courses', labelKey: 'modules.items.courses.label', descriptionKey: 'modules.items.courses.desc',
    adminTabs: ['kurser', 'reflektioner', 'utbildarsida'],
    routes: ['/courses', '/courses/:slug', '/instructors', '/instructors/:slug'],
    navItems: ['courses'],
  },
  services: {
    id: 'services', labelKey: 'modules.items.services.label', descriptionKey: 'modules.items.services.desc',
    adminTabs: ['tjanster'],
    routes: ['/services', '/services/:slug'],
    navItems: ['services'],
  },
  events: {
    id: 'events', labelKey: 'modules.items.events.label', descriptionKey: 'modules.items.events.desc',
    adminTabs: ['traffar'], routes: [], navItems: [],
  },
  blog: {
    id: 'blog', labelKey: 'modules.items.blog.label', descriptionKey: 'modules.items.blog.desc',
    adminTabs: ['blogg'],
    routes: ['/blog', '/blog/:slug'],
    navItems: ['blog'],
  },
  campaigns: {
    id: 'campaigns', labelKey: 'modules.items.campaigns.label', descriptionKey: 'modules.items.campaigns.desc',
    adminTabs: ['kampanjer'],
    routes: ['/campaign/:slug'],
    navItems: [],
  },
  newsletter: {
    id: 'newsletter', labelKey: 'modules.items.newsletter.label', descriptionKey: 'modules.items.newsletter.desc',
    adminTabs: ['epost'], routes: [], navItems: [],
  },
  // Off really stops the sending: checked in the database (claim_email_automations, migration
  // 20261223190000). Independent of `newsletter`, with which it shares the tab.
  automations: {
    id: 'automations', labelKey: 'modules.items.automations.label', descriptionKey: 'modules.items.automations.desc',
    adminTabs: ['epost'], routes: [], navItems: [],
  },
  reviews: {
    id: 'reviews', labelKey: 'modules.items.reviews.label', descriptionKey: 'modules.items.reviews.desc',
    adminTabs: ['omdomen'], routes: [], navItems: [],
  },
  community: {
    id: 'community', labelKey: 'modules.items.community.label', descriptionKey: 'modules.items.community.desc',
    adminTabs: [],
    routes: ['/community'],
    navItems: ['community'],
    requires: ['discord'],
  },
  // Hides only the admin tabs. Checkout, Stripe and prices are not affected:
  // paid content is sold even when the module is off.
  payments: {
    id: 'payments', labelKey: 'modules.items.payments.label', descriptionKey: 'modules.items.payments.desc',
    adminTabs: ['betalningar', 'fakturor', 'kuponger'], routes: [], navItems: [],
  },
};

export const MODULE_LIST: ModuleDef[] = MODULE_IDS.map((id) => MODULE_REGISTRY[id]);

/**
 * Modules whose switch is stored elsewhere (see EXTERNAL_MODULE_IDS). They own admin tabs only:
 * public routes and menu items are decided from the `modules` JSON, which every visitor reads.
 */
export type ExternalModuleDef = Pick<ModuleDef, 'labelKey' | 'descriptionKey' | 'adminTabs'> & { id: ExternalModuleId };
export const EXTERNAL_MODULE_REGISTRY: Record<ExternalModuleId, ExternalModuleDef> = {
  // The switch is "charge a fee" itself: `instructor_billing.enabled`, read by the database.
  // When the tab shows: `feesTabVisible` in src/lib/instructorFeesModule.ts.
  instructorFees: {
    id: 'instructorFees', labelKey: 'modules.items.instructorFees.label', descriptionKey: 'modules.items.instructorFees.desc',
    adminTabs: ['avgifter'],
  },
};
export const EXTERNAL_MODULE_LIST: ExternalModuleDef[] = EXTERNAL_MODULE_IDS.map((id) => EXTERNAL_MODULE_REGISTRY[id]);

/** Whether the tabs of each external module show. Decided by the caller; left out ⇒ hidden. */
export type ExternalTabs = Partial<Record<ExternalModuleId, boolean>>;

type Enabled = ModuleSettings['enabled'];

function ownerOf(pick: (m: ModuleDef) => boolean): ModuleDef | undefined {
  return MODULE_LIST.find(pick);
}

/** The module that owns a public path (in any language, also an old address), or undefined if no module does. */
export function moduleForPath(pathname: string): ModuleId | undefined {
  const path = pathWithoutLang(pathname);
  return ownerOf((m) => m.routes.some((r) => !!matchPath({ path: r, end: true }, path)))?.id;
}

export function moduleForNavItem(item: string): ModuleId | undefined {
  return ownerOf((m) => m.navItems.includes(item))?.id;
}

/** Paths/tabs/menu items without an owning module are always available. */
export function isPathEnabled(enabled: Enabled, pathname: string): boolean {
  const id = moduleForPath(pathname);
  return !id || enabled[id];
}
export function isAdminTabEnabled(enabled: Enabled, tab: string, external: ExternalTabs = {}): boolean {
  const owners = MODULE_LIST.filter((m) => m.adminTabs.includes(tab));
  const externalOwners = EXTERNAL_MODULE_LIST.filter((m) => m.adminTabs.includes(tab));
  if (owners.length === 0 && externalOwners.length === 0) return true;
  return owners.some((m) => enabled[m.id]) || externalOwners.some((m) => external[m.id] === true);
}

/**
 * Who an admin tab is for. The default is `'admin'`: a new tab becomes
 * admin-only until it is explicitly opened here. `'instructor'` = instructors too
 * (who then see only their own courses — RLS is the boundary, the hiding is a convenience).
 */
export type AdminTabAudience = 'admin' | 'instructor';
export const ADMIN_TAB_AUDIENCE: Readonly<Record<string, AdminTabAudience>> = {
  kurser: 'instructor',
  deltagare: 'instructor',
  reflektioner: 'instructor',
  omdomen: 'instructor', // read-only, own courses only
  media: 'instructor', // the media library: the instructor sees only their own folder, RLS is the boundary
  utbildarsida: 'instructor', // their own public page; for an admin see useInstructorPagesTabVisible
  avgifter: 'instructor', // the instructor's fees; when it shows: src/lib/instructorFeesModule.ts
};
export function adminTabAudience(tab: string): AdminTabAudience {
  return ADMIN_TAB_AUDIENCE[tab] ?? 'admin';
}

/** The tab is shown if the module is on AND the role suffices (admin sees everything, instructors only their tabs). */
export function isAdminTabVisible(
  enabled: Enabled, tab: string, role: { isAdmin: boolean }, external: ExternalTabs = {},
): boolean {
  if (!isAdminTabEnabled(enabled, tab, external)) return false;
  return role.isAdmin || adminTabAudience(tab) === 'instructor';
}
/**
 * The module that owns a campaign item type (`campaign_items.item_type`).
 * Unknown type ⇒ undefined (always shown).
 */
const CAMPAIGN_ITEM_MODULE: Record<string, ModuleId> = {
  course: 'courses', service: 'services', event: 'events', blog_post: 'blog',
};
export function moduleForCampaignItemType(type: string): ModuleId | undefined {
  return CAMPAIGN_ITEM_MODULE[type];
}

export function isNavItemEnabled(enabled: Enabled, item: string): boolean {
  const id = moduleForNavItem(item);
  return !id || enabled[id];
}
