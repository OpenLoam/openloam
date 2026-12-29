import { useMemo } from 'react';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useModules } from '@/hooks/useModules';
import type { TermsContext } from '@/lib/termsOfService';
import type { AppLanguage } from '@/lib/languages';

/**
 * Input to the neutral terms template: seller details from the site settings
 * and which sections apply (modules), from the same sources as the rest of the site.
 */
export function useTermsContext(lang: AppLanguage): TermsContext {
  const s = useSiteSettings();
  const { isEnabled, paymentsAllowed } = useModules();
  const courses = isEnabled('courses');
  const services = isEnabled('services');
  const events = isEnabled('events');
  return useMemo(() => ({
    lang,
    ownerName: s.ownerName,
    ownerOrgNr: s.ownerOrgNr,
    ownerAddress: s.ownerAddress,
    ownerVatNr: s.ownerVatNr,
    contactEmail: s.contactEmail,
    active: { courses, services, events, payments: paymentsAllowed },
  }), [lang, s.ownerName, s.ownerOrgNr, s.ownerAddress, s.ownerVatNr, s.contactEmail, courses, services, events, paymentsAllowed]);
}
