import { useMemo } from 'react';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import type { AccessibilityContext } from '@/lib/accessibilityStatement';
import type { AppLanguage } from '@/lib/languages';

/** Input to the neutral accessibility statement: operator name and contact address from the site settings. */
export function useAccessibilityContext(lang: AppLanguage): AccessibilityContext {
  const s = useSiteSettings();
  return useMemo(() => ({ lang, ownerName: s.ownerName, contactEmail: s.contactEmail }), [lang, s.ownerName, s.contactEmail]);
}
