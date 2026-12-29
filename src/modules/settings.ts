/**
 * Module settings: which parts of the platform are switched on.
 *
 * Stored as JSON in `admin_settings` under the key `modules` (versioned,
 * `v: 1`), the same pattern as `design_tokens` and `site_lock`. The table is
 * publicly readable — never store secrets here.
 *
 * The model is deliberately minimal: only id → on/off. The default is everything on, which
 * corresponds to the site's behaviour before the module registry existed.
 */

export const MODULES_KEY = 'modules';

export const MODULE_IDS = [
  'courses',
  'services',
  'events',
  'blog',
  'campaigns',
  'newsletter',
  'automations',
  'reviews',
  'community',
  'payments',
] as const;
// Removed ids (e.g. `bookings`) are ignored by the parser if they are in
// saved JSON and are not written back on the next save.

export type ModuleId = (typeof MODULE_IDS)[number];

/**
 * Modules whose switch is stored somewhere else than in the `modules` JSON. They are listed
 * under Admin → Settings → Modules like the others, but are never in `ModuleSettings.enabled`:
 * the parser ignores the ids and the serializer never writes them, so there is one truth.
 * `instructorFees` = `admin_settings.instructor_billing.enabled`, which the database reads when
 * fees are created. Off by default, unlike the modules above.
 */
export const EXTERNAL_MODULE_IDS = ['instructorFees'] as const;
export type ExternalModuleId = (typeof EXTERNAL_MODULE_IDS)[number];

export type ModuleSettings = {
  v: 1;
  enabled: Record<ModuleId, boolean>;
  /**
   * The admin tab shown first when /admin opens (an admin tab id such as `kurser`).
   * Optional, so `v` stays 1; unset or not visible ⇒ Admin falls back (see resolveStartTab).
   */
  defaultAdminTab?: string;
};

export function allEnabled(): Record<ModuleId, boolean> {
  return Object.fromEntries(MODULE_IDS.map((id) => [id, true])) as Record<ModuleId, boolean>;
}

export const DEFAULT_MODULE_SETTINGS: ModuleSettings = { v: 1, enabled: allEnabled() };

/**
 * Crash-safe: broken JSON/unknown version ⇒ everything on. A missing or invalid
 * field ⇒ on. Only an explicit `false` turns a module off.
 */
export function parseModuleSettings(raw: string | null | undefined): ModuleSettings {
  if (!raw) return DEFAULT_MODULE_SETTINGS;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1) return DEFAULT_MODULE_SETTINGS;
    const src = p.enabled && typeof p.enabled === 'object' ? p.enabled : {};
    const enabled = allEnabled();
    for (const id of MODULE_IDS) {
      if (src[id] === false) enabled[id] = false;
    }
    // Only a plain tab id is kept; Admin decides whether the tab is visible.
    const tab = typeof p.defaultAdminTab === 'string' && /^[a-z]{1,30}$/.test(p.defaultAdminTab)
      ? p.defaultAdminTab
      : undefined;
    return tab ? { v: 1, enabled, defaultAdminTab: tab } : { v: 1, enabled };
  } catch {
    return DEFAULT_MODULE_SETTINGS;
  }
}

/** Writes only the ids in MODULE_IDS, whatever else the object holds. */
export function serializeModuleSettings(s: ModuleSettings): string {
  const enabled = Object.fromEntries(MODULE_IDS.map((id) => [id, s.enabled[id] !== false]));
  return JSON.stringify(s.defaultAdminTab
    ? { v: 1, enabled, defaultAdminTab: s.defaultAdminTab }
    : { v: 1, enabled });
}
