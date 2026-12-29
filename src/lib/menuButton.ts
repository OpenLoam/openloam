import { INSTALLED_CODES, type AppLanguage } from '@/lib/languages';

/**
 * The text on the contact button in the menu, one per installed language. Stored as JSON in
 * `admin_settings.nav_cta_labels` (`{ v: 1, labels: { sv, en } }`). Before it has been saved, the older
 * `nav_cta_label` (one text) applies to every language.
 */
export const MENU_BUTTON_LABELS_KEY = 'nav_cta_labels';
export type MenuButtonLabels = Record<AppLanguage, string>;

/** Crash-safe. An empty text ⇒ the standard text in that language ("Book a call"), chosen by Navbar. */
export function parseMenuButtonLabels(raw: string | null | undefined, single = ''): MenuButtonLabels {
  let saved: Record<string, unknown> | null = null;
  try {
    const p = JSON.parse(raw ?? 'null') as { v?: unknown; labels?: unknown } | null;
    if (p?.v === 1 && p.labels && typeof p.labels === 'object') saved = p.labels as Record<string, unknown>;
  } catch { /* broken ⇒ the single text */ }
  return Object.fromEntries(INSTALLED_CODES.map((code) => {
    const text = saved ? saved[code] : single;
    return [code, typeof text === 'string' ? text.trim() : ''];
  }));
}

export function serializeMenuButtonLabels(labels: MenuButtonLabels): string {
  return JSON.stringify({ v: 1, labels: Object.fromEntries(INSTALLED_CODES.map((code) => [code, (labels[code] ?? '').trim()])) });
}
